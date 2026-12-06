#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE6_LIVE_STREAM_ENABLED = 'true';
process.env.CHAT_PHASE6_LIVE_STREAM_HLS_ENABLED = 'true';
process.env.CHAT_LIVE_STREAM_SFU_MAX_VIEWERS = '1';
process.env.CHAT_LIVE_STREAM_SFU_MAX_PUBLISHERS = '3';
process.env.CHAT_LIVE_STREAM_SFU_VERIFIED_VIEWER_CAPACITY = '0';
process.env.CHAT_LIVE_STREAM_HLS_MAX_PUBLISHERS = '3';
process.env.CHAT_LIVE_STREAM_HLS_VERIFIED_VIEWER_CAPACITY = '1000';
process.env.CHAT_LIVE_STREAM_HLS_CAPACITY_EVIDENCE_ID =
  'qa-reviewed-hls-capacity-evidence';
process.env.CHAT_LIVE_STREAM_HLS_S3_BUCKET = 'qa-private-live-streams';
process.env.CHAT_LIVE_STREAM_HLS_S3_REGION = 'us-test-1';
process.env.CHAT_LIVE_STREAM_HLS_S3_ENDPOINT = 'https://s3.example.test';
process.env.CHAT_LIVE_STREAM_HLS_S3_ACCESS_KEY = 'qa-live-stream-access-key';
process.env.CHAT_LIVE_STREAM_HLS_S3_SECRET_KEY =
  'qa-live-stream-secret-key-32-characters-minimum';
process.env.CHAT_LIVE_STREAM_HLS_PRIVATE_BUCKET_CONFIRMED = 'true';
process.env.CHAT_LIVE_STREAM_HLS_CDN_BASE_URL =
  'https://cdn.example.test/private-live';
process.env.CHAT_LIVE_STREAM_HLS_CDN_SIGNING_SECRET =
  'qa-cdn-signing-secret-32-characters-minimum';
process.env.CHAT_LIVE_STREAM_HLS_EDGE_ADMISSION_CONFIRMED = 'true';
process.env.CHAT_LIVE_STREAM_HLS_WORKER_LEASE_MS = '5000';
process.env.CHAT_LIVE_STREAM_HLS_WORKER_MAX_ATTEMPTS = '3';
process.env.CHAT_LIVE_STREAM_PROVIDER_COMMAND_LEASE_MS = '5000';
process.env.CHAT_LIVE_STREAM_PROVIDER_COMMAND_MAX_ATTEMPTS = '3';
process.env.CHAT_LIVE_STREAM_JOIN_RESERVATION_SECONDS = '60';
process.env.JWT_SECRET =
  process.env.JWT_SECRET || 'qa-jwt-secret-at-least-thirty-two-characters';
process.env.DEVICE_ID_HASH_SECRET =
  'qa-device-id-hash-secret-at-least-thirty-two-characters';
process.env.LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || 'qa-livekit-key';
process.env.LIVEKIT_API_SECRET =
  process.env.LIVEKIT_API_SECRET
  || 'qa-livekit-secret-at-least-thirty-two-characters';
process.env.LIVEKIT_WS_URL =
  process.env.LIVEKIT_WS_URL || 'wss://livekit.example.test';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { EgressStatus } = require('@livekit/protocol');
