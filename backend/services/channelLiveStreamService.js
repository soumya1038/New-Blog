const crypto = require('crypto');
const mongoose = require('mongoose');
const {
  AccessToken,
  TrackSource,
} = require('livekit-server-sdk');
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
const ConversationMember = require('../models/ConversationMember');
const { isChatPhase6FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  assertChannelPermission,
  getChannelContext,
  runChannelTransaction,
} = require('./channelFoundationService');
const {
  createLiveStreamManifestUrl,
  getLiveStreamHlsConfiguration,
  liveStreamHlsObjectPaths,
} = require('./channelLiveStreamHlsService');
const {
  enqueueChannelLiveStreamProviderCommand,
} = require('./channelLiveStreamProviderCommandService');

const streamError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const boundedInteger = (value, fallback, min, max) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
};
const plusDays = (date, days) => new Date(date.getTime() + days * 86400000);
const plusSeconds = (date, seconds) => new Date(date.getTime() + seconds * 1000);
const sameId = (left, right) => (
  String(left?._id || left || '') === String(right?._id || right || '')
);
const requireFeature = () => {
  if (!isChatPhase6FeatureEnabled('liveStream')) {
    throw streamError(
      404,
      'Channel live streams are not enabled',
      'FEATURE_DISABLED'
    );
  }
};
const normalizeStreamId = value => {
  const streamId = String(value || '').trim().toLowerCase();
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      streamId
    )
  ) {
    throw streamError(400, 'Invalid live-stream identifier', 'INVALID_STREAM_ID');
  }
  return streamId;
};
const normalizeDeviceIdHash = value => {
  const deviceIdHash = String(value || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(deviceIdHash)) {
    throw streamError(
      400,
      'A valid chat device identity is required',
      'INVALID_DEVICE_ID'
    );
  }
  return deviceIdHash;
};
const normalizeTitle = value => {
  const title = String(value || '').trim();
  if (!title || title.length > 120) {
    throw streamError(
      400,
      'Live-stream title must be 1-120 characters',
      'INVALID_LIVE_STREAM_TITLE'
    );
  }
  return title;
};
const normalizeCallType = value => {
  const callType = String(value || 'video').trim().toLowerCase();
  if (!['audio', 'video'].includes(callType)) {
    throw streamError(
      400,
      'Live stream type must be audio or video',
      'INVALID_LIVE_STREAM_TYPE'
    );
  }
  return callType;
};
const normalizeDeliveryMode = value => {
  const mode = String(value || 'interactive_sfu').trim().toLowerCase();
  if (!['interactive_sfu', 'broadcast_hls'].includes(mode)) {
    throw streamError(
      400,
      'Invalid live-stream delivery mode',
      'INVALID_LIVE_STREAM_DELIVERY_MODE'
    );
  }
  if (
    mode === 'broadcast_hls'
    && !isChatPhase6FeatureEnabled('liveStreamHls')
  ) {
    throw streamError(
      409,
      'HLS broadcast delivery has not been enabled',
      'CHANNEL_LIVE_STREAM_HLS_NOT_READY'
    );
  }
  return mode;
};
const normalizeExpectedVersion = value => {
  const version = Number(value);
  if (!Number.isSafeInteger(version) || version < 0) {
    throw streamError(
      400,
      'A non-negative expected version is required',
      'INVALID_VERSION'
    );
  }
  return version;
};
const normalizeScheduledAt = ({ value, now }) => {
  if (value === null || value === undefined || value === '') return null;
  const scheduledAt = new Date(value);
  if (Number.isNaN(scheduledAt.getTime())) {
    throw streamError(
      400,
      'Invalid live-stream schedule',
      'INVALID_LIVE_STREAM_SCHEDULE'
    );
  }
  const minimum = now.getTime() + 5 * 60 * 1000;
  const maximum = now.getTime() + 365 * 86400000;
  if (scheduledAt.getTime() < minimum || scheduledAt.getTime() > maximum) {
    throw streamError(
      400,
      'Live streams must be scheduled from five minutes to 365 days ahead',
      'INVALID_LIVE_STREAM_SCHEDULE'
    );
  }
  return scheduledAt;
};
const retentionReviewDays = () => boundedInteger(
  process.env.CHAT_LIVE_STREAM_RETENTION_REVIEW_DAYS,
  365,
  1,
  3650
);
const grantTtlSeconds = () => boundedInteger(
  process.env.CHAT_LIVE_STREAM_GRANT_TTL_SECONDS,
  180,
  60,
  3600
);
const maxParticipantDevicesPerUser = () => boundedInteger(
  process.env.CHAT_LIVE_STREAM_MAX_DEVICES_PER_USER,
  3,
  1,
  10
);
const providerConfiguration = () => {
  const apiKey = String(process.env.LIVEKIT_API_KEY || '').trim();
  const apiSecret = String(process.env.LIVEKIT_API_SECRET || '').trim();
  const wsUrl = String(process.env.LIVEKIT_WS_URL || '').trim();
  if (!apiKey || !apiSecret || !/^wss?:\/\//i.test(wsUrl)) {
    throw streamError(
      503,
      'LiveKit is not configured',
      'LIVEKIT_NOT_CONFIGURED'
    );
  }
  return { apiKey, apiSecret, wsUrl };
};
const verifiedSfuCapacity = maxViewers => {
  const evidenceId = String(
    process.env.CHAT_LIVE_STREAM_SFU_CAPACITY_EVIDENCE_ID || ''
  ).trim();
  const verified = boundedInteger(
    process.env.CHAT_LIVE_STREAM_SFU_VERIFIED_VIEWER_CAPACITY,
    0,
    0,
    10000
  );
  if (
    verified < 1
    || verified > maxViewers
    || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{7,159}$/.test(evidenceId)
  ) {
    return { verifiedViewerLimit: 0, capacityEvidenceId: '' };
  }
  return { verifiedViewerLimit: verified, capacityEvidenceId: evidenceId };
};
const capacityForDeliveryMode = ({ deliveryMode, requestedPublishers, requestedViewers }) => {
  if (deliveryMode === 'broadcast_hls') {
    const configuration = getLiveStreamHlsConfiguration();
    const maximumPublishers = boundedInteger(
      process.env.CHAT_LIVE_STREAM_HLS_MAX_PUBLISHERS,
      25,
      1,
      100
    );
    const maxPublishers = requestedPublishers === undefined
      ? maximumPublishers
      : boundedInteger(requestedPublishers, -1, 1, maximumPublishers);
    const maxViewers = requestedViewers === undefined
      ? configuration.verifiedViewerLimit
      : boundedInteger(
        requestedViewers,
        -1,
        1,
        configuration.verifiedViewerLimit
      );
    if (maxPublishers < 1 || maxViewers < 1) {
      throw streamError(
        400,
        'Requested HLS capacity exceeds the verified tier',
        'INVALID_LIVE_STREAM_CAPACITY'
      );
    }
    return {
      capacityTier: 'broadcast_launch',
      maxPublishers,
      maxViewers,
      verifiedViewerLimit: configuration.verifiedViewerLimit,
      capacityEvidenceId: configuration.evidenceId,
    };
  }
  const maximumPublishers = boundedInteger(
    process.env.CHAT_LIVE_STREAM_SFU_MAX_PUBLISHERS,
    25,
    1,
    100
  );
  const maximumViewers = boundedInteger(
    process.env.CHAT_LIVE_STREAM_SFU_MAX_VIEWERS,
    500,
    1,
    10000
  );
  const maxPublishers = requestedPublishers === undefined
    ? maximumPublishers
    : boundedInteger(requestedPublishers, -1, 1, maximumPublishers);
  const maxViewers = requestedViewers === undefined
    ? maximumViewers
    : boundedInteger(requestedViewers, -1, 1, maximumViewers);
  if (maxPublishers < 1 || maxViewers < 1) {
    throw streamError(
      400,
      'Requested SFU capacity exceeds the configured tier',
      'INVALID_LIVE_STREAM_CAPACITY'
    );
  }
  return {
    capacityTier: 'interactive_launch',
    maxPublishers,
    maxViewers,
    ...verifiedSfuCapacity(maxViewers),
  };
};

