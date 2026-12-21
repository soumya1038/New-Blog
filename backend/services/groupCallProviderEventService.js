const { WebhookReceiver } = require('livekit-server-sdk');
const GroupCallAccessGrant = require('../models/GroupCallAccessGrant');
const GroupCallParticipant = require('../models/GroupCallParticipant');
const GroupCallProviderEvent = require('../models/GroupCallProviderEvent');
const GroupCallRoom = require('../models/GroupCallRoom');
const { isChatPhase6FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  runGroupMembershipTransaction,
} = require('./groupMembershipFoundationService');
const {
  stopOrCancelRoomRecording,
  recordingBlocksNewParticipant,
} = require('./groupCallRecordingService');
const {
  enqueueGroupCallProviderCommand,
} = require('./groupCallProviderCommandService');
const {
  recordChatOperation,
} = require('../utils/chatOperationalTelemetry');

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
const OPEN_ROOM_STATUSES = ['active', 'ending'];

const providerEventError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const requireFeature = () => {
  if (!isChatPhase6FeatureEnabled('groupCallFoundation')) {
    throw providerEventError(404, 'Normalized group calls are not enabled', 'FEATURE_DISABLED');
  }
};
const requireWebhookFeature = () => {
  if (
    !isChatPhase6FeatureEnabled('groupCallFoundation')
    && !isChatPhase6FeatureEnabled('liveStream')
  ) {
    throw providerEventError(404, 'LiveKit callbacks are not enabled', 'FEATURE_DISABLED');
  }
};
const providerConfiguration = () => {
  const apiKey = String(process.env.LIVEKIT_API_KEY || '');
  const apiSecret = String(process.env.LIVEKIT_API_SECRET || '');
  if (!apiKey || !apiSecret) {
    throw providerEventError(503, 'LiveKit webhook verification is not configured', 'LIVEKIT_NOT_CONFIGURED');
  }
  return { apiKey, apiSecret };
};
const retentionReviewDays = () => {
  const parsed = Number(process.env.CHAT_GROUP_CALL_RETENTION_REVIEW_DAYS);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 3650 ? parsed : 365;
};
const plusDays = (date, days) => new Date(date.getTime() + days * 86400000);
const normalizeEventId = value => {
  const eventId = String(value || '').trim();
  if (!/^[A-Za-z0-9_-]{8,160}$/.test(eventId)) {
    throw providerEventError(400, 'Invalid LiveKit event ID', 'INVALID_PROVIDER_EVENT');
  }
  return eventId;
};
const normalizeEventType = value => {
  const eventType = String(value || '').trim().toLowerCase();
  if (!SUPPORTED_EVENTS.has(eventType)) {
    return 'unsupported';
  }
  return eventType;
};
const normalizeEventAt = value => {
  const seconds = Number(value);
  const date = new Date(seconds * 1000);
  if (!Number.isFinite(seconds) || seconds <= 0 || Number.isNaN(date.getTime())) {
    throw providerEventError(400, 'Invalid LiveKit event timestamp', 'INVALID_PROVIDER_EVENT');
  }
  return date;
};
const normalizeRoomName = value => {
  const roomName = String(value || '').trim();
  if (!/^lk_group_[a-f0-9]{32}$/.test(roomName)) {
    throw providerEventError(400, 'Invalid LiveKit room identity', 'INVALID_PROVIDER_EVENT');
  }
  return roomName;
};
const normalizeParticipantIdentity = value => {
  const identity = String(value || '').trim();
  if (!/^lkp_[a-f0-9]{32}$/.test(identity)) {
    throw providerEventError(400, 'Invalid LiveKit participant identity', 'INVALID_PROVIDER_EVENT');
  }
  return identity;
};
const participantCountDelta = (participant, direction) => ({
  participantCount: direction,
  speakerCount: participant.role === 'listener' ? 0 : direction,
  listenerCount: participant.role === 'listener' ? direction : 0,
});
const applyRoomCountDelta = async ({ roomId, delta, session }) => {
  await GroupCallRoom.updateOne(
    { _id: roomId },
    [{
      $set: {
        participantCount: {
          $max: [0, { $add: ['$participantCount', delta.participantCount] }],
        },
        speakerCount: {
          $max: [0, { $add: ['$speakerCount', delta.speakerCount] }],
        },
        listenerCount: {
          $max: [0, { $add: ['$listenerCount', delta.listenerCount] }],
        },
      },
    }],
    { updatePipeline: true, session }
  );
};