const Channel = require('../models/Channel');
const ChannelAdministrator = require('../models/ChannelAdministrator');
const ChannelAnalyticsDailyBucket = require('../models/ChannelAnalyticsDailyBucket');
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
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const User = require('../models/User');
const {
  processChannelLiveStreamHlsBatch,
} = require('../jobs/channelLiveStreamHlsWorker');
const {
  processChannelLiveStreamProviderCommandBatch,
} = require('../jobs/channelLiveStreamProviderCommandWorker');
const {
  addChannelSubscriber,
  createChannel,
} = require('../services/channelFoundationService');
const {
  createChannelLiveStream,
  endChannelLiveStream,
  expireChannelLiveStreamJoinReservations,
  getChannelLiveStreamManifest,
  issueChannelLiveStreamAccessGrant,
  joinChannelLiveStream,
  removeUserChannelLiveStreamData,
  startScheduledChannelLiveStream,
} = require('../services/channelLiveStreamService');
const {
  processChannelLiveStreamProviderEvent,
} = require('../services/channelLiveStreamProviderEventService');
const {
  enqueueChannelLiveStreamProviderCommand,
} = require('../services/channelLiveStreamProviderCommandService');
const { hashDeviceId } = require('../utils/deviceIdentity');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};
const providerEvent = ({
  roomName,
  identity = null,
  event,
  at,
}) => ({
  id: `ls_evt_${crypto.randomUUID().replace(/-/g, '')}`,
  event,
  createdAt: Math.floor(at.getTime() / 1000),
  room: { name: roomName },
  ...(identity ? { participant: { identity } } : {}),
});
const loadHiddenStream = streamId => ChannelLiveStream.findOne({ streamId })
  .select(
    '+providerRoomName +providerEgressId +hlsPlaylistObjectKey '
    + '+hlsLivePlaylistObjectKey +hlsSegmentPrefix +operationClaimToken'
  );