const serializeStream = stream => {
  if (!stream) return null;
  const value = stream.toObject ? stream.toObject() : { ...stream };
  const verifiedLimit = Number(value.verifiedViewerLimit || 0);
  delete value._id;
  delete value.__v;
  delete value.providerRoomName;
  delete value.createdBy;
  delete value.capacityEvidenceId;
  delete value.providerEgressId;
  delete value.hlsPlaylistObjectKey;
  delete value.hlsLivePlaylistObjectKey;
  delete value.hlsSegmentPrefix;
  delete value.operationClaimToken;
  delete value.operationLeaseUntil;
  delete value.operationNextAttemptAt;
  delete value.operationAttempts;
  delete value.lastErrorCode;
  delete value.retentionReviewAt;
  value.capacity = {
    tier: value.capacityTier,
    admissionLimit: value.maxViewers,
    publisherAdmissionLimit: value.maxPublishers,
    verifiedViewerLimit: verifiedLimit > 0 ? verifiedLimit : null,
    capacityVerified: verifiedLimit > 0,
    displayedViewerLimit: verifiedLimit > 0 ? verifiedLimit : null,
  };
  delete value.capacityTier;
  delete value.maxPublishers;
  delete value.maxViewers;
  delete value.verifiedViewerLimit;
  return value;
};
const serializeParticipant = participant => {
  if (!participant) return null;
  const value = participant.toObject
    ? participant.toObject()
    : { ...participant };
  delete value._id;
  delete value.__v;
  delete value.liveStream;
  delete value.user;
  delete value.deviceIdHash;
  delete value.providerIdentity;
  delete value.lastProviderEventId;
  return value;
};
const createLiveStreamOutboxEvent = async ({
  stream,
  eventType,
  session,
  now = new Date(),
}) => ChatOutboxEvent.findOneAndUpdate(
  { eventId: `${eventType}:${stream.streamId}:${stream.version}` },
  {
    $setOnInsert: {
      eventId: `${eventType}:${stream.streamId}:${stream.version}`,
      aggregateType: 'call',
      aggregateId: stream._id,
      conversation: stream.conversation,
      audienceType: 'active_conversation_members',
      eventType,
      payload: {
        streamId: stream.streamId,
        title: stream.title,
        status: stream.status,
        deliveryMode: stream.deliveryMode,
        scheduledAt: stream.scheduledAt,
        startedAt: stream.startedAt,
        endedAt: stream.endedAt,
        version: stream.version,
      },
      status: 'pending',
      attempts: 0,
      nextAttemptAt: now,
    },
  },
  { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, session }
);
const loadStreamContext = async ({
  channelKey,
  streamId,
  userId,
  session,
  requireMembership = true,
  hidden = false,
}) => {
  const channelContext = await getChannelContext({
    channelKey,
    userId,
    session,
    requireMembership,
  });
  let query = ChannelLiveStream.findOne({
    streamId: normalizeStreamId(streamId),
    channel: channelContext.channel._id,
    conversation: channelContext.conversation._id,
  }).session(session);
  if (hidden) {
    query = query.select(
      '+providerRoomName +createdBy +capacityEvidenceId +providerEgressId '
      + '+hlsPlaylistObjectKey +hlsLivePlaylistObjectKey +hlsSegmentPrefix '
      + '+operationClaimToken'
    );
  }
  const stream = await query;
  if (!stream) {
    throw streamError(
      404,
      'Channel live stream not found',
      'CHANNEL_LIVE_STREAM_NOT_FOUND'
    );
  }
  return { ...channelContext, stream };
};
const participantPermissions = ({ role, callType }) => {
  const publisher = role !== 'viewer';
  return {
    canPublishAudio: publisher,
    canPublishVideo: publisher && callType === 'video',
    canPublishScreen: ['host', 'administrator'].includes(role),
  };
};
const providerPublishSources = participant => [
  ...(participant.canPublishAudio ? [TrackSource.MICROPHONE] : []),
  ...(participant.canPublishVideo ? [TrackSource.CAMERA] : []),
  ...(participant.canPublishScreen
    ? [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO]
    : []),
];
const countFieldForRole = role => (
  role === 'viewer' ? 'reservedViewerCount' : 'reservedPublisherCount'
);
const activeCountFieldForRole = role => (
  role === 'viewer' ? 'activeViewerCount' : 'activePublisherCount'
);
const capacityFieldForRole = role => (
  role === 'viewer' ? 'maxViewers' : 'maxPublishers'
);

