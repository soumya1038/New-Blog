#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const Channel = require('../models/Channel');
const ChannelLiveStream = require('../models/ChannelLiveStream');
const ChannelLiveStreamAccessGrant = require(
  '../models/ChannelLiveStreamAccessGrant'
);
const ChannelLiveStreamParticipant = require(
  '../models/ChannelLiveStreamParticipant'
);
const ChannelLiveStreamProviderCommand = require(
  '../models/ChannelLiveStreamProviderCommand'
);
const ChannelLiveStreamProviderEvent = require(
  '../models/ChannelLiveStreamProviderEvent'
);
const ConversationMember = require('../models/ConversationMember');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-channel-live-stream-foundation');
const ROOM_PATTERN = /^lk_stream_[a-f0-9]{32}$/;
const PARTICIPANT_PATTERN = /^lks_[a-f0-9]{32}$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TOKEN_HASH_PATTERN = /^[a-f0-9]{64}$/;

const duplicateCount = async (Model, match, expression) => {
  const rows = await Model.aggregate([
    { $match: match },
    { $group: { _id: expression, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};
const terminalStatuses = new Set(['ended', 'cancelled', 'failed']);
const processingHlsStatuses = new Set(['start_processing', 'stop_processing', 'finalizing']);
const pendingHlsStatuses = new Set(['start_pending', 'stop_pending']);

const runAudit = async () => {
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    streamsScanned: 0,
    participantsScanned: 0,
    grantsScanned: 0,
    providerEventsScanned: 0,
    providerCommandsScanned: 0,
    duplicateStreamIds: await duplicateCount(ChannelLiveStream, {}, '$streamId'),
    duplicateProviderRooms: await duplicateCount(
      ChannelLiveStream,
      {},
      '$providerRoomName'
    ),
    duplicateActiveChannels: await duplicateCount(
      ChannelLiveStream,
      { activeSlot: 'active' },
      '$channel'
    ),
    duplicateParticipantIds: await duplicateCount(
      ChannelLiveStreamParticipant,
      {},
      '$participantId'
    ),
    duplicateProviderIdentities: await duplicateCount(
      ChannelLiveStreamParticipant,
      {},
      '$providerIdentity'
    ),
    duplicateParticipantDevices: await duplicateCount(
      ChannelLiveStreamParticipant,
      {},
      {
        liveStream: '$liveStream',
        user: '$user',
        deviceIdHash: '$deviceIdHash',
      }
    ),
    duplicateGrantIds: await duplicateCount(
      ChannelLiveStreamAccessGrant,
      {},
      '$grantId'
    ),
    duplicateGrantTokenHashes: await duplicateCount(
      ChannelLiveStreamAccessGrant,
      {},
      '$tokenHash'
    ),
    duplicateProviderEventIds: await duplicateCount(
      ChannelLiveStreamProviderEvent,
      {},
      '$eventId'
    ),
    duplicateProviderCommandIds: await duplicateCount(
      ChannelLiveStreamProviderCommand,
      {},
      '$commandId'
    ),
    duplicateProviderCommandDedupeKeys: await duplicateCount(
      ChannelLiveStreamProviderCommand,
      {},
      '$dedupeKey'
    ),
    invalidChannelConversationLinks: 0,
    invalidStreamIdentities: 0,
    invalidStreamStates: 0,
    invalidCapacityEvidence: 0,
    invalidHlsProjection: 0,
    invalidCounterProjection: 0,
    invalidParticipantReferences: 0,
    invalidParticipantIdentities: 0,
    invalidParticipantDeliveryRole: 0,
    invalidGrantReferences: 0,
    invalidGrantProjection: 0,
    invalidProviderEventReferences: 0,
    invalidProviderEventProjection: 0,
    invalidProviderCommandReferences: 0,
    invalidProviderCommandProjection: 0,
    missingRetentionReview: 0,
    staleHlsOperationClaims: await ChannelLiveStream.countDocuments({
      hlsStatus: { $in: [...processingHlsStatuses] },
      operationLeaseUntil: { $lte: new Date() },
    }),
    dueHlsOperations: await ChannelLiveStream.countDocuments({
      hlsStatus: { $in: [...pendingHlsStatuses, 'finalizing'] },
      operationNextAttemptAt: { $lte: new Date() },
    }),
    dueProviderCommands: await ChannelLiveStreamProviderCommand.countDocuments({
      status: { $in: ['pending', 'retry'] },
      nextAttemptAt: { $lte: new Date() },
    }),
    migrated: {
      legacyLiveStreamsInferred: 0,
      providerRoomNamesCopied: 0,
      viewerRowsCreatedForHls: 0,
      recordsDeleted: 0,
    },
  };

  const streamById = new Map();
  const streamCursor = ChannelLiveStream.find({})
    .select(
      '+providerRoomName +createdBy +capacityEvidenceId +providerEgressId '
      + '+hlsPlaylistObjectKey +hlsLivePlaylistObjectKey +hlsSegmentPrefix '
      + '+operationClaimToken'
    )
    .sort({ _id: 1 })
    .cursor();
  for await (const stream of streamCursor) {
    report.streamsScanned += 1;
    streamById.set(String(stream._id), stream);
    const channel = await Channel.findById(stream.channel)
      .select('conversation')
      .lean();
    if (
      !channel
      || String(channel.conversation) !== String(stream.conversation)
    ) {
      report.invalidChannelConversationLinks += 1;
    }
    if (
      !UUID_PATTERN.test(stream.streamId || '')
      || !ROOM_PATTERN.test(stream.providerRoomName || '')
      || stream.providerRoomName
        !== `lk_stream_${stream.streamId.replace(/-/g, '')}`
    ) {
      report.invalidStreamIdentities += 1;
    }
    const terminal = terminalStatuses.has(stream.status);
    const invalidState = (
      (terminal && stream.activeSlot !== null)
      || (['starting', 'active', 'ending'].includes(stream.status)
        && stream.activeSlot !== 'active')
      || (stream.status === 'scheduled' && (
        stream.activeSlot !== null
        || !(stream.scheduledAt instanceof Date)
        || stream.startedAt
      ))
      || (stream.status === 'active' && !(stream.startedAt instanceof Date))
      || (terminal && !(stream.endedAt instanceof Date))
      || stream.reservedPublisherCount > stream.maxPublishers
      || stream.reservedViewerCount > stream.maxViewers
      || stream.activePublisherCount > stream.reservedPublisherCount
      || stream.activeViewerCount > stream.reservedViewerCount
      || stream.verifiedViewerLimit > stream.maxViewers
    );
    if (invalidState) report.invalidStreamStates += 1;
    if (
      (stream.verifiedViewerLimit > 0 && !stream.capacityEvidenceId)
      || (stream.verifiedViewerLimit === 0 && stream.capacityEvidenceId)
      || (
        stream.deliveryMode === 'broadcast_hls'
        && (
          stream.verifiedViewerLimit < 1
          || stream.maxViewers > stream.verifiedViewerLimit
        )
      )
    ) {
      report.invalidCapacityEvidence += 1;
    }
    const expectedPrefix = `channel-live-streams/${stream.streamId}`;
    const invalidHls = stream.deliveryMode === 'broadcast_hls'
      ? (
        stream.hlsPlaylistObjectKey !== `${expectedPrefix}/index.m3u8`
        || stream.hlsLivePlaylistObjectKey !== `${expectedPrefix}/live.m3u8`
        || stream.hlsSegmentPrefix !== `${expectedPrefix}/segments/segment`
        || stream.hlsStatus === 'disabled' && stream.status === 'active'
        || (
          processingHlsStatuses.has(stream.hlsStatus)
          && (
            !stream.operationClaimToken
            || !(stream.operationLeaseUntil instanceof Date)
          )
        )
        || (
          pendingHlsStatuses.has(stream.hlsStatus)
          && !(stream.operationNextAttemptAt instanceof Date)
        )
      )
      : (
        Boolean(stream.hlsPlaylistObjectKey)
        || Boolean(stream.hlsLivePlaylistObjectKey)
        || Boolean(stream.hlsSegmentPrefix)
        || stream.hlsStatus !== 'disabled'
        || Boolean(stream.providerEgressId)
      );
    if (invalidHls) report.invalidHlsProjection += 1;
    if (!(stream.retentionReviewAt instanceof Date)) {
      report.missingRetentionReview += 1;
    }
  }

  const observedCounts = new Map();
  const participantById = new Map();
  const participantCursor = ChannelLiveStreamParticipant.find({})
    .select('+deviceIdHash +providerIdentity +lastProviderEventId')
    .sort({ _id: 1 })
    .cursor();
  for await (const participant of participantCursor) {
    report.participantsScanned += 1;
    participantById.set(String(participant._id), participant);
    const stream = streamById.get(String(participant.liveStream));
    const membership = stream
      ? await ConversationMember.exists({
        conversation: stream.conversation,
        user: participant.user,
      })
      : null;
    if (
      !stream
      || !membership
      || participant.streamId !== stream.streamId
    ) {
      report.invalidParticipantReferences += 1;
    }
    if (
      !UUID_PATTERN.test(participant.participantId || '')
      || !PARTICIPANT_PATTERN.test(participant.providerIdentity || '')
      || !TOKEN_HASH_PATTERN.test(participant.deviceIdHash || '')
    ) {
      report.invalidParticipantIdentities += 1;
    }
    if (
      stream?.deliveryMode === 'broadcast_hls'
      && participant.role === 'viewer'
    ) {
      report.invalidParticipantDeliveryRole += 1;
    }
    if (stream && ['joining', 'active'].includes(participant.state)) {
      const counts = observedCounts.get(String(stream._id)) || {
        reservedPublisherCount: 0,
        reservedViewerCount: 0,
        activePublisherCount: 0,
        activeViewerCount: 0,
      };
      const publisher = participant.role !== 'viewer';
      counts[publisher ? 'reservedPublisherCount' : 'reservedViewerCount'] += 1;
      if (participant.state === 'active') {
        counts[publisher ? 'activePublisherCount' : 'activeViewerCount'] += 1;
      }
      observedCounts.set(String(stream._id), counts);
    }
  }
  for (const stream of streamById.values()) {
    const counts = observedCounts.get(String(stream._id)) || {
      reservedPublisherCount: 0,
      reservedViewerCount: 0,
      activePublisherCount: 0,
      activeViewerCount: 0,
    };
    if ([
      'reservedPublisherCount',
      'reservedViewerCount',
      'activePublisherCount',
      'activeViewerCount',
    ].some(key => Number(stream[key]) !== counts[key])) {
      report.invalidCounterProjection += 1;
    }
  }

  const grantCursor = ChannelLiveStreamAccessGrant.find({})
    .select('+tokenHash')
    .sort({ _id: 1 })
    .cursor();
  for await (const grant of grantCursor) {
    report.grantsScanned += 1;
    const stream = streamById.get(String(grant.liveStream));
    const participant = participantById.get(String(grant.participant));
    if (
      !stream
      || !participant
      || String(participant.user) !== String(grant.user)
      || String(participant.liveStream) !== String(grant.liveStream)
    ) {
      report.invalidGrantReferences += 1;
    }
    if (
      !UUID_PATTERN.test(grant.grantId || '')
      || !TOKEN_HASH_PATTERN.test(grant.tokenHash || '')
      || !(grant.expiresAt instanceof Date)
      || grant.expiresAt <= grant.issuedAt
      || (grant.revokedAt && !grant.revokeReason)
    ) {
      report.invalidGrantProjection += 1;
    }
  }

  const eventCursor = ChannelLiveStreamProviderEvent.find({})
    .sort({ _id: 1 })
    .cursor();
  for await (const event of eventCursor) {
    report.providerEventsScanned += 1;
    const stream = streamById.get(String(event.liveStream));
    if (
      !stream
      || event.streamId !== stream.streamId
      || (
        event.participant
        && !participantById.has(String(event.participant))
      )
    ) {
      report.invalidProviderEventReferences += 1;
    }
    if (
      !(event.providerEventAt instanceof Date)
      || event.processingStatus === 'received'
      || !(event.retentionReviewAt instanceof Date)
    ) {
      report.invalidProviderEventProjection += 1;
    }
  }

  const commandCursor = ChannelLiveStreamProviderCommand.find({})
    .select('+dedupeKey +providerRoomName +providerIdentity +claimToken')
    .sort({ _id: 1 })
    .cursor();
  for await (const command of commandCursor) {
    report.providerCommandsScanned += 1;
    const stream = streamById.get(String(command.liveStream));
    if (
      !stream
      || command.providerRoomName !== stream.providerRoomName
      || (
        command.participant
        && !participantById.has(String(command.participant))
      )
    ) {
      report.invalidProviderCommandReferences += 1;
    }
    if (
      !UUID_PATTERN.test(command.commandId || '')
      || !command.dedupeKey
      || (
        command.type === 'remove_participant'
        && !PARTICIPANT_PATTERN.test(command.providerIdentity || '')
      )
      || (command.type === 'end_room' && Boolean(command.providerIdentity))
      || (
        command.status === 'processing'
        && (!command.claimToken || !(command.leaseUntil instanceof Date))
      )
      || (
        command.status === 'completed'
        && !(command.completedAt instanceof Date)
      )
      || !(command.retentionReviewAt instanceof Date)
    ) {
      report.invalidProviderCommandProjection += 1;
    }
  }

  if (!execute) return report;
  if (!confirmed) {
    throw new Error(
      'Execution requires --execute --confirm-channel-live-stream-foundation'
    );
  }
  if (
    process.env.CHAT_PHASE6_LIVE_STREAM_ENABLED === 'true'
    || process.env.CHAT_PHASE6_LIVE_STREAM_HLS_ENABLED === 'true'
  ) {
    throw new Error(
      'Disable CHAT_PHASE6_LIVE_STREAM_ENABLED and CHAT_PHASE6_LIVE_STREAM_HLS_ENABLED before migration execution'
    );
  }
  const blockers = Object.entries(report)
    .filter(([key, value]) => (
      key !== 'mode'
      && key !== 'migrated'
      && !key.startsWith('due')
      && key !== 'staleHlsOperationClaims'
      && Number(value) > 0
    ))
    .map(([key]) => key);
  if (blockers.length) {
    throw new Error(
      `Channel live-stream migration blocked by: ${blockers.join(', ')}`
    );
  }
  return report;
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  try {
    console.log(JSON.stringify(await runAudit()));
  } finally {
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[channel-live-stream-migration] Failed:', error.message);
  process.exitCode = 1;
});
