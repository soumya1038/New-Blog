const ChannelAdministrator = require('../models/ChannelAdministrator');
const ChannelLiveStream = require('../models/ChannelLiveStream');
const ChannelLiveStreamAccessGrant = require(
  '../models/ChannelLiveStreamAccessGrant'
);
const ChannelLiveStreamParticipant = require(
  '../models/ChannelLiveStreamParticipant'
);
const ChannelLiveStreamProviderEvent = require(
  '../models/ChannelLiveStreamProviderEvent'
);
const ConversationMember = require('../models/ConversationMember');
const { isChatPhase6FeatureEnabled } = require('../utils/chatFeatureFlags');
const { runChannelTransaction } = require('./channelFoundationService');
const {
  activeCountFieldForRole,
  countFieldForRole,
  createLiveStreamOutboxEvent,
} = require('./channelLiveStreamService');
const {
  enqueueChannelLiveStreamProviderCommand,
} = require('./channelLiveStreamProviderCommandService');

const SUPPORTED_EVENTS = new Set([
  'room_started',
  'room_finished',
  'participant_joined',
  'participant_left',
  'participant_connection_aborted',
  'track_published',
  'track_unpublished',
]);
const PARTICIPANT_EVENTS = new Set([
  'participant_joined',
  'participant_left',
  'participant_connection_aborted',
]);
const eventError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const requireFeature = () => {
  if (!isChatPhase6FeatureEnabled('liveStream')) {
    throw eventError(
      404,
      'Channel live streams are not enabled',
      'FEATURE_DISABLED'
    );
  }
};
const retentionReviewDays = () => {
  const parsed = Number(process.env.CHAT_LIVE_STREAM_RETENTION_REVIEW_DAYS);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 3650 ? parsed : 365;
};
const plusDays = (date, days) => new Date(date.getTime() + days * 86400000);
const normalizeEventId = value => {
  const eventId = String(value || '').trim();
  if (!/^[A-Za-z0-9_-]{8,160}$/.test(eventId)) {
    throw eventError(400, 'Invalid LiveKit event ID', 'INVALID_PROVIDER_EVENT');
  }
  return eventId;
};
const normalizeEventType = value => {
  const eventType = String(value || '').trim().toLowerCase();
  return SUPPORTED_EVENTS.has(eventType) ? eventType : 'unsupported';
};
const normalizeEventAt = value => {
  const seconds = Number(value);
  const date = new Date(seconds * 1000);
  if (!Number.isFinite(seconds) || seconds <= 0 || Number.isNaN(date.getTime())) {
    throw eventError(
      400,
      'Invalid LiveKit event timestamp',
      'INVALID_PROVIDER_EVENT'
    );
  }
  return date;
};
const normalizeRoomName = value => {
  const roomName = String(value || '').trim();
  if (!/^lk_stream_[a-f0-9]{32}$/.test(roomName)) {
    throw eventError(
      400,
      'Invalid live-stream room identity',
      'INVALID_PROVIDER_EVENT'
    );
  }
  return roomName;
};
const normalizeParticipantIdentity = value => {
  const identity = String(value || '').trim();
  if (!/^lks_[a-f0-9]{32}$/.test(identity)) {
    throw eventError(
      400,
      'Invalid live-stream participant identity',
      'INVALID_PROVIDER_EVENT'
    );
  }
  return identity;
};
const hasPublisherAuthority = async ({ stream, user, session }) => {
  const administrator = await ChannelAdministrator.findOne({
    channel: stream.channel,
    conversation: stream.conversation,
    user,
    status: 'active',
  }).session(session);
  return Boolean(
    administrator
    && (
      administrator.role === 'owner'
      || administrator.permissions?.manageLiveStreams === true
    )
  );
};
const hasActiveSubscription = async ({ stream, user, session }) => Boolean(
  await ConversationMember.exists({
    conversation: stream.conversation,
    user,
    status: 'active',
  }).session(session)
);
const decrementParticipantCounts = async ({
  stream,
  participant,
  wasActive,
  session,
}) => {
  const reservedField = countFieldForRole(participant.role);
  const activeField = activeCountFieldForRole(participant.role);
  const updates = {
    [reservedField]: {
      $max: [0, { $subtract: [`$${reservedField}`, 1] }],
    },
    ...(wasActive ? {
      [activeField]: {
        $max: [0, { $subtract: [`$${activeField}`, 1] }],
      },
    } : {}),
  };
  await ChannelLiveStream.updateOne(
    { _id: stream._id },
    [{ $set: updates }],
    { updatePipeline: true, session }
  );
};
const revokeParticipant = async ({
  stream,
  participant,
  action,
  eventId,
  providerEventAt,
  receivedAt,
  session,
}) => {
  const wasActive = participant.state === 'active';
  const wasReserved = ['joining', 'active'].includes(participant.state);
  participant.state = 'removed';
  participant.leftAt = receivedAt;
  participant.lastProviderEventAt = providerEventAt;
  participant.lastProviderEventId = eventId;
  participant.version += 1;
  await participant.save({ session });
  if (wasReserved) {
    await decrementParticipantCounts({
      stream,
      participant,
      wasActive,
      session,
    });
  }
  await ChannelLiveStreamAccessGrant.updateMany(
    {
      liveStream: stream._id,
      participant: participant._id,
      revokedAt: null,
    },
    {
      $set: {
        revokedAt: receivedAt,
        revokeReason: action,
      },
    },
    { session }
  );
  await enqueueChannelLiveStreamProviderCommand({
    type: 'remove_participant',
    liveStream: stream._id,
    participant: participant._id,
    providerRoomName: stream.providerRoomName,
    providerIdentity: participant.providerIdentity,
    version: participant.version,
    session,
    now: receivedAt,
  });
};