const reserveParticipant = async ({
  stream,
  userId,
  deviceIdHash,
  role,
  session,
  now,
}) => {
  const existing = await ChannelLiveStreamParticipant.findOne({
    liveStream: stream._id,
    user: userId,
    deviceIdHash,
  }).select('+deviceIdHash +providerIdentity').session(session);
  if (existing && ['joining', 'active'].includes(existing.state)) {
    if (existing.role !== role && role !== 'host') {
      throw streamError(
        409,
        'This device already holds a different stream role',
        'CHANNEL_LIVE_STREAM_ROLE_CONFLICT'
      );
    }
    return { stream, participant: existing, idempotentReplay: true };
  }
  const activeDeviceCount = await ChannelLiveStreamParticipant.countDocuments({
    liveStream: stream._id,
    user: userId,
    state: { $in: ['joining', 'active'] },
  }).session(session);
  if (activeDeviceCount >= maxParticipantDevicesPerUser()) {
    throw streamError(
      409,
      'Live-stream device limit reached',
      'CHANNEL_LIVE_STREAM_DEVICE_LIMIT'
    );
  }
  const counterField = countFieldForRole(role);
  const maximumField = capacityFieldForRole(role);
  const updatedStream = await ChannelLiveStream.findOneAndUpdate(
    {
      _id: stream._id,
      status: { $in: ['starting', 'active'] },
      activeSlot: 'active',
      $expr: { $lt: [`$${counterField}`, `$${maximumField}`] },
    },
    { $inc: { [counterField]: 1 } },
    { returnDocument: 'after', session }
  ).select(
    '+providerRoomName +createdBy +capacityEvidenceId +providerEgressId '
    + '+hlsPlaylistObjectKey +hlsLivePlaylistObjectKey +hlsSegmentPrefix'
  );
  if (!updatedStream) {
    throw streamError(
      409,
      role === 'viewer'
        ? 'Live-stream viewer capacity reached'
        : 'Live-stream publisher capacity reached',
      'CHANNEL_LIVE_STREAM_CAPACITY_REACHED'
    );
  }
  const permissions = participantPermissions({ role, callType: stream.callType });
  let participant;
  if (existing) {
    existing.role = role;
    existing.state = 'joining';
    existing.reservedAt = now;
    existing.joinedAt = null;
    existing.leftAt = null;
    Object.assign(existing, permissions);
    existing.version += 1;
    participant = await existing.save({ session });
  } else {
    [participant] = await ChannelLiveStreamParticipant.create([{
      participantId: crypto.randomUUID(),
      liveStream: stream._id,
      streamId: stream.streamId,
      user: userId,
      deviceIdHash,
      providerIdentity: `lks_${crypto.randomUUID().replace(/-/g, '')}`,
      role,
      state: 'joining',
      ...permissions,
      reservedAt: now,
      version: 0,
    }], { session });
    participant = await ChannelLiveStreamParticipant.findById(participant._id)
      .select('+deviceIdHash +providerIdentity')
      .session(session);
  }
  return {
    stream: updatedStream,
    participant,
    idempotentReplay: false,
  };
};