const loadHiddenParticipant = participantId => (
  ChannelLiveStreamParticipant.findOne({ participantId })
    .select('+providerIdentity +deviceIdHash')
);
const matchingEgress = ({ stream, egressId, status }) => ({
  egressId,
  roomName: stream.providerRoomName,
  status,
  request: {
    value: {
      segmentOutputs: [{
        playlistName: stream.hlsPlaylistObjectKey,
        livePlaylistName: stream.hlsLivePlaylistObjectKey,
        filenamePrefix: stream.hlsSegmentPrefix,
      }],
    },
  },
  ...(status === EgressStatus.EGRESS_COMPLETE ? {
    segmentResults: [{
      playlistName: stream.hlsPlaylistObjectKey,
      livePlaylistName: stream.hlsLivePlaylistObjectKey,
      playlistLocation: `s3://qa/${stream.hlsPlaylistObjectKey}`,
    }],
  } : {}),
});

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Channel live-stream integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 4 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_live_stream_${runId}_${index}`,
    fullName: `QA Live Stream ${index}`,
    password: 'integration-only-not-a-login-secret',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  let channelId = null;
  let conversationId = null;
  const createdStreamIds = [];
  const createdStreamObjectIds = [];
  const device = index => hashDeviceId(`qa-live-stream-${runId}-${index}`);

  try {
    await User.collection.insertMany(users, { ordered: true });
    const channel = await createChannel({
      ownerUserId: users[0]._id,
      title: `QA Live Stream Channel ${runId}`,
      description: 'Phase 6 live-stream integration',
    });
    channelId = channel.id;
    conversationId = channel.conversationId;
    for (const subscriber of users.slice(1)) {
      await addChannelSubscriber({
        channelKey: channel.key,
        actorUserId: users[0]._id,
        targetUserId: subscriber._id,
      });
    }

    await expectCode(
      () => createChannelLiveStream({
        channelKey: channel.key,
        actorUserId: users[1]._id,
        deviceIdHash: device(10),
        title: 'Unauthorized stream',
      }),
      'CHANNEL_ADMIN_REQUIRED'
    );

    const interactive = await createChannelLiveStream({
      channelKey: channel.key,
      actorUserId: users[0]._id,
      deviceIdHash: device(0),
      title: 'Interactive launch stream',
      callType: 'video',
      deliveryMode: 'interactive_sfu',
      maxViewers: 1,
      maxPublishers: 2,
    });
    createdStreamIds.push(interactive.stream.streamId);
    let storedInteractive = await loadHiddenStream(interactive.stream.streamId);
    createdStreamObjectIds.push(storedInteractive._id);
    assert.equal(interactive.stream.status, 'starting');
    assert.equal(interactive.stream.capacity.admissionLimit, 1);
    assert.equal(interactive.stream.capacity.capacityVerified, false);
    assert.equal(interactive.stream.capacity.displayedViewerLimit, null);
    assert.equal(interactive.stream.providerRoomName, undefined);
    assert.equal(interactive.participant.role, 'host');
    assert.equal(storedInteractive.reservedPublisherCount, 1);

    await expectCode(
      () => joinChannelLiveStream({
        channelKey: channel.key,
        streamId: interactive.stream.streamId,
        userId: users[1]._id,
        deviceIdHash: device(1),
      }),
      'CHANNEL_LIVE_STREAM_NOT_LIVE'
    );

    const hostGrant = await issueChannelLiveStreamAccessGrant({
      channelKey: channel.key,
      streamId: interactive.stream.streamId,
      userId: users[0]._id,
      deviceIdHash: device(0),
    });
    assert.ok(hostGrant.token);
    assert.equal(hostGrant.grant.canPublishAudio, true);
    assert.equal(hostGrant.grant.canPublishVideo, true);
    const storedHost = await loadHiddenParticipant(
      interactive.participant.participantId
    );
    assert.match(storedHost.providerIdentity, /^lks_[a-f0-9]{32}$/);
    assert.equal(
      await ChannelLiveStreamAccessGrant.countDocuments({
        liveStream: storedInteractive._id,
      }),
      1
    );
    assert.equal(
      (await ChannelLiveStreamAccessGrant.findOne({
        liveStream: storedInteractive._id,
      }).select('+tokenHash')).tokenHash,
      crypto.createHash('sha256').update(hostGrant.token).digest('hex')
    );

    const startedAt = new Date(Date.now() + 1000);
    const activation = await processChannelLiveStreamProviderEvent({
      event: providerEvent({
        roomName: storedInteractive.providerRoomName,
        identity: storedHost.providerIdentity,
        event: 'participant_joined',
        at: startedAt,
      }),
      receivedAt: startedAt,
    });
    assert.equal(activation.action, 'stream_activated');
    storedInteractive = await loadHiddenStream(interactive.stream.streamId);
    assert.equal(storedInteractive.status, 'active');
    assert.equal(storedInteractive.activePublisherCount, 1);

    const viewer = await joinChannelLiveStream({
      channelKey: channel.key,
      streamId: interactive.stream.streamId,
      userId: users[1]._id,
      deviceIdHash: device(1),
    });
    assert.equal(viewer.participant.role, 'viewer');
    const viewerGrant = await issueChannelLiveStreamAccessGrant({
      channelKey: channel.key,
      streamId: interactive.stream.streamId,
      userId: users[1]._id,
      deviceIdHash: device(1),
    });
    assert.equal(viewerGrant.grant.canPublishAudio, false);
    assert.equal(viewerGrant.grant.canPublishVideo, false);
    assert.equal(viewerGrant.grant.canPublishScreen, false);
    await expectCode(
      () => joinChannelLiveStream({
        channelKey: channel.key,
        streamId: interactive.stream.streamId,
        userId: users[2]._id,
        deviceIdHash: device(2),
      }),
      'CHANNEL_LIVE_STREAM_CAPACITY_REACHED'
    );

    const storedViewer = await loadHiddenParticipant(viewer.participant.participantId);
    const viewerJoinedAt = new Date(startedAt.getTime() + 1000);
    const viewerActivationEvent = providerEvent({
      roomName: storedInteractive.providerRoomName,
      identity: storedViewer.providerIdentity,
      event: 'participant_joined',
      at: viewerJoinedAt,
    });
    const viewerActivation = await processChannelLiveStreamProviderEvent({
      event: viewerActivationEvent,
      receivedAt: viewerJoinedAt,
    });
    assert.equal(viewerActivation.action, 'participant_activated');
    const duplicateViewerActivation = await processChannelLiveStreamProviderEvent({
      event: viewerActivationEvent,
      receivedAt: viewerJoinedAt,
    });
    assert.equal(duplicateViewerActivation.duplicate, true);
    assert.equal(
      (await loadHiddenStream(interactive.stream.streamId)).activeViewerCount,
      1
    );

    await ConversationMember.updateOne(
      { conversation: conversationId, user: users[1]._id },
      { $set: { status: 'left', leftAt: new Date() } }
    );
    const revokedAt = new Date(viewerJoinedAt.getTime() + 1000);
    const revoked = await processChannelLiveStreamProviderEvent({
      event: providerEvent({
        roomName: storedInteractive.providerRoomName,
        identity: storedViewer.providerIdentity,
        event: 'participant_joined',
        at: revokedAt,
      }),
      receivedAt: revokedAt,
    });
    assert.equal(revoked.action, 'membership_revoked');
    assert.equal(
      (await ChannelLiveStreamParticipant.findById(storedViewer._id)).state,
      'removed'
    );
    storedInteractive = await loadHiddenStream(interactive.stream.streamId);
    assert.equal(storedInteractive.reservedViewerCount, 0);
    assert.equal(storedInteractive.activeViewerCount, 0);
    assert.equal(
      await ChannelLiveStreamProviderCommand.countDocuments({
        liveStream: storedInteractive._id,
        type: 'remove_participant',
      }),
      1
    );
    await ConversationMember.updateOne(
      { conversation: conversationId, user: users[1]._id },
      { $set: { status: 'active', leftAt: null } }
    );

    const expiringViewer = await joinChannelLiveStream({
      channelKey: channel.key,
      streamId: interactive.stream.streamId,
      userId: users[2]._id,
      deviceIdHash: device(2),
    });
    await ChannelLiveStreamParticipant.updateOne(
      { participantId: expiringViewer.participant.participantId },
      { $set: { reservedAt: new Date(Date.now() - 10 * 60 * 1000) } }
    );
    const expiry = await expireChannelLiveStreamJoinReservations({
      now: new Date(),
      limit: 10,
    });
    assert.equal(expiry.expired, 1);
    storedInteractive = await loadHiddenStream(interactive.stream.streamId);
    assert.equal(storedInteractive.reservedViewerCount, 0);

    const endedInteractive = await endChannelLiveStream({
      channelKey: channel.key,
      streamId: interactive.stream.streamId,
      actorUserId: users[0]._id,
      expectedVersion: storedInteractive.version,
    });
    assert.equal(endedInteractive.stream.status, 'ended');
    assert.equal(endedInteractive.stream.activeSlot, null);

    const scheduled = await createChannelLiveStream({
      channelKey: channel.key,
      actorUserId: users[0]._id,
      title: 'Scheduled stream',
      scheduledAt: new Date(Date.now() + 10 * 60 * 1000),
      deliveryMode: 'interactive_sfu',
    });
    createdStreamIds.push(scheduled.stream.streamId);
    createdStreamObjectIds.push(
      (await ChannelLiveStream.findOne({ streamId: scheduled.stream.streamId }))._id
    );
    const cancelled = await endChannelLiveStream({
      channelKey: channel.key,
      streamId: scheduled.stream.streamId,
      actorUserId: users[0]._id,
      expectedVersion: scheduled.stream.version,
    });
    assert.equal(cancelled.stream.status, 'cancelled');

    const scheduledStart = await createChannelLiveStream({
      channelKey: channel.key,
      actorUserId: users[0]._id,
      title: 'Scheduled start stream',
      scheduledAt: new Date(Date.now() + 15 * 60 * 1000),
      deliveryMode: 'interactive_sfu',
    });
    createdStreamIds.push(scheduledStart.stream.streamId);
    createdStreamObjectIds.push(
      (await ChannelLiveStream.findOne({
        streamId: scheduledStart.stream.streamId,
      }))._id
    );
    const startedSchedule = await startScheduledChannelLiveStream({
      channelKey: channel.key,
      streamId: scheduledStart.stream.streamId,
      actorUserId: users[0]._id,
      deviceIdHash: device(20),
      expectedVersion: scheduledStart.stream.version,
    });
    assert.equal(startedSchedule.stream.status, 'starting');
    await endChannelLiveStream({
      channelKey: channel.key,
      streamId: scheduledStart.stream.streamId,
      actorUserId: users[0]._id,
      expectedVersion: startedSchedule.stream.version,
    });

    const hls = await createChannelLiveStream({
      channelKey: channel.key,
      actorUserId: users[0]._id,
      deviceIdHash: device(30),
      title: 'HLS broadcast stream',
      deliveryMode: 'broadcast_hls',
      maxViewers: 1000,
      maxPublishers: 2,
    });
    createdStreamIds.push(hls.stream.streamId);
    let storedHls = await loadHiddenStream(hls.stream.streamId);
    createdStreamObjectIds.push(storedHls._id);
    assert.equal(hls.stream.capacity.capacityVerified, true);
    assert.equal(hls.stream.capacity.displayedViewerLimit, 1000);
    const hlsHostGrant = await issueChannelLiveStreamAccessGrant({
      channelKey: channel.key,
      streamId: hls.stream.streamId,
      userId: users[0]._id,
      deviceIdHash: device(30),
    });
    assert.equal(hlsHostGrant.grant.canPublishVideo, true);
    const hlsHost = await loadHiddenParticipant(hls.participant.participantId);
    const hlsPublisherAt = new Date(Date.now() + 2000);
    const queued = await processChannelLiveStreamProviderEvent({
      event: providerEvent({
        roomName: storedHls.providerRoomName,
        identity: hlsHost.providerIdentity,
        event: 'participant_joined',
        at: hlsPublisherAt,
      }),
      receivedAt: new Date(),
    });
    assert.equal(queued.action, 'hls_start_queued');
    storedHls = await loadHiddenStream(hls.stream.streamId);
    assert.equal(storedHls.hlsStatus, 'start_pending');
    let startCalls = 0;
    const hlsStartResult = await processChannelLiveStreamHlsBatch({
      limit: 1,
      client: {
        listEgress: async () => [],
        startRoomCompositeEgress: async (roomName, output) => {
          startCalls += 1;
          assert.equal(roomName, storedHls.providerRoomName);
          assert.equal(
            output.segments.playlistName,
            storedHls.hlsPlaylistObjectKey
          );
          return {
            egressId: `qa-egress-${runId}-1`,
            roomName,
            status: EgressStatus.EGRESS_ACTIVE,
          };
        },
      },
    });
    if (hlsStartResult.completed !== 1) {
      const failedStart = await loadHiddenStream(hls.stream.streamId);
      throw new Error(
        `HLS start batch did not complete: ${JSON.stringify(hlsStartResult)} `
        + `${failedStart?.lastErrorCode || ''}`
      );
    }
    assert.equal(startCalls, 1);
    storedHls = await loadHiddenStream(hls.stream.streamId);
    assert.equal(storedHls.status, 'active');
    assert.equal(storedHls.hlsStatus, 'live');

    const hlsViewerJoin = await joinChannelLiveStream({
      channelKey: channel.key,
      streamId: hls.stream.streamId,
      userId: users[1]._id,
      deviceIdHash: device(31),
    });
    assert.equal(hlsViewerJoin.delivery.mode, 'broadcast_hls');
    assert.equal(hlsViewerJoin.delivery.manifestReady, true);
    assert.equal(hlsViewerJoin.participant, null);
    assert.equal(
      await ChannelLiveStreamParticipant.countDocuments({
        liveStream: storedHls._id,
        role: 'viewer',
      }),
      0
    );
    const manifest = await getChannelLiveStreamManifest({
      channelKey: channel.key,
      streamId: hls.stream.streamId,
      userId: users[1]._id,
    });
    assert.match(manifest.url, /^https:\/\/cdn\.example\.test\//);
    assert.match(manifest.url, /signature=/);
    assert.doesNotMatch(manifest.url, new RegExp(String(users[1]._id), 'i'));

    await endChannelLiveStream({
      channelKey: channel.key,
      streamId: hls.stream.streamId,
      actorUserId: users[0]._id,
      expectedVersion: storedHls.version,
    });
    storedHls = await loadHiddenStream(hls.stream.streamId);
    assert.equal(storedHls.status, 'ending');
    assert.equal(storedHls.hlsStatus, 'stop_pending');
    const stoppedHls = matchingEgress({
      stream: storedHls,
      egressId: storedHls.providerEgressId,
      status: EgressStatus.EGRESS_COMPLETE,
    });
    const hlsStopResult = await processChannelLiveStreamHlsBatch({
      limit: 1,
      client: {
        stopEgress: async egressId => {
          assert.equal(egressId, storedHls.providerEgressId);
          return stoppedHls;
        },
        listEgress: async () => [stoppedHls],
      },
    });
    assert.equal(hlsStopResult.completed, 1);
    storedHls = await loadHiddenStream(hls.stream.streamId);
    assert.equal(storedHls.status, 'ended');
    assert.equal(storedHls.hlsStatus, 'stopped');
    assert.equal(storedHls.activeSlot, null);

    const recoveredHls = await createChannelLiveStream({
      channelKey: channel.key,
      actorUserId: users[0]._id,
      deviceIdHash: device(40),
      title: 'HLS crash recovery stream',
      deliveryMode: 'broadcast_hls',
      maxViewers: 1000,
    });
    createdStreamIds.push(recoveredHls.stream.streamId);
    let storedRecovered = await loadHiddenStream(recoveredHls.stream.streamId);
    createdStreamObjectIds.push(storedRecovered._id);
    await issueChannelLiveStreamAccessGrant({
      channelKey: channel.key,
      streamId: recoveredHls.stream.streamId,
      userId: users[0]._id,
      deviceIdHash: device(40),
    });
    const recoveredHost = await loadHiddenParticipant(
      recoveredHls.participant.participantId
    );
    const recoveredAt = new Date(Date.now() + 3000);
    await processChannelLiveStreamProviderEvent({
      event: providerEvent({
        roomName: storedRecovered.providerRoomName,
        identity: recoveredHost.providerIdentity,
        event: 'participant_joined',
        at: recoveredAt,
      }),
      receivedAt: new Date(),
    });
    storedRecovered = await loadHiddenStream(recoveredHls.stream.streamId);
    const existingActiveEgress = matchingEgress({
      stream: storedRecovered,
      egressId: `qa-egress-${runId}-recovered`,
      status: EgressStatus.EGRESS_ACTIVE,
    });
    let duplicateStartCalls = 0;
    await processChannelLiveStreamHlsBatch({
      limit: 1,
      client: {
        listEgress: async () => [existingActiveEgress],
        startRoomCompositeEgress: async () => {
          duplicateStartCalls += 1;
          return existingActiveEgress;
        },
      },
    });
    assert.equal(duplicateStartCalls, 0);
    storedRecovered = await loadHiddenStream(recoveredHls.stream.streamId);
    assert.equal(storedRecovered.providerEgressId, existingActiveEgress.egressId);
    assert.equal(storedRecovered.hlsStatus, 'live');
    await endChannelLiveStream({
      channelKey: channel.key,
      streamId: recoveredHls.stream.streamId,
      actorUserId: users[0]._id,
      expectedVersion: storedRecovered.version,
    });
    storedRecovered = await loadHiddenStream(recoveredHls.stream.streamId);
    const recoveredComplete = matchingEgress({
      stream: storedRecovered,
      egressId: existingActiveEgress.egressId,
      status: EgressStatus.EGRESS_COMPLETE,
    });
    await processChannelLiveStreamHlsBatch({
      limit: 1,
      client: {
        stopEgress: async () => recoveredComplete,
        listEgress: async () => [recoveredComplete],
      },
    });

    await ChannelLiveStreamProviderCommand.updateMany(
      { liveStream: { $in: createdStreamObjectIds } },
      {
        $set: {
          status: 'completed',
          completedAt: new Date(),
          completionReason: 'applied',
          claimToken: '',
          leaseUntil: null,
        },
      }
    );
    const durableCommand = await enqueueChannelLiveStreamProviderCommand({
      type: 'remove_participant',
      liveStream: storedInteractive._id,
      providerRoomName: storedInteractive.providerRoomName,
      providerIdentity: `lks_${'a'.repeat(32)}`,
      version: 999,
    });
    let commandExecutions = 0;
    const executeOnce = async () => {
      commandExecutions += 1;
      await new Promise(resolve => setTimeout(resolve, 25));
    };
    await Promise.all([
      processChannelLiveStreamProviderCommandBatch({
        limit: 1,
        execute: executeOnce,
      }),
      processChannelLiveStreamProviderCommandBatch({
        limit: 1,
        execute: executeOnce,
      }),
    ]);
    assert.equal(commandExecutions, 1);
    assert.equal(
      (await ChannelLiveStreamProviderCommand.findById(durableCommand._id)).status,
      'completed'
    );

    assert.ok(await ChatOutboxEvent.exists({
      aggregateId: storedInteractive._id,
      eventType: 'channel.live_stream.live',
    }));
    assert.ok(await ChatOutboxEvent.exists({
      aggregateId: storedHls._id,
      eventType: 'channel.live_stream.ended',
    }));
    assert.equal(
      await ChannelLiveStreamProviderEvent.countDocuments({
        liveStream: storedInteractive._id,
      }),
      3
    );

    const cleanupStream = await createChannelLiveStream({
      channelKey: channel.key,
      actorUserId: users[0]._id,
      deviceIdHash: device(50),
      title: 'Account cleanup stream',
      deliveryMode: 'interactive_sfu',
      maxViewers: 1,
    });
    createdStreamIds.push(cleanupStream.stream.streamId);
    let storedCleanup = await loadHiddenStream(cleanupStream.stream.streamId);
    createdStreamObjectIds.push(storedCleanup._id);
    await issueChannelLiveStreamAccessGrant({
      channelKey: channel.key,
      streamId: cleanupStream.stream.streamId,
      userId: users[0]._id,
      deviceIdHash: device(50),
    });
    const cleanupHost = await loadHiddenParticipant(
      cleanupStream.participant.participantId
    );
    const cleanupAt = new Date(Date.now() + 4000);
    await processChannelLiveStreamProviderEvent({
      event: providerEvent({
        roomName: storedCleanup.providerRoomName,
        identity: cleanupHost.providerIdentity,
        event: 'participant_joined',
        at: cleanupAt,
      }),
      receivedAt: cleanupAt,
    });
    const cleanupViewer = await joinChannelLiveStream({
      channelKey: channel.key,
      streamId: cleanupStream.stream.streamId,
      userId: users[3]._id,
      deviceIdHash: device(53),
    });
    await issueChannelLiveStreamAccessGrant({
      channelKey: channel.key,
      streamId: cleanupStream.stream.streamId,
      userId: users[3]._id,
      deviceIdHash: device(53),
    });
    const cleanupResult = await removeUserChannelLiveStreamData({
      userId: users[3]._id,
    });
    assert.equal(cleanupResult.participants, 1);
    assert.equal(
      await ChannelLiveStreamParticipant.countDocuments({
        participantId: cleanupViewer.participant.participantId,
      }),
      0
    );
    assert.equal(
      await ChannelLiveStreamAccessGrant.countDocuments({ user: users[3]._id }),
      0
    );
    storedCleanup = await loadHiddenStream(cleanupStream.stream.streamId);
    assert.equal(storedCleanup.reservedViewerCount, 0);
    await endChannelLiveStream({
      channelKey: channel.key,
      streamId: cleanupStream.stream.streamId,
      actorUserId: users[0]._id,
      expectedVersion: storedCleanup.version,
    });

    console.log('channel live-stream permission, scheduling, SFU admission, least-privilege grants, provider presence, membership revocation, reservation expiry, HLS start/stop/manifest, crash recovery, durable command claim, outbox and account cleanup integration smoke ok');
  } finally {
    if (createdStreamObjectIds.length) {
      await ChatOutboxEvent.deleteMany({
        aggregateId: { $in: createdStreamObjectIds },
      });
      await ChannelLiveStreamProviderCommand.deleteMany({
        liveStream: { $in: createdStreamObjectIds },
      });
      await ChannelLiveStreamProviderEvent.deleteMany({
        liveStream: { $in: createdStreamObjectIds },
      });
      await ChannelLiveStreamAccessGrant.deleteMany({
        liveStream: { $in: createdStreamObjectIds },
      });
      await ChannelLiveStreamParticipant.deleteMany({
        liveStream: { $in: createdStreamObjectIds },
      });
      await ChannelLiveStream.deleteMany({
        _id: { $in: createdStreamObjectIds },
      });
    }
    if (channelId) await ChannelAdministrator.deleteMany({ channel: channelId });
    if (conversationId) {
      await ChannelAnalyticsDailyBucket.deleteMany({ conversation: conversationId });
      await ConversationMember.deleteMany({ conversation: conversationId });
      await Channel.deleteMany({ conversation: conversationId });
      await Conversation.deleteOne({ _id: conversationId });
    }
    await User.deleteMany({ _id: { $in: users.map(user => user._id) } });
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[channel-live-stream-integration] Failed:', error);
  process.exitCode = 1;
});