const verifyLiveKitWebhookPayload = async ({ body, authorization }) => {
  requireWebhookFeature();
  if (!Buffer.isBuffer(body)) {
    throw providerEventError(400, 'LiveKit webhook requires an unparsed body', 'INVALID_PROVIDER_WEBHOOK_BODY');
  }
  const { apiKey, apiSecret } = providerConfiguration();
  try {
    const receiver = new WebhookReceiver(apiKey, apiSecret);
    return await receiver.receive(body.toString('utf8'), String(authorization || ''));
  } catch {
    throw providerEventError(401, 'Invalid LiveKit webhook signature', 'INVALID_PROVIDER_SIGNATURE');
  }
};

const processGroupCallProviderEvent = async ({ event, receivedAt = new Date() }) => {
  requireFeature();
  const eventId = normalizeEventId(event?.id);
  const eventType = normalizeEventType(event?.event);
  const providerEventAt = normalizeEventAt(event?.createdAt);
  const providerRoomName = normalizeRoomName(event?.room?.name);
  const participantIdentity = PARTICIPANT_EVENTS.has(eventType)
    ? normalizeParticipantIdentity(event?.participant?.identity)
    : null;

  try {
    const transactionResult = await runGroupMembershipTransaction(async session => {
      const room = await GroupCallRoom.findOne({ providerRoomName })
        .select('+providerRoomName')
        .session(session);
      if (!room) {
        return { accepted: true, ignored: true, action: 'unknown_room' };
      }
      const duplicate = await GroupCallProviderEvent.findOne({ eventId })
        .session(session)
        .lean();
      if (duplicate) {
        return {
          accepted: true,
          duplicate: true,
          action: duplicate.action,
          callId: room.callId,
        };
      }
      const [eventRecord] = await GroupCallProviderEvent.create([{
        eventId,
        eventType,
        callRoom: room._id,
        callId: room.callId,
        providerEventAt,
        processingStatus: 'received',
        action: 'none',
        retentionReviewAt: plusDays(receivedAt, retentionReviewDays()),
      }], { session });

      let participant = null;
      let action = 'unsupported_event';
      let processingStatus = 'ignored';
      let operationalJoinLatencyMs = null;

      if (eventType === 'room_started') {
        action = 'room_observed';
        processingStatus = 'processed';
      } else if (eventType === 'room_finished') {
        const endedAt = providerEventAt;
        const durationSeconds = Math.max(
          0,
          Math.floor((endedAt.getTime() - room.startedAt.getTime()) / 1000)
        );
        const endedRoom = await GroupCallRoom.updateOne(
          {
            _id: room._id,
            status: { $in: OPEN_ROOM_STATUSES },
            activeSlot: 'active',
          },
          {
            $set: {
              status: 'ended',
              activeSlot: null,
              endedAt,
              durationSeconds,
              endReason: 'provider_empty',
              participantCount: 0,
              speakerCount: 0,
              listenerCount: 0,
            },
            $inc: { version: 1 },
          },
          { session }
        );
        if (endedRoom.modifiedCount === 1) {
          await GroupCallParticipant.updateMany(
            {
              callRoom: room._id,
              state: { $in: ['invited', 'joining', 'active'] },
            },
            {
              $set: {
                state: 'left',
                leftAt: endedAt,
                lastProviderEventAt: providerEventAt,
                lastProviderEventId: eventId,
              },
              $inc: { version: 1 },
            },
            { session }
          );
          await GroupCallAccessGrant.updateMany(
            {
              callRoom: room._id,
              revokedAt: null,
              expiresAt: { $gt: receivedAt },
            },
            {
              $set: {
                revokedAt: receivedAt,
                revokeReason: 'provider_room_finished',
              },
            },
            { session }
          );
          await stopOrCancelRoomRecording({
            roomId: room._id,
            session,
            now: receivedAt,
          });
          action = 'room_ended';
          processingStatus = 'processed';
        } else {
          action = 'already_projected';
        }
      } else if (PARTICIPANT_EVENTS.has(eventType)) {
        participant = await GroupCallParticipant.findOne({
          callRoom: room._id,
          providerIdentity: participantIdentity,
        }).select('+providerIdentity +lastProviderEventId').session(session);
        if (!participant) {
          action = 'unknown_participant';
        } else if (
          participant.lastProviderEventAt
          && participant.lastProviderEventAt > providerEventAt
        ) {
          action = 'stale_event';
        } else if (eventType === 'participant_joined') {
          if (
            participant.state !== 'active'
            && recordingBlocksNewParticipant(room)
          ) {
            participant.state = 'removed';
            participant.leftAt = receivedAt;
            participant.lastProviderEventAt = providerEventAt;
            participant.lastProviderEventId = eventId;
            participant.version += 1;
            await participant.save({ session });
            await GroupCallAccessGrant.updateMany(
              {
                callRoom: room._id,
                participant: participant._id,
                revokedAt: null,
              },
              {
                $set: {
                  revokedAt: receivedAt,
                  revokeReason: 'recording_consent_required',
                },
              },
              { session }
            );
            await enqueueGroupCallProviderCommand({
              type: 'remove_participant',
              callRoom: room._id,
              participant: participant._id,
              providerRoomName: room.providerRoomName,
              providerIdentity: participant.providerIdentity,
              version: participant.version,
              session,
              now: receivedAt,
            });
            action = 'recording_consent_required';
            processingStatus = 'processed';
          } else {
            const validGrant = await GroupCallAccessGrant.exists({
              callRoom: room._id,
              participant: participant._id,
              revokedAt: null,
              expiresAt: { $gt: receivedAt },
            }).session(session);
            if (!validGrant || room.status !== 'active' || room.activeSlot !== 'active') {
            action = 'grant_expired';
            } else {
              const wasActive = participant.state === 'active';
              const joinStartedAtMs = participant.state === 'joining'
                ? new Date(
                  participant.updatedAt || participant.createdAt
                ).getTime()
                : null;
              participant.state = 'active';
              participant.joinedAt = participant.joinedAt || providerEventAt;
              participant.leftAt = null;
              participant.lastProviderEventAt = providerEventAt;
              participant.lastProviderEventId = eventId;
              participant.version += 1;
              await participant.save({ session });
              if (!wasActive) {
                if (Number.isFinite(joinStartedAtMs)) {
                  operationalJoinLatencyMs = Math.max(
                    0,
                    providerEventAt.getTime() - joinStartedAtMs
                  );
                }
                await applyRoomCountDelta({
                  roomId: room._id,
                  delta: participantCountDelta(participant, 1),
                  session,
                });
              }
              action = wasActive ? 'already_projected' : 'participant_activated';
              processingStatus = 'processed';
            }
          }
        } else {
          const wasActive = participant.state === 'active';
          participant.state = 'left';
          participant.leftAt = providerEventAt;
          participant.lastProviderEventAt = providerEventAt;
          participant.lastProviderEventId = eventId;
          participant.version += 1;
          await participant.save({ session });
          if (wasActive) {
            await applyRoomCountDelta({
              roomId: room._id,
              delta: participantCountDelta(participant, -1),
              session,
            });
          }
          action = wasActive ? 'participant_left' : 'already_projected';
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
        callId: room.callId,
        operationalJoinLatencyMs,
      };
    });
    const {
      operationalJoinLatencyMs,
      ...result
    } = transactionResult;
    if (Number.isFinite(operationalJoinLatencyMs)) {
      recordChatOperation({
        service: 'calls',
        operation: 'group_call_join',
        outcome: 'success',
        durationMs: operationalJoinLatencyMs,
      });
    }
    return result;
  } catch (error) {
    if (error?.code === 11000) {
      return { accepted: true, duplicate: true, action: 'already_projected' };
    }
    throw error;
  }
};

module.exports = {
  processGroupCallProviderEvent,
  verifyLiveKitWebhookPayload,
};