const createChannelLiveStream = async ({
  channelKey,
  actorUserId,
  deviceIdHash,
  title,
  callType = 'video',
  deliveryMode = 'interactive_sfu',
  scheduledAt = null,
  maxPublishers,
  maxViewers,
  now = new Date(),
}) => {
  requireFeature();
  const safeTitle = normalizeTitle(title);
  const safeCallType = normalizeCallType(callType);
  const safeMode = normalizeDeliveryMode(deliveryMode);
  const safeSchedule = normalizeScheduledAt({ value: scheduledAt, now });
  const safeDeviceHash = safeSchedule ? null : normalizeDeviceIdHash(deviceIdHash);
  const capacity = capacityForDeliveryMode({
    deliveryMode: safeMode,
    requestedPublishers: maxPublishers,
    requestedViewers: maxViewers,
  });
  try {
    return await runChannelTransaction(async session => {
      const context = await getChannelContext({
        channelKey,
        userId: actorUserId,
        session,
      });
      assertChannelPermission({ context, permission: 'manageLiveStreams' });
      const scheduledCount = safeSchedule
        ? await ChannelLiveStream.countDocuments({
          channel: context.channel._id,
          status: 'scheduled',
        }).session(session)
        : 0;
      if (scheduledCount >= boundedInteger(
        process.env.CHAT_LIVE_STREAM_MAX_SCHEDULED_PER_CHANNEL,
        50,
        1,
        500
      )) {
        throw streamError(
          409,
          'Scheduled live-stream limit reached',
          'CHANNEL_LIVE_STREAM_SCHEDULE_LIMIT'
        );
      }
      const streamId = crypto.randomUUID();
      const hlsPaths = safeMode === 'broadcast_hls'
        ? liveStreamHlsObjectPaths({ streamId })
        : {
          playlistObjectKey: '',
          livePlaylistObjectKey: '',
          segmentPrefix: '',
        };
      const [stream] = await ChannelLiveStream.create([{
        streamId,
        channel: context.channel._id,
        conversation: context.conversation._id,
        providerRoomName: `lk_stream_${streamId.replace(/-/g, '')}`,
        title: safeTitle,
        callType: safeCallType,
        deliveryMode: safeMode,
        status: safeSchedule ? 'scheduled' : 'starting',
        activeSlot: safeSchedule ? null : 'active',
        createdBy: context.userId,
        ...capacity,
        scheduledAt: safeSchedule,
        hlsStatus: safeMode === 'broadcast_hls' ? 'disabled' : 'disabled',
        hlsPlaylistObjectKey: hlsPaths.playlistObjectKey,
        hlsLivePlaylistObjectKey: hlsPaths.livePlaylistObjectKey,
        hlsSegmentPrefix: hlsPaths.segmentPrefix,
        retentionReviewAt: plusDays(now, retentionReviewDays()),
      }], { session });
      let participant = null;
      let resultStream = stream;
      if (!safeSchedule) {
        const reserved = await reserveParticipant({
          stream,
          userId: context.userId,
          deviceIdHash: safeDeviceHash,
          role: 'host',
          session,
          now,
        });
        participant = reserved.participant;
        resultStream = reserved.stream;
      }
      resultStream.version += 1;
      await resultStream.save({ session });
      await createLiveStreamOutboxEvent({
        stream: resultStream,
        eventType: safeSchedule
          ? 'channel.live_stream.scheduled'
          : 'channel.live_stream.starting',
        session,
        now,
      });
      return {
        stream: serializeStream(resultStream),
        participant: serializeParticipant(participant),
      };
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw streamError(
        409,
        'This channel already has an active live stream',
        'CHANNEL_LIVE_STREAM_ACTIVE_CONFLICT'
      );
    }
    throw error;
  }
};

const startScheduledChannelLiveStream = async ({
  channelKey,
  streamId,
  actorUserId,
  deviceIdHash,
  expectedVersion,
  now = new Date(),
}) => {
  requireFeature();
  const safeDeviceHash = normalizeDeviceIdHash(deviceIdHash);
  const version = normalizeExpectedVersion(expectedVersion);
  try {
    return await runChannelTransaction(async session => {
      const context = await loadStreamContext({
        channelKey,
        streamId,
        userId: actorUserId,
        session,
        hidden: true,
      });
      assertChannelPermission({ context, permission: 'manageLiveStreams' });
      if (context.stream.status !== 'scheduled') {
        throw streamError(
          409,
          'Only a scheduled live stream can be started',
          'CHANNEL_LIVE_STREAM_NOT_SCHEDULED'
        );
      }
      const stream = await ChannelLiveStream.findOneAndUpdate(
        {
          _id: context.stream._id,
          status: 'scheduled',
          activeSlot: null,
          version,
        },
        {
          $set: {
            status: 'starting',
            activeSlot: 'active',
            startedAt: null,
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session }
      ).select(
        '+providerRoomName +createdBy +capacityEvidenceId +providerEgressId '
        + '+hlsPlaylistObjectKey +hlsLivePlaylistObjectKey +hlsSegmentPrefix'
      );
      if (!stream) {
        throw streamError(
          409,
          'Live stream changed on another device',
          'CHANNEL_LIVE_STREAM_VERSION_CONFLICT'
        );
      }
      const reserved = await reserveParticipant({
        stream,
        userId: context.userId,
        deviceIdHash: safeDeviceHash,
        role: 'host',
        session,
        now,
      });
      await createLiveStreamOutboxEvent({
        stream: reserved.stream,
        eventType: 'channel.live_stream.starting',
        session,
        now,
      });
      return {
        stream: serializeStream(reserved.stream),
        participant: serializeParticipant(reserved.participant),
      };
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw streamError(
        409,
        'This channel already has an active live stream',
        'CHANNEL_LIVE_STREAM_ACTIVE_CONFLICT'
      );
    }
    throw error;
  }
};

const joinChannelLiveStream = async ({
  channelKey,
  streamId,
  userId,
  deviceIdHash,
  asPublisher = false,
  now = new Date(),
}) => {
  requireFeature();
  const safeDeviceHash = normalizeDeviceIdHash(deviceIdHash);
  return runChannelTransaction(async session => {
    const context = await loadStreamContext({
      channelKey,
      streamId,
      userId,
      session,
      hidden: true,
    });
    if (!['starting', 'active'].includes(context.stream.status)) {
      throw streamError(
        409,
        'Live stream is not accepting participants',
        'CHANNEL_LIVE_STREAM_NOT_JOINABLE'
      );
    }
    let role = 'viewer';
    if (asPublisher) {
      assertChannelPermission({ context, permission: 'manageLiveStreams' });
      role = sameId(context.stream.createdBy, context.userId)
        ? 'host'
        : 'administrator';
    } else if (context.stream.deliveryMode === 'broadcast_hls') {
      return {
        stream: serializeStream(context.stream),
        delivery: {
          mode: 'broadcast_hls',
          manifestReady:
            context.stream.status === 'active'
            && context.stream.hlsStatus === 'live',
        },
        participant: null,
        idempotentReplay: true,
      };
    } else if (context.stream.status !== 'active') {
      throw streamError(
        409,
        'Viewers can join after the publisher is live',
        'CHANNEL_LIVE_STREAM_NOT_LIVE'
      );
    }
    const reserved = await reserveParticipant({
      stream: context.stream,
      userId: context.userId,
      deviceIdHash: safeDeviceHash,
      role,
      session,
      now,
    });
    return {
      stream: serializeStream(reserved.stream),
      participant: serializeParticipant(reserved.participant),
      idempotentReplay: reserved.idempotentReplay,
    };
  });
};

const issueChannelLiveStreamAccessGrant = async ({
  channelKey,
  streamId,
  userId,
  deviceIdHash,
  now = new Date(),
}) => {
  requireFeature();
  const safeDeviceHash = normalizeDeviceIdHash(deviceIdHash);
  const config = providerConfiguration();
  return runChannelTransaction(async session => {
    const context = await loadStreamContext({
      channelKey,
      streamId,
      userId,
      session,
      hidden: true,
    });
    if (
      !['starting', 'active'].includes(context.stream.status)
      || context.stream.activeSlot !== 'active'
    ) {
      throw streamError(
        409,
        'Live stream is not accepting provider grants',
        'CHANNEL_LIVE_STREAM_NOT_JOINABLE'
      );
    }
    const participant = await ChannelLiveStreamParticipant.findOne({
      liveStream: context.stream._id,
      user: context.userId,
      deviceIdHash: safeDeviceHash,
      state: { $in: ['joining', 'active'] },
    }).select('+deviceIdHash +providerIdentity').session(session);
    if (!participant) {
      throw streamError(
        404,
        'Join the live stream before requesting access',
        'CHANNEL_LIVE_STREAM_PARTICIPANT_NOT_FOUND'
      );
    }
    if (participant.role !== 'viewer') {
      assertChannelPermission({ context, permission: 'manageLiveStreams' });
    } else if (
      context.stream.deliveryMode !== 'interactive_sfu'
      || context.stream.status !== 'active'
    ) {
      throw streamError(
        409,
        'This viewer must use the broadcast manifest',
        'CHANNEL_LIVE_STREAM_PROVIDER_GRANT_NOT_ALLOWED'
      );
    }
    await ChannelLiveStreamAccessGrant.updateMany(
      {
        liveStream: context.stream._id,
        participant: participant._id,
        revokedAt: null,
        expiresAt: { $gt: now },
      },
      {
        $set: {
          revokedAt: now,
          revokeReason: 'grant_rotated',
        },
      },
      { session }
    );
    const ttlSeconds = grantTtlSeconds();
    const expiresAt = plusSeconds(now, ttlSeconds);
    const tokenBuilder = new AccessToken(config.apiKey, config.apiSecret, {
      identity: participant.providerIdentity,
      metadata: JSON.stringify({
        streamId: context.stream.streamId,
        role: participant.role,
      }),
      ttl: ttlSeconds,
    });
    tokenBuilder.addGrant({
      room: context.stream.providerRoomName,
      roomJoin: true,
      canPublish: participant.role !== 'viewer',
      canPublishSources: providerPublishSources(participant),
      canSubscribe: true,
      canPublishData: false,
      canUpdateOwnMetadata: false,
    });
    const token = await tokenBuilder.toJwt();
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const [grant] = await ChannelLiveStreamAccessGrant.create([{
      grantId: crypto.randomUUID(),
      liveStream: context.stream._id,
      participant: participant._id,
      user: context.userId,
      tokenHash,
      role: participant.role,
      canPublishAudio: participant.canPublishAudio,
      canPublishVideo: participant.canPublishVideo,
      canPublishScreen: participant.canPublishScreen,
      issuedAt: now,
      expiresAt,
    }], { session });
    return {
      token,
      wsUrl: config.wsUrl,
      expiresAt,
      grant: {
        grantId: grant.grantId,
        role: grant.role,
        canPublishAudio: grant.canPublishAudio,
        canPublishVideo: grant.canPublishVideo,
        canPublishScreen: grant.canPublishScreen,
      },
      stream: serializeStream(context.stream),
      participant: serializeParticipant(participant),
    };
  });
};

const getChannelLiveStreamManifest = async ({
  channelKey,
  streamId,
  userId,
  now = new Date(),
}) => {
  requireFeature();
  if (!isChatPhase6FeatureEnabled('liveStreamHls')) {
    throw streamError(
      404,
      'HLS broadcast delivery is not enabled',
      'FEATURE_DISABLED'
    );
  }
  const context = await loadStreamContext({
    channelKey,
    streamId,
    userId,
    session: null,
    hidden: true,
  });
  if (
    context.stream.deliveryMode !== 'broadcast_hls'
    || context.stream.status !== 'active'
    || context.stream.hlsStatus !== 'live'
  ) {
    throw streamError(
      409,
      'The HLS broadcast is not live',
      'CHANNEL_LIVE_STREAM_MANIFEST_NOT_READY'
    );
  }
  const manifest = createLiveStreamManifestUrl({
    streamId: context.stream.streamId,
    userId: context.userId,
    playlistObjectKey: context.stream.hlsLivePlaylistObjectKey,
    now,
  });
  return {
    ...manifest,
    stream: serializeStream(context.stream),
    cacheControl: 'no-store',
  };
};

const getActiveChannelLiveStream = async ({ channelKey, userId }) => {
  requireFeature();
  const context = await getChannelContext({ channelKey, userId });
  const stream = await ChannelLiveStream.findOne({
    channel: context.channel._id,
    activeSlot: 'active',
    status: { $in: ['starting', 'active', 'ending'] },
  }).sort({ createdAt: -1, _id: -1 });
  return serializeStream(stream);
};

const listScheduledChannelLiveStreams = async ({
  channelKey,
  userId,
  after = null,
  limit = 50,
}) => {
  requireFeature();
  const context = await getChannelContext({ channelKey, userId });
  const pageLimit = boundedInteger(limit, 50, 1, 100);
  const filter = {
    channel: context.channel._id,
    status: 'scheduled',
    ...(after && mongoose.isValidObjectId(after)
      ? { _id: { $gt: new mongoose.Types.ObjectId(String(after)) } }
      : {}),
  };
  if (after && !mongoose.isValidObjectId(after)) {
    throw streamError(400, 'Invalid live-stream cursor', 'INVALID_CURSOR');
  }
  const rows = await ChannelLiveStream.find(filter)
    .sort({ _id: 1 })
    .limit(pageLimit + 1);
  const hasMore = rows.length > pageLimit;
  const items = rows.slice(0, pageLimit);
  return {
    streams: items.map(serializeStream),
    pagination: {
      hasMore,
      nextCursor: hasMore ? String(items[items.length - 1]._id) : null,
    },
  };
};

const listChannelLiveStreamParticipants = async ({
  channelKey,
  streamId,
  userId,
  after = null,
  limit = 50,
}) => {
  requireFeature();
  const context = await loadStreamContext({
    channelKey,
    streamId,
    userId,
    session: null,
  });
  const pageLimit = boundedInteger(limit, 50, 1, 200);
  if (after && !mongoose.isValidObjectId(after)) {
    throw streamError(400, 'Invalid participant cursor', 'INVALID_CURSOR');
  }
  const rows = await ChannelLiveStreamParticipant.find({
    liveStream: context.stream._id,
    state: { $in: ['joining', 'active'] },
    ...(context.stream.deliveryMode === 'broadcast_hls'
      ? { role: { $ne: 'viewer' } }
      : {}),
    ...(after
      ? { _id: { $gt: new mongoose.Types.ObjectId(String(after)) } }
      : {}),
  })
    .sort({ _id: 1 })
    .limit(pageLimit + 1);
  const hasMore = rows.length > pageLimit;
  const items = rows.slice(0, pageLimit);
  return {
    participants: items.map(serializeParticipant),
    pagination: {
      hasMore,
      nextCursor: hasMore ? String(items[items.length - 1]._id) : null,
    },
  };
};

const endChannelLiveStream = async ({
  channelKey,
  streamId,
  actorUserId,
  expectedVersion,
  now = new Date(),
}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedVersion);
  return runChannelTransaction(async session => {
    const context = await loadStreamContext({
      channelKey,
      streamId,
      userId: actorUserId,
      session,
      hidden: true,
    });
    assertChannelPermission({ context, permission: 'manageLiveStreams' });
    const stream = context.stream;
    if (['ended', 'cancelled', 'failed'].includes(stream.status)) {
      return { stream: serializeStream(stream), idempotentReplay: true };
    }
    if (stream.version !== version) {
      throw streamError(
        409,
        'Live stream changed on another device',
        'CHANNEL_LIVE_STREAM_VERSION_CONFLICT'
      );
    }
    if (stream.status === 'scheduled') {
      stream.status = 'cancelled';
      stream.activeSlot = null;
      stream.endedAt = now;
      stream.endReason = 'administrator_cancelled';
      stream.version += 1;
      await stream.save({ session });
      await createLiveStreamOutboxEvent({
        stream,
        eventType: 'channel.live_stream.cancelled',
        session,
        now,
      });
      return { stream: serializeStream(stream), idempotentReplay: false };
    }
    const participantRows = await ChannelLiveStreamParticipant.find({
      liveStream: stream._id,
      state: { $in: ['joining', 'active'] },
    }).select('_id state role').session(session).lean();
    await ChannelLiveStreamParticipant.updateMany(
      {
        liveStream: stream._id,
        state: { $in: ['joining', 'active'] },
      },
      {
        $set: { state: 'left', leftAt: now },
        $inc: { version: 1 },
      },
      { session }
    );
    await ChannelLiveStreamAccessGrant.updateMany(
      {
        liveStream: stream._id,
        revokedAt: null,
      },
      {
        $set: {
          revokedAt: now,
          revokeReason: 'stream_ended',
        },
      },
      { session }
    );
    stream.reservedPublisherCount = 0;
    stream.reservedViewerCount = 0;
    stream.activePublisherCount = 0;
    stream.activeViewerCount = 0;
    stream.endReason = 'administrator_ended';
    stream.endedAt = now;
    stream.durationSeconds = stream.startedAt
      ? Math.max(0, Math.floor((now.getTime() - stream.startedAt.getTime()) / 1000))
      : 0;
    if (
      stream.deliveryMode === 'broadcast_hls'
      && ['start_processing', 'live'].includes(stream.hlsStatus)
    ) {
      stream.status = 'ending';
      if (stream.hlsStatus === 'live') {
        stream.hlsStatus = 'stop_pending';
        stream.operationAttempts = 0;
        stream.operationNextAttemptAt = now;
        stream.operationLeaseUntil = null;
        stream.operationClaimToken = '';
      }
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
      await enqueueChannelLiveStreamProviderCommand({
        type: 'end_room',
        liveStream: stream._id,
        providerRoomName: stream.providerRoomName,
        version: stream.version + 1,
        session,
        now,
      });
    }
    stream.version += 1;
    await stream.save({ session });
    await createLiveStreamOutboxEvent({
      stream,
      eventType: stream.status === 'ending'
        ? 'channel.live_stream.ending'
        : 'channel.live_stream.ended',
      session,
      now,
    });
    return {
      stream: serializeStream(stream),
      releasedParticipants: participantRows.length,
      idempotentReplay: false,
    };
  });
};

const expireChannelLiveStreamJoinReservations = async ({
  now = new Date(),
  limit = 100,
} = {}) => {
  if (!isChatPhase6FeatureEnabled('liveStream')) return { expired: 0 };
  const cutoff = new Date(now.getTime() - boundedInteger(
    process.env.CHAT_LIVE_STREAM_JOIN_RESERVATION_SECONDS,
    300,
    60,
    3600
  ) * 1000);
  const candidates = await ChannelLiveStreamParticipant.find({
    state: 'joining',
    reservedAt: { $lte: cutoff },
  })
    .select('+providerIdentity')
    .sort({ reservedAt: 1, _id: 1 })
    .limit(boundedInteger(limit, 100, 1, 500))
    .lean();
  let expired = 0;
  for (const candidate of candidates) {
    await runChannelTransaction(async session => {
      const participant = await ChannelLiveStreamParticipant.findOne({
        _id: candidate._id,
        state: 'joining',
        reservedAt: { $lte: cutoff },
      }).select('+providerIdentity').session(session);
      if (!participant) return;
      const stream = await ChannelLiveStream.findById(participant.liveStream)
        .select('+providerRoomName')
        .session(session);
      participant.state = 'expired';
      participant.leftAt = now;
      participant.version += 1;
      await participant.save({ session });
      await ChannelLiveStreamAccessGrant.updateMany(
        {
          participant: participant._id,
          revokedAt: null,
        },
        {
          $set: {
            revokedAt: now,
            revokeReason: 'join_reservation_expired',
          },
        },
        { session }
      );
      if (stream) {
        const field = countFieldForRole(participant.role);
        await ChannelLiveStream.updateOne(
          { _id: stream._id, [field]: { $gt: 0 } },
          { $inc: { [field]: -1 } },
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
          now,
        });
      }
      expired += 1;
    });
  }
  return { expired };
};

const removeUserChannelLiveStreamData = async ({
  userId,
  now = new Date(),
}) => {
  if (!mongoose.isValidObjectId(userId)) {
    throw streamError(400, 'Invalid user identifier', 'INVALID_IDENTIFIER');
  }
  const user = new mongoose.Types.ObjectId(String(userId));
  return runChannelTransaction(async session => {
    const participants = await ChannelLiveStreamParticipant.find({
      user,
    }).select('+providerIdentity').session(session);
    const participantIds = participants.map(item => item._id);
    const streamIds = [...new Set(participants.map(item => String(item.liveStream)))];
    const streams = await ChannelLiveStream.find({
      _id: { $in: streamIds },
    }).select('+providerRoomName +createdBy').session(session);
    const streamById = new Map(streams.map(item => [String(item._id), item]));
    for (const participant of participants) {
      const stream = streamById.get(String(participant.liveStream));
      if (!stream || !['joining', 'active'].includes(participant.state)) continue;
      const reservedField = countFieldForRole(participant.role);
      const activeField = activeCountFieldForRole(participant.role);
      await ChannelLiveStream.updateOne(
        { _id: stream._id },
        [{
          $set: {
            [reservedField]: {
              $max: [0, { $subtract: [`$${reservedField}`, 1] }],
            },
            ...(participant.state === 'active' ? {
              [activeField]: {
                $max: [0, { $subtract: [`$${activeField}`, 1] }],
              },
            } : {}),
          },
        }],
        { updatePipeline: true, session }
      );
      await enqueueChannelLiveStreamProviderCommand({
        type: 'remove_participant',
        liveStream: stream._id,
        participant: participant._id,
        providerRoomName: stream.providerRoomName,
        providerIdentity: participant.providerIdentity,
        version: participant.version + 1,
        session,
        now,
      });
    }
    await ChannelLiveStreamAccessGrant.deleteMany(
      { $or: [{ user }, { participant: { $in: participantIds } }] },
      { session }
    );
    await ChannelLiveStreamProviderEvent.updateMany(
      { participant: { $in: participantIds } },
      { $set: { participant: null } },
      { session }
    );
    await ChannelLiveStreamProviderCommand.updateMany(
      { participant: { $in: participantIds } },
      { $set: { participant: null } },
      { session }
    );
    const removed = await ChannelLiveStreamParticipant.deleteMany(
      { _id: { $in: participantIds } },
      { session }
    );
    await ChannelLiveStream.updateMany(
      { createdBy: user },
      { $set: { createdBy: null } },
      { session }
    );
    return {
      participants: removed.deletedCount || 0,
      grants: participantIds.length,
    };
  });
};

module.exports = {
  activeCountFieldForRole,
  countFieldForRole,
  createChannelLiveStream,
  createLiveStreamOutboxEvent,
  endChannelLiveStream,
  expireChannelLiveStreamJoinReservations,
  getActiveChannelLiveStream,
  getChannelLiveStreamManifest,
  issueChannelLiveStreamAccessGrant,
  joinChannelLiveStream,
  listChannelLiveStreamParticipants,
  listScheduledChannelLiveStreams,
  loadStreamContext,
  removeUserChannelLiveStreamData,
  serializeParticipant,
  serializeStream,
  startScheduledChannelLiveStream,
};