const processChannelLiveStreamProviderEvent = async ({
  event,
  receivedAt = new Date(),
}) => {
  requireFeature();
  const eventId = normalizeEventId(event?.id);
  const eventType = normalizeEventType(event?.event);
  const providerEventAt = normalizeEventAt(event?.createdAt);
  const providerRoomName = normalizeRoomName(event?.room?.name);
  const participantIdentity = PARTICIPANT_EVENTS.has(eventType)
    ? normalizeParticipantIdentity(event?.participant?.identity)
    : null;
  try {
    return await runChannelTransaction(async session => {
      const stream = await ChannelLiveStream.findOne({
        providerRoomName,
      }).select(
        '+providerRoomName +providerEgressId +hlsPlaylistObjectKey '
        + '+hlsLivePlaylistObjectKey +hlsSegmentPrefix'
      ).session(session);
      if (!stream) {
        return { accepted: true, ignored: true, action: 'unknown_room' };
      }
      const duplicate = await ChannelLiveStreamProviderEvent.findOne({
        eventId,
      }).session(session).lean();
      if (duplicate) {
        return {
          accepted: true,
          duplicate: true,
          action: duplicate.action,
          streamId: stream.streamId,
        };
      }
      const [eventRecord] = await ChannelLiveStreamProviderEvent.create([{
        eventId,
        eventType,
        liveStream: stream._id,
        streamId: stream.streamId,
        providerEventAt,
        processingStatus: 'received',
        action: 'none',
        retentionReviewAt: plusDays(receivedAt, retentionReviewDays()),
      }], { session });
      let participant = null;
      let action = 'unsupported_event';
      let processingStatus = 'ignored';

      if (eventType === 'room_started') {
        action = 'room_observed';
        processingStatus = 'processed';
      } else if (eventType === 'room_finished') {
        await ChannelLiveStreamParticipant.updateMany(
          {
            liveStream: stream._id,
            state: { $in: ['joining', 'active'] },
          },
          {
            $set: {
              state: 'left',
              leftAt: providerEventAt,
              lastProviderEventAt: providerEventAt,
              lastProviderEventId: eventId,
            },
            $inc: { version: 1 },
          },
          { session }
        );
        await ChannelLiveStreamAccessGrant.updateMany(
          { liveStream: stream._id, revokedAt: null },
          {
            $set: {
              revokedAt: receivedAt,
              revokeReason: 'provider_room_finished',
            },
          },
          { session }
        );
        stream.reservedPublisherCount = 0;
        stream.reservedViewerCount = 0;
        stream.activePublisherCount = 0;
        stream.activeViewerCount = 0;
        stream.endedAt = providerEventAt;
        stream.endReason = 'provider_empty';
        stream.durationSeconds = stream.startedAt
          ? Math.max(
            0,
            Math.floor(
              (providerEventAt.getTime() - stream.startedAt.getTime()) / 1000
            )
          )
          : 0;
        if (
          stream.deliveryMode === 'broadcast_hls'
          && ['start_processing', 'live'].includes(stream.hlsStatus)
        ) {
          stream.status = 'ending';
          if (stream.hlsStatus === 'live') {
            stream.hlsStatus = 'stop_pending';
            stream.operationAttempts = 0;
            stream.operationNextAttemptAt = receivedAt;
            stream.operationLeaseUntil = null;
            stream.operationClaimToken = '';
          }
          action = 'stream_ending';
        } else {
          stream.status = 'ended';
          stream.activeSlot = null;
          if (
            stream.deliveryMode === 'broadcast_hls'
            && ['disabled', 'start_pending'].includes(stream.hlsStatus)
          ) {
            stream.hlsStatus = 'stopped';
            stream.operationNextAttemptAt = null;
            stream.operationLeaseUntil = null;
            stream.operationClaimToken = '';
          }
          action = 'stream_ended';
        }
        stream.version += 1;
        await stream.save({ session });
        await createLiveStreamOutboxEvent({
          stream,
          eventType: stream.status === 'ending'
            ? 'channel.live_stream.ending'
            : 'channel.live_stream.ended',
          session,
          now: receivedAt,
        });
        processingStatus = 'processed';
      } else if (PARTICIPANT_EVENTS.has(eventType)) {
        participant = await ChannelLiveStreamParticipant.findOne({
          liveStream: stream._id,
          providerIdentity: participantIdentity,
        }).select('+providerIdentity +lastProviderEventId').session(session);
        if (!participant) {
          await enqueueChannelLiveStreamProviderCommand({
            type: 'remove_participant',
            liveStream: stream._id,
            providerRoomName: stream.providerRoomName,
            providerIdentity: participantIdentity,
            version: stream.version,
            session,
            now: receivedAt,
          });
          action = 'unknown_participant';
          processingStatus = 'processed';
        } else if (
          participant.lastProviderEventAt
          && participant.lastProviderEventAt > providerEventAt
        ) {
          action = 'stale_event';
        } else if (eventType === 'participant_joined') {
          const [subscriptionCurrent, publisherAuthority, validGrant] =
            await Promise.all([
              hasActiveSubscription({
                stream,
                user: participant.user,
                session,
              }),
              participant.role === 'viewer'
                ? Promise.resolve(true)
                : hasPublisherAuthority({
                  stream,
                  user: participant.user,
                  session,
                }),
              ChannelLiveStreamAccessGrant.exists({
                liveStream: stream._id,
                participant: participant._id,
                revokedAt: null,
                expiresAt: { $gt: receivedAt },
              }).session(session),
            ]);
          if (!subscriptionCurrent || !publisherAuthority) {
            await revokeParticipant({
              stream,
              participant,
              action: !subscriptionCurrent
                ? 'membership_revoked'
                : 'publisher_permission_revoked',
              eventId,
              providerEventAt,
              receivedAt,
              session,
            });
            action = !subscriptionCurrent
              ? 'membership_revoked'
              : 'participant_removed';
            processingStatus = 'processed';
          } else if (
            !validGrant
            || !['starting', 'active'].includes(stream.status)
            || stream.activeSlot !== 'active'
            || !['joining', 'active'].includes(participant.state)
          ) {
            await revokeParticipant({
              stream,
              participant,
              action: 'grant_expired',
              eventId,
              providerEventAt,
              receivedAt,
              session,
            });
            action = 'grant_expired';
            processingStatus = 'processed';
          } else {
            const wasActive = participant.state === 'active';
            participant.state = 'active';
            participant.joinedAt = participant.joinedAt || providerEventAt;
            participant.leftAt = null;
            participant.lastProviderEventAt = providerEventAt;
            participant.lastProviderEventId = eventId;
            participant.version += 1;
            await participant.save({ session });
            if (!wasActive) {
              const activeField = activeCountFieldForRole(participant.role);
              await ChannelLiveStream.updateOne(
                { _id: stream._id },
                {
                  $inc: {
                    [activeField]: 1,
                    ...(participant.role === 'viewer'
                      ? { totalViewerJoins: 1 }
                      : {}),
                  },
                },
                { session }
              );
            }
            if (participant.role !== 'viewer' && stream.status === 'starting') {
              stream.startedAt = stream.startedAt || providerEventAt;
              if (stream.deliveryMode === 'broadcast_hls') {
                if (stream.hlsStatus === 'disabled') {
                  stream.hlsStatus = 'start_pending';
                  stream.operationAttempts = 0;
                  stream.operationNextAttemptAt = receivedAt;
                  stream.operationLeaseUntil = null;
                  stream.operationClaimToken = '';
                  stream.version += 1;
                  await stream.save({ session });
                  action = 'hls_start_queued';
                } else {
                  action = 'already_projected';
                }
              } else {
                stream.status = 'active';
                stream.version += 1;
                await stream.save({ session });
                await createLiveStreamOutboxEvent({
                  stream,
                  eventType: 'channel.live_stream.live',
                  session,
                  now: receivedAt,
                });
                action = 'stream_activated';
              }
            } else {
              action = wasActive
                ? 'already_projected'
                : 'participant_activated';
            }
            processingStatus = 'processed';
          }
        } else {
          const wasActive = participant.state === 'active';
          const wasReserved = ['joining', 'active'].includes(participant.state);
          participant.state = 'left';
          participant.leftAt = providerEventAt;
          participant.lastProviderEventAt = providerEventAt;
          participant.lastProviderEventId = eventId;
          participant.version += 1;
          await participant.save({ session });
          if (wasReserved) {
            await decrementParticipantCounts({
              stream,
              participant,
              wasActive,
              session,
            });
          }
          action = wasReserved ? 'participant_left' : 'already_projected';
          processingStatus = 'processed';
        }
      }

      eventRecord.participant = participant?._id || null;
      eventRecord.action = action;
      eventRecord.processingStatus = processingStatus;
      await eventRecord.save({ session });
      return {
        accepted: true,
        duplicate: false,
        ignored: processingStatus === 'ignored',
        action,
        streamId: stream.streamId,
      };
    });
  } catch (error) {
    if (error?.code === 11000) {
      return { accepted: true, duplicate: true, action: 'already_projected' };
    }
    throw error;
  }
};

module.exports = { processChannelLiveStreamProviderEvent };
