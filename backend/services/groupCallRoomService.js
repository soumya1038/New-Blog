const crypto = require('crypto');
const mongoose = require('mongoose');
const { AccessToken, TrackSource } = require('livekit-server-sdk');
const GroupCallAccessGrant = require('../models/GroupCallAccessGrant');
const GroupCallModerationAction = require('../models/GroupCallModerationAction');
const GroupCallParticipant = require('../models/GroupCallParticipant');
const GroupCallProviderCommand = require('../models/GroupCallProviderCommand');
const GroupCallProviderEvent = require('../models/GroupCallProviderEvent');
const GroupCallRoom = require('../models/GroupCallRoom');
const { isChatPhase6FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  getNormalizedGroupActor,
  runGroupMembershipTransaction,
} = require('./groupMembershipFoundationService');
const { requireGroupPermission } = require('./groupModerationService');
const {
  enqueueGroupCallProviderCommand,
} = require('./groupCallProviderCommandService');
const {
  removeUserGroupCallInvitationData,
  transitionVoiceChatInvitations,
} = require('./groupCallInvitationService');
const {
  recordingBlocksNewParticipant,
  removeUserGroupCallRecordingData,
  stopOrCancelRoomRecording,
} = require('./groupCallRecordingService');

const featureEnabled = () => isChatPhase6FeatureEnabled('groupCallFoundation');
const roomError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const requireFeature = () => {
  if (!featureEnabled()) {
    throw roomError(404, 'Normalized group calls are not enabled', 'FEATURE_DISABLED');
  }
};
const toObjectId = (value, label) => {
  if (!mongoose.isValidObjectId(value)) {
    throw roomError(400, `Invalid ${label}`, 'INVALID_IDENTIFIER');
  }
  return new mongoose.Types.ObjectId(String(value));
};
const sameId = (left, right) => String(left || '') === String(right || '');
const boundedInteger = (value, fallback, min, max) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
};
const maximumParticipants = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_MAX_PARTICIPANTS,
  100,
  2,
  10000
);
const grantTtlSeconds = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_GRANT_TTL_SECONDS,
  600,
  60,
  3600
);
const retentionReviewDays = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_RETENTION_REVIEW_DAYS,
  365,
  1,
  3650
);
const plusDays = (date, days) => new Date(date.getTime() + (days * 86400000));
const plusSeconds = (date, seconds) => new Date(date.getTime() + seconds * 1000);

const normalizeDeviceHash = value => {
  const normalized = String(value || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalized)) {
    throw roomError(400, 'A registered device identity is required', 'GROUP_CALL_DEVICE_REQUIRED');
  }
  return normalized;
};
const normalizeCallType = value => {
  const normalized = String(value || 'video').trim().toLowerCase();
  if (!['audio', 'video'].includes(normalized)) {
    throw roomError(400, 'Invalid group call type', 'INVALID_GROUP_CALL_TYPE');
  }
  return normalized;
};
const normalizeMode = value => {
  const normalized = String(value || 'group_call').trim().toLowerCase();
  if (normalized === 'voice_chat') {
    if (!isChatPhase6FeatureEnabled('voiceChat')) {
      throw roomError(404, 'Voice chats are not enabled', 'FEATURE_DISABLED');
    }
    return normalized;
  }
  if (normalized !== 'group_call') {
    throw roomError(
      409,
      'Live stream mode requires its later Phase 6 slice',
      'GROUP_CALL_MODE_NOT_READY'
    );
  }
  return normalized;
};
const normalizeTitle = value => {
  const normalized = String(value || '').trim();
  if (normalized.length > 120) {
    throw roomError(400, 'Group call title is too long', 'INVALID_GROUP_CALL_TITLE');
  }
  return normalized;
};
const normalizeExpectedVersion = value => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw roomError(400, 'expectedVersion is required', 'EXPECTED_VERSION_REQUIRED');
  }
  return parsed;
};
const normalizeParticipantId = value => {
  const normalized = String(value || '').trim().toLowerCase();
  if (!/^[a-f0-9-]{36}$/.test(normalized)) {
    throw roomError(400, 'Invalid group-call participant', 'INVALID_GROUP_CALL_PARTICIPANT');
  }
  return normalized;
};
const requireVoiceChatFeature = () => {
  requireFeature();
  if (!isChatPhase6FeatureEnabled('voiceChat')) {
    throw roomError(404, 'Voice chats are not enabled', 'FEATURE_DISABLED');
  }
};
const normalizeRosterLimit = value => boundedInteger(value, 50, 1, 100);
const normalizeRosterCursor = value => {
  if (!value) return null;
  if (!mongoose.isValidObjectId(value)) {
    throw roomError(400, 'Invalid roster cursor', 'INVALID_CURSOR');
  }
  return new mongoose.Types.ObjectId(String(value));
};
const normalizeScheduledAt = (value, now) => {
  const scheduledAt = new Date(value);
  const minimum = now.getTime() + 5 * 60 * 1000;
  const maximum = now.getTime() + 365 * 24 * 60 * 60 * 1000;
  if (
    Number.isNaN(scheduledAt.getTime())
    || scheduledAt.getTime() < minimum
    || scheduledAt.getTime() > maximum
  ) {
    throw roomError(
      400,
      'Voice chat must be scheduled from 5 minutes to 365 days ahead',
      'INVALID_VOICE_CHAT_SCHEDULE'
    );
  }
  return scheduledAt;
};
const serializeRoom = room => {
  const value = room?.toObject ? room.toObject() : { ...(room || {}) };
  delete value.providerRoomName;
  delete value.__v;
  return value;
};
const serializeParticipant = participant => {
  const value = participant?.toObject
    ? participant.toObject()
    : { ...(participant || {}) };
  delete value.deviceIdHash;
  delete value.providerIdentity;
  delete value.__v;
  return value;
};
const getLiveKitConfiguration = () => {
  const apiKey = String(process.env.LIVEKIT_API_KEY || '');
  const apiSecret = String(process.env.LIVEKIT_API_SECRET || '');
  const wsUrl = String(process.env.LIVEKIT_WS_URL || '');
  if (!apiKey || !apiSecret || !/^wss?:\/\//i.test(wsUrl)) {
    throw roomError(503, 'LiveKit is not configured', 'LIVEKIT_NOT_CONFIGURED');
  }
  return { apiKey, apiSecret, wsUrl };
};
const permissionsForRole = ({ role, callType }) => {
  const canSpeak = ['host', 'administrator', 'speaker'].includes(role);
  return {
    canPublishAudio: canSpeak,
    canPublishVideo: canSpeak && callType === 'video',
    canPublishScreen: canSpeak,
  };
};
const getCallGroupActor = async options => {
  try {
    return await getNormalizedGroupActor(options);
  } catch (error) {
    if (error?.statusCode === 403 && !error?.code) {
      throw roomError(403, 'Active group membership is required', 'GROUP_CALL_MEMBERSHIP_REQUIRED');
    }
    throw error;
  }
};
const requireCallGroupPermission = async options => {
  try {
    return await requireGroupPermission(options);
  } catch (error) {
    if (error?.statusCode === 403 && !error?.code) {
      throw roomError(403, 'Active group membership is required', 'GROUP_CALL_MEMBERSHIP_REQUIRED');
    }
    throw error;
  }
};
const providerPublishSources = participant => [
  ...(participant.canPublishAudio ? [TrackSource.MICROPHONE] : []),
  ...(participant.canPublishVideo ? [TrackSource.CAMERA] : []),
  ...(participant.canPublishScreen
    ? [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO]
    : []),
];

const createGroupCallRoom = async ({
  groupId,
  actorId,
  deviceIdHash,
  callType = 'video',
  mode = 'group_call',
  title = '',
  now = new Date(),
}) => {
  requireFeature();
  const group = toObjectId(groupId, 'group');
  const actor = toObjectId(actorId, 'actor');
  const safeDeviceHash = normalizeDeviceHash(deviceIdHash);
  const safeCallType = normalizeCallType(callType);
  const safeMode = normalizeMode(mode);
  if (safeMode === 'voice_chat' && safeCallType !== 'audio') {
    throw roomError(400, 'Voice chats are audio rooms', 'VOICE_CHAT_AUDIO_ONLY');
  }
  const safeTitle = normalizeTitle(title);

  return runGroupMembershipTransaction(async session => {
    const authority = await requireCallGroupPermission({
      groupId: group,
      userId: actor,
      permission: 'manageCalls',
      session,
    });
    const existing = await GroupCallRoom.findOne({
      group,
      activeSlot: 'active',
    }).session(session);
    if (existing) {
      throw roomError(409, 'Group already has an active call', 'ACTIVE_GROUP_CALL_EXISTS');
    }
    const callId = crypto.randomUUID();
    const providerRoomName = `lk_group_${callId.replace(/-/g, '')}`;
    const [room] = await GroupCallRoom.create([{
      callId,
      group,
      conversation: authority.conversation._id,
      provider: 'livekit',
      providerRoomName,
      mode: safeMode,
      callType: safeCallType,
      title: safeTitle,
      status: 'active',
      activeSlot: 'active',
      createdBy: actor,
      version: 0,
      participantCount: 0,
      speakerCount: 0,
      listenerCount: 0,
      maxParticipants: maximumParticipants(),
      startedAt: now,
      recordingStatus: 'disabled',
      retentionReviewAt: plusDays(now, retentionReviewDays()),
    }], { session });
    const participantId = crypto.randomUUID();
    const permissions = permissionsForRole({ role: 'host', callType: safeCallType });
    const [participant] = await GroupCallParticipant.create([{
      participantId,
      callRoom: room._id,
      callId,
      user: actor,
      deviceIdHash: safeDeviceHash,
      providerIdentity: `lkp_${participantId.replace(/-/g, '')}`,
      role: 'host',
      state: 'joining',
      ...permissions,
      version: 0,
    }], { session });
    return {
      room: serializeRoom(room),
      participant: serializeParticipant(participant),
      idempotentReplay: false,
    };
  });
};

const joinGroupCallRoom = async ({
  callId,
  userId,
  deviceIdHash,
}) => {
  requireFeature();
  const user = toObjectId(userId, 'user');
  const safeDeviceHash = normalizeDeviceHash(deviceIdHash);

  return runGroupMembershipTransaction(async session => {
    const room = await GroupCallRoom.findOne({
      callId: String(callId || '').trim().toLowerCase(),
      activeSlot: 'active',
      status: 'active',
    }).select('+providerRoomName').session(session);
    if (!room) throw roomError(404, 'Active group call not found', 'GROUP_CALL_NOT_FOUND');
    const actor = await getCallGroupActor({
      groupId: room.group,
      userId: user,
      session,
    });
    const existing = await GroupCallParticipant.findOne({
      callRoom: room._id,
      user,
      deviceIdHash: safeDeviceHash,
    }).select('+deviceIdHash +providerIdentity').session(session);
    if (existing) {
      if (['removed', 'declined'].includes(existing.state)) {
        throw roomError(403, 'This participant leg cannot rejoin', 'GROUP_CALL_LEG_REVOKED');
      }
      if (existing.state === 'left') {
        if (recordingBlocksNewParticipant(room)) {
          throw roomError(
            409,
            'New participants cannot join during recording consent or recording',
            'GROUP_CALL_RECORDING_JOIN_BLOCKED'
          );
        }
        const currentRosterCount = await GroupCallParticipant.countDocuments({
          callRoom: room._id,
          state: { $in: ['joining', 'active'] },
        }).session(session);
        if (currentRosterCount >= room.maxParticipants) {
          throw roomError(409, 'Group call capacity reached', 'GROUP_CALL_CAPACITY_REACHED');
        }
        const canManageCalls = actor.membership.permissions?.manageCalls === true;
        existing.role = canManageCalls
          ? 'administrator'
          : (room.mode === 'voice_chat' ? 'listener' : 'speaker');
        Object.assign(
          existing,
          permissionsForRole({ role: existing.role, callType: room.callType })
        );
        existing.state = 'joining';
        existing.leftAt = null;
        existing.lastProviderEventAt = null;
        existing.lastProviderEventId = '';
        existing.version += 1;
        await existing.save({ session });
        return {
          room: serializeRoom(room),
          participant: serializeParticipant(existing),
          idempotentReplay: false,
          rejoined: true,
        };
      }
      return {
        room: serializeRoom(room),
        participant: serializeParticipant(existing),
        idempotentReplay: true,
      };
    }
    if (recordingBlocksNewParticipant(room)) {
      throw roomError(
        409,
        'New participants cannot join during recording consent or recording',
        'GROUP_CALL_RECORDING_JOIN_BLOCKED'
      );
    }
    const currentRosterCount = await GroupCallParticipant.countDocuments({
      callRoom: room._id,
      state: { $in: ['joining', 'active'] },
    }).session(session);
    if (currentRosterCount >= room.maxParticipants) {
      throw roomError(409, 'Group call capacity reached', 'GROUP_CALL_CAPACITY_REACHED');
    }
    const canManageCalls = actor.membership.permissions?.manageCalls === true;
    const role = canManageCalls
      ? 'administrator'
      : (room.mode === 'voice_chat' ? 'listener' : 'speaker');
    const participantId = crypto.randomUUID();
    const [participant] = await GroupCallParticipant.create([{
      participantId,
      callRoom: room._id,
      callId: room.callId,
      user,
      deviceIdHash: safeDeviceHash,
      providerIdentity: `lkp_${participantId.replace(/-/g, '')}`,
      role,
      state: 'joining',
      ...permissionsForRole({ role, callType: room.callType }),
      version: 0,
    }], { session });
    return {
      room: serializeRoom(room),
      participant: serializeParticipant(participant),
      idempotentReplay: false,
    };
  });
};

const issueGroupCallAccessGrant = async ({
  callId,
  userId,
  deviceIdHash,
  now = new Date(),
}) => {
  requireFeature();
  const user = toObjectId(userId, 'user');
  const safeDeviceHash = normalizeDeviceHash(deviceIdHash);
  const config = getLiveKitConfiguration();

  return runGroupMembershipTransaction(async session => {
      const roomDocument = await GroupCallRoom.findOne({
        callId: String(callId || '').trim().toLowerCase(),
        activeSlot: 'active',
        status: 'active',
      }).select('+providerRoomName').session(session);
      if (!roomDocument) {
        throw roomError(404, 'Active group call not found', 'GROUP_CALL_NOT_FOUND');
      }
      const actor = await getCallGroupActor({
        groupId: roomDocument.group,
        userId: user,
        session,
      });
      const participantDocument = await GroupCallParticipant.findOne({
        callRoom: roomDocument._id,
        user,
        deviceIdHash: safeDeviceHash,
        state: { $in: ['joining', 'active'] },
      }).select('+deviceIdHash +providerIdentity').session(session);
      if (!participantDocument) {
        throw roomError(403, 'Join the group call before requesting a token', 'GROUP_CALL_JOIN_REQUIRED');
      }
      if (
        participantDocument.state === 'joining'
        && recordingBlocksNewParticipant(roomDocument)
      ) {
        throw roomError(
          409,
          'A joining participant cannot enter during recording consent or recording',
          'GROUP_CALL_RECORDING_JOIN_BLOCKED'
        );
      }
      if (
        ['host', 'administrator'].includes(participantDocument.role)
        && actor.membership.permissions?.manageCalls !== true
      ) {
        participantDocument.role = roomDocument.mode === 'voice_chat'
          ? 'listener'
          : 'speaker';
        Object.assign(
          participantDocument,
          permissionsForRole({
            role: participantDocument.role,
            callType: roomDocument.callType,
          })
        );
        participantDocument.version += 1;
        await participantDocument.save({ session });
        await GroupCallAccessGrant.updateMany(
          {
            participant: participantDocument._id,
            revokedAt: null,
            expiresAt: { $gt: now },
          },
          {
            $set: {
              revokedAt: now,
              revokeReason: 'permissions_changed',
            },
          },
          { session }
        );
        await enqueueGroupCallProviderCommand({
          type: 'update_permissions',
          callRoom: roomDocument._id,
          participant: participantDocument._id,
          providerRoomName: roomDocument.providerRoomName,
          providerIdentity: participantDocument.providerIdentity,
          permissions: participantDocument,
          version: participantDocument.version,
          session,
          now,
        });
      }
      const ttlSeconds = grantTtlSeconds();
      const expiresAt = plusSeconds(now, ttlSeconds);
      const tokenBuilder = new AccessToken(config.apiKey, config.apiSecret, {
        identity: participantDocument.providerIdentity,
        metadata: JSON.stringify({
          callId: roomDocument.callId,
          role: participantDocument.role,
        }),
        ttl: ttlSeconds,
      });
      tokenBuilder.addGrant({
        room: roomDocument.providerRoomName,
        roomJoin: true,
        canPublish: participantDocument.canPublishAudio
          || participantDocument.canPublishVideo
          || participantDocument.canPublishScreen,
        canPublishSources: providerPublishSources(participantDocument),
        canSubscribe: true,
        canPublishData: false,
        canUpdateOwnMetadata: false,
      });
      const token = await tokenBuilder.toJwt();
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const [grant] = await GroupCallAccessGrant.create([{
        grantId: crypto.randomUUID(),
        callRoom: roomDocument._id,
        participant: participantDocument._id,
        user,
        tokenHash,
        role: participantDocument.role,
        canPublishAudio: participantDocument.canPublishAudio,
        canPublishVideo: participantDocument.canPublishVideo,
        canPublishScreen: participantDocument.canPublishScreen,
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
        room: serializeRoom(roomDocument),
        participant: serializeParticipant(participantDocument),
      };
    });
};

const endGroupCallRoom = async ({
  callId,
  actorId,
  expectedVersion,
  now = new Date(),
}) => {
  requireFeature();
  const actor = toObjectId(actorId, 'actor');
  const version = normalizeExpectedVersion(expectedVersion);

  return runGroupMembershipTransaction(async session => {
    const room = await GroupCallRoom.findOne({
      callId: String(callId || '').trim().toLowerCase(),
    }).select('+providerRoomName').session(session);
    if (!room) throw roomError(404, 'Group call not found', 'GROUP_CALL_NOT_FOUND');
    await requireCallGroupPermission({
      groupId: room.group,
      userId: actor,
      permission: 'manageCalls',
      session,
    });
    if (room.status === 'ended') {
      return { room: serializeRoom(room), idempotentReplay: true };
    }
    if (room.version !== version || room.status !== 'active') {
      throw roomError(409, 'Group call state changed', 'GROUP_CALL_VERSION_CONFLICT');
    }
    const durationSeconds = Math.max(
      0,
      Math.floor((now.getTime() - room.startedAt.getTime()) / 1000)
    );
    let updated = await GroupCallRoom.findOneAndUpdate(
      { _id: room._id, version, status: 'active', activeSlot: 'active' },
      {
        $set: {
          status: 'ended',
          activeSlot: null,
          endedAt: now,
          durationSeconds,
          endReason: 'administrator_ended',
          participantCount: 0,
          speakerCount: 0,
          listenerCount: 0,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    );
    if (!updated) {
      throw roomError(409, 'Group call state changed', 'GROUP_CALL_VERSION_CONFLICT');
    }
    await GroupCallParticipant.updateMany(
      {
        callRoom: room._id,
        state: { $in: ['invited', 'joining', 'active'] },
      },
      {
        $set: { state: 'left', leftAt: now },
        $inc: { version: 1 },
      },
      { session }
    );
    await GroupCallAccessGrant.updateMany(
      {
        callRoom: room._id,
        revokedAt: null,
        expiresAt: { $gt: now },
      },
      {
        $set: {
          revokedAt: now,
          revokeReason: 'room_ended',
        },
      },
      { session }
    );
    await enqueueGroupCallProviderCommand({
      type: 'end_room',
      callRoom: room._id,
      providerRoomName: room.providerRoomName,
      version: updated.version,
      session,
      now,
    });
    if (room.mode === 'voice_chat') {
      await transitionVoiceChatInvitations({
        room,
        status: 'expired',
        eventType: 'call.voice_chat.ended',
        session,
        now,
      });
    }
    const recordingTransition = await stopOrCancelRoomRecording({
      roomId: room._id,
      session,
      now,
    });
    if (recordingTransition.changed) {
      updated = await GroupCallRoom.findById(room._id).session(session);
    }
    return { room: serializeRoom(updated), idempotentReplay: false };
  });
};

const getActiveGroupCallRoom = async ({ groupId, userId }) => {
  requireFeature();
  const group = toObjectId(groupId, 'group');
  const user = toObjectId(userId, 'user');
  await getCallGroupActor({ groupId: group, userId: user });
  const room = await GroupCallRoom.findOne({
    group,
    activeSlot: 'active',
    status: 'active',
  }).lean();
  return room ? serializeRoom(room) : null;
};

const scheduleVoiceChat = async ({
  groupId,
  actorId,
  scheduledAt,
  title,
  maxParticipants = null,
  now = new Date(),
}) => {
  requireVoiceChatFeature();
  const group = toObjectId(groupId, 'group');
  const actor = toObjectId(actorId, 'actor');
  const schedule = normalizeScheduledAt(scheduledAt, now);
  const safeTitle = normalizeTitle(title);
  if (!safeTitle) {
    throw roomError(400, 'Scheduled voice chat title is required', 'VOICE_CHAT_TITLE_REQUIRED');
  }
  const safeMaximum = maxParticipants === null || maxParticipants === undefined
    ? maximumParticipants()
    : boundedInteger(maxParticipants, 0, 2, maximumParticipants());
  if (!safeMaximum) {
    throw roomError(400, 'Invalid voice-chat capacity', 'INVALID_GROUP_CALL_CAPACITY');
  }
  return runGroupMembershipTransaction(async session => {
    const authority = await requireCallGroupPermission({
      groupId: group,
      userId: actor,
      permission: 'manageCalls',
      session,
    });
    const callId = crypto.randomUUID();
    const [room] = await GroupCallRoom.create([{
      callId,
      group,
      conversation: authority.conversation._id,
      provider: 'livekit',
      providerRoomName: `lk_group_${callId.replace(/-/g, '')}`,
      mode: 'voice_chat',
      callType: 'audio',
      title: safeTitle,
      status: 'scheduled',
      activeSlot: null,
      createdBy: actor,
      version: 0,
      participantCount: 0,
      speakerCount: 0,
      listenerCount: 0,
      maxParticipants: safeMaximum,
      scheduledAt: schedule,
      startedAt: null,
      recordingStatus: 'disabled',
      retentionReviewAt: plusDays(now, retentionReviewDays()),
    }], { session });
    return { room: serializeRoom(room) };
  });
};

const startScheduledVoiceChat = async ({
  callId,
  actorId,
  deviceIdHash,
  expectedVersion,
  now = new Date(),
}) => {
  requireVoiceChatFeature();
  const actor = toObjectId(actorId, 'actor');
  const safeDeviceHash = normalizeDeviceHash(deviceIdHash);
  const version = normalizeExpectedVersion(expectedVersion);
  return runGroupMembershipTransaction(async session => {
    const room = await GroupCallRoom.findOne({
      callId: String(callId || '').trim().toLowerCase(),
      mode: 'voice_chat',
    }).select('+providerRoomName').session(session);
    if (!room) throw roomError(404, 'Scheduled voice chat not found', 'VOICE_CHAT_NOT_FOUND');
    await requireCallGroupPermission({
      groupId: room.group,
      userId: actor,
      permission: 'manageCalls',
      session,
    });
    if (room.status !== 'scheduled' || room.version !== version) {
      throw roomError(409, 'Scheduled voice-chat state changed', 'GROUP_CALL_VERSION_CONFLICT');
    }
    const existingActive = await GroupCallRoom.exists({
      group: room.group,
      activeSlot: 'active',
    }).session(session);
    if (existingActive) {
      throw roomError(409, 'Group already has an active call', 'ACTIVE_GROUP_CALL_EXISTS');
    }
    const updated = await GroupCallRoom.findOneAndUpdate(
      {
        _id: room._id,
        status: 'scheduled',
        activeSlot: null,
        version,
      },
      {
        $set: {
          status: 'active',
          activeSlot: 'active',
          startedAt: now,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    );
    if (!updated) {
      throw roomError(409, 'Scheduled voice-chat state changed', 'GROUP_CALL_VERSION_CONFLICT');
    }
    const participantId = crypto.randomUUID();
    const permissions = permissionsForRole({ role: 'host', callType: 'audio' });
    const [participant] = await GroupCallParticipant.create([{
      participantId,
      callRoom: room._id,
      callId: room.callId,
      user: actor,
      deviceIdHash: safeDeviceHash,
      providerIdentity: `lkp_${participantId.replace(/-/g, '')}`,
      role: 'host',
      state: 'joining',
      ...permissions,
      version: 0,
    }], { session });
    await transitionVoiceChatInvitations({
      room: updated,
      status: null,
      eventType: 'call.voice_chat.started',
      session,
      now,
    });
    return {
      room: serializeRoom(updated),
      participant: serializeParticipant(participant),
    };
  });
};

const cancelScheduledVoiceChat = async ({
  callId,
  actorId,
  expectedVersion,
  now = new Date(),
}) => {
  requireVoiceChatFeature();
  const actor = toObjectId(actorId, 'actor');
  const version = normalizeExpectedVersion(expectedVersion);
  return runGroupMembershipTransaction(async session => {
    const room = await GroupCallRoom.findOne({
      callId: String(callId || '').trim().toLowerCase(),
      mode: 'voice_chat',
    }).session(session);
    if (!room) throw roomError(404, 'Scheduled voice chat not found', 'VOICE_CHAT_NOT_FOUND');
    await requireCallGroupPermission({
      groupId: room.group,
      userId: actor,
      permission: 'manageCalls',
      session,
    });
    const updated = await GroupCallRoom.findOneAndUpdate(
      {
        _id: room._id,
        status: 'scheduled',
        activeSlot: null,
        version,
      },
      {
        $set: {
          status: 'cancelled',
          endedAt: now,
          endReason: 'administrator_cancelled',
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    );
    if (!updated) {
      throw roomError(409, 'Scheduled voice-chat state changed', 'GROUP_CALL_VERSION_CONFLICT');
    }
    await transitionVoiceChatInvitations({
      room: updated,
      status: 'cancelled',
      eventType: 'call.voice_chat.cancelled',
      session,
      now,
    });
    return { room: serializeRoom(updated) };
  });
};

const listScheduledVoiceChats = async ({
  groupId,
  userId,
  after = null,
  limit = 20,
}) => {
  requireVoiceChatFeature();
  const group = toObjectId(groupId, 'group');
  const user = toObjectId(userId, 'user');
  await getCallGroupActor({ groupId: group, userId: user });
  const cursor = normalizeRosterCursor(after);
  const safeLimit = boundedInteger(limit, 20, 1, 100);
  const rows = await GroupCallRoom.find({
    group,
    mode: 'voice_chat',
    status: 'scheduled',
    ...(cursor ? { _id: { $gt: cursor } } : {}),
  })
    .sort({ _id: 1 })
    .limit(safeLimit + 1)
    .lean();
  const hasMore = rows.length > safeLimit;
  const items = hasMore ? rows.slice(0, safeLimit) : rows;
  return {
    items: items.map(serializeRoom),
    nextCursor: hasMore ? String(items[items.length - 1]._id) : null,
  };
};

const listGroupCallParticipants = async ({
  callId,
  userId,
  after = null,
  limit = 50,
}) => {
  requireFeature();
  const user = toObjectId(userId, 'user');
  const room = await GroupCallRoom.findOne({
    callId: String(callId || '').trim().toLowerCase(),
  }).lean();
  if (!room) throw roomError(404, 'Group call not found', 'GROUP_CALL_NOT_FOUND');
  await getCallGroupActor({ groupId: room.group, userId: user });
  const cursor = normalizeRosterCursor(after);
  const safeLimit = normalizeRosterLimit(limit);
  const rows = await GroupCallParticipant.find({
    callRoom: room._id,
    state: { $in: ['joining', 'active'] },
    ...(cursor ? { _id: { $gt: cursor } } : {}),
  })
    .select('participantId user role state mutedByAdministrator handRaisedAt joinedAt version')
    .sort({ _id: 1 })
    .limit(safeLimit + 1)
    .lean();
  const hasMore = rows.length > safeLimit;
  const items = hasMore ? rows.slice(0, safeLimit) : rows;
  return {
    items: items.map(item => {
      const value = { ...item };
      delete value._id;
      return value;
    }),
    nextCursor: hasMore ? String(items[items.length - 1]._id) : null,
  };
};

const setVoiceChatHandRaised = async ({
  callId,
  userId,
  deviceIdHash,
  raised,
  expectedVersion,
  now = new Date(),
}) => {
  requireVoiceChatFeature();
  if (typeof raised !== 'boolean') {
    throw roomError(400, 'raised must be a boolean', 'INVALID_HAND_STATE');
  }
  const user = toObjectId(userId, 'user');
  const safeDeviceHash = normalizeDeviceHash(deviceIdHash);
  const version = normalizeExpectedVersion(expectedVersion);
  return runGroupMembershipTransaction(async session => {
    const room = await GroupCallRoom.findOne({
      callId: String(callId || '').trim().toLowerCase(),
      mode: 'voice_chat',
      status: 'active',
      activeSlot: 'active',
    }).session(session);
    if (!room) throw roomError(404, 'Active voice chat not found', 'VOICE_CHAT_NOT_FOUND');
    await getCallGroupActor({ groupId: room.group, userId: user, session });
    const participant = await GroupCallParticipant.findOneAndUpdate(
      {
        callRoom: room._id,
        user,
        deviceIdHash: safeDeviceHash,
        state: { $in: ['joining', 'active'] },
        version,
        ...(raised === true ? { role: 'listener' } : {}),
      },
      {
        $set: { handRaisedAt: raised === true ? now : null },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    );
    if (!participant) {
      throw roomError(409, 'Voice-chat participant state changed', 'GROUP_CALL_PARTICIPANT_VERSION_CONFLICT');
    }
    return { participant: serializeParticipant(participant) };
  });
};

const moderateVoiceChatParticipant = async ({
  callId,
  actorId,
  participantId,
  action,
  expectedVersion,
  now = new Date(),
}) => {
  requireVoiceChatFeature();
  const actor = toObjectId(actorId, 'actor');
  const safeParticipantId = normalizeParticipantId(participantId);
  const safeAction = String(action || '').trim().toLowerCase();
  if (!['promote_speaker', 'make_listener', 'mute', 'unmute', 'remove'].includes(safeAction)) {
    throw roomError(400, 'Invalid voice-chat moderation action', 'INVALID_VOICE_CHAT_ACTION');
  }
  const version = normalizeExpectedVersion(expectedVersion);
  return runGroupMembershipTransaction(async session => {
    const room = await GroupCallRoom.findOne({
      callId: String(callId || '').trim().toLowerCase(),
      mode: 'voice_chat',
      status: 'active',
      activeSlot: 'active',
    }).select('+providerRoomName').session(session);
    if (!room) throw roomError(404, 'Active voice chat not found', 'VOICE_CHAT_NOT_FOUND');
    const authority = await requireCallGroupPermission({
      groupId: room.group,
      userId: actor,
      permission: 'manageCalls',
      session,
    });
    const target = await GroupCallParticipant.findOne({
      callRoom: room._id,
      participantId: safeParticipantId,
      state: { $in: ['joining', 'active'] },
    }).select('+providerIdentity').session(session);
    if (!target) throw roomError(404, 'Voice-chat participant not found', 'GROUP_CALL_PARTICIPANT_NOT_FOUND');
    if (target.role === 'host') {
      throw roomError(409, 'The voice-chat host is protected', 'GROUP_CALL_HOST_PROTECTED');
    }
    if (
      target.role === 'administrator'
      && authority.membership.role !== 'owner'
    ) {
      throw roomError(
        403,
        'Only the group owner can moderate a call administrator',
        'GROUP_CALL_ADMIN_PROTECTED'
      );
    }
    if (target.version !== version) {
      throw roomError(409, 'Voice-chat participant state changed', 'GROUP_CALL_PARTICIPANT_VERSION_CONFLICT');
    }

    const beforeRole = target.role;
    const wasActive = target.state === 'active';
    let nextRole = beforeRole;
    let nextState = target.state;
    let muted = target.mutedByAdministrator;
    if (safeAction === 'promote_speaker') {
      nextRole = 'speaker';
      muted = false;
    } else if (safeAction === 'make_listener') {
      nextRole = 'listener';
      muted = false;
    } else if (safeAction === 'mute') {
      muted = true;
    } else if (safeAction === 'unmute') {
      muted = false;
    } else if (safeAction === 'remove') {
      nextState = 'removed';
      muted = false;
    }
    const nextPermissions = nextState === 'removed' || muted
      ? {
          canPublishAudio: false,
          canPublishVideo: false,
          canPublishScreen: false,
        }
      : permissionsForRole({ role: nextRole, callType: room.callType });
    const updated = await GroupCallParticipant.findOneAndUpdate(
      {
        _id: target._id,
        version,
        state: { $in: ['joining', 'active'] },
      },
      {
        $set: {
          role: nextRole,
          state: nextState,
          mutedByAdministrator: muted,
          handRaisedAt: null,
          leftAt: nextState === 'removed' ? now : null,
          ...nextPermissions,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    ).select('+providerIdentity');
    if (!updated) {
      throw roomError(409, 'Voice-chat participant state changed', 'GROUP_CALL_PARTICIPANT_VERSION_CONFLICT');
    }

    if (wasActive && (beforeRole !== nextRole || nextState === 'removed')) {
      const beforeSpeaker = beforeRole === 'listener' ? 0 : 1;
      const beforeListener = beforeRole === 'listener' ? 1 : 0;
      const afterPresent = nextState === 'active' ? 1 : 0;
      const afterSpeaker = afterPresent && nextRole !== 'listener' ? 1 : 0;
      const afterListener = afterPresent && nextRole === 'listener' ? 1 : 0;
      await GroupCallRoom.updateOne(
        { _id: room._id },
        [{
          $set: {
            participantCount: {
              $max: [0, { $add: ['$participantCount', afterPresent - 1] }],
            },
            speakerCount: {
              $max: [0, { $add: ['$speakerCount', afterSpeaker - beforeSpeaker] }],
            },
            listenerCount: {
              $max: [0, { $add: ['$listenerCount', afterListener - beforeListener] }],
            },
          },
        }],
        { updatePipeline: true, session }
      );
    }

    await GroupCallAccessGrant.updateMany(
      {
        participant: target._id,
        revokedAt: null,
        expiresAt: { $gt: now },
      },
      {
        $set: {
          revokedAt: now,
          revokeReason: safeAction === 'remove'
            ? 'participant_removed'
            : 'permissions_changed',
        },
      },
      { session }
    );
    await enqueueGroupCallProviderCommand({
      type: safeAction === 'remove' ? 'remove_participant' : 'update_permissions',
      callRoom: room._id,
      participant: target._id,
      providerRoomName: room.providerRoomName,
      providerIdentity: target.providerIdentity,
      permissions: updated,
      version: updated.version,
      session,
      now,
    });
    await GroupCallModerationAction.create([{
      actionId: crypto.randomUUID(),
      callRoom: room._id,
      callId: room.callId,
      actor,
      targetUser: target.user,
      targetParticipantId: target.participantId,
      action: safeAction,
      beforeRole,
      afterRole: nextRole,
      occurredAt: now,
      retentionReviewAt: plusDays(now, retentionReviewDays()),
    }], { session });
    return { participant: serializeParticipant(updated) };
  });
};

const removeUserGroupCallRoomData = async ({ userId }) => {
  const user = toObjectId(userId, 'user');
  const now = new Date();
  return runGroupMembershipTransaction(async session => {
    let providerCommandsQueued = 0;
    const ownedRooms = await GroupCallRoom.find({ createdBy: user })
      .select('+providerRoomName')
      .session(session)
      .lean();
    const ownedRoomIds = ownedRooms.map(item => item._id);
    if (ownedRoomIds.length) {
      await GroupCallRoom.updateMany(
        {
          _id: { $in: ownedRoomIds },
          status: { $in: ['scheduled', 'active', 'ending'] },
        },
        {
          $set: {
            status: 'ended',
            activeSlot: null,
            endedAt: now,
            durationSeconds: 0,
            participantCount: 0,
            speakerCount: 0,
            listenerCount: 0,
            endReason: 'account_deleted',
          },
          $inc: { version: 1 },
        },
        { session }
      );
      for (const room of ownedRooms) {
        if (room.mode !== 'voice_chat') continue;
        await transitionVoiceChatInvitations({
          room,
          status: room.status === 'scheduled' ? 'cancelled' : 'expired',
          eventType: room.status === 'scheduled'
            ? 'call.voice_chat.cancelled'
            : 'call.voice_chat.ended',
          session,
          now,
        });
      }
      for (const room of ownedRooms.filter(item => (
        item.activeSlot === 'active'
        && ['active', 'ending'].includes(item.status)
      ))) {
        await enqueueGroupCallProviderCommand({
          type: 'end_room',
          callRoom: room._id,
          providerRoomName: room.providerRoomName,
          version: room.version + 1,
          session,
          now,
        });
        providerCommandsQueued += 1;
      }
      await GroupCallParticipant.updateMany(
        {
          callRoom: { $in: ownedRoomIds },
          state: { $in: ['invited', 'joining', 'active'] },
        },
        {
          $set: { state: 'left', leftAt: now },
          $inc: { version: 1 },
        },
        { session }
      );
      await GroupCallAccessGrant.updateMany(
        {
          callRoom: { $in: ownedRoomIds },
          revokedAt: null,
          expiresAt: { $gt: now },
        },
        {
          $set: {
            revokedAt: now,
            revokeReason: 'creator_account_deleted',
          },
        },
        { session }
      );
      await GroupCallRoom.updateMany(
        { _id: { $in: ownedRoomIds }, createdBy: user },
        { $set: { createdBy: null } },
        { session }
      );
    }

    const participants = await GroupCallParticipant.find({ user })
      .select('+providerIdentity')
      .session(session)
      .lean();
    const participantIds = participants.map(item => item._id);
    const activeCounts = new Map();
    participants
      .filter(item => item.state === 'active')
      .forEach(item => {
        const key = String(item.callRoom);
        const counts = activeCounts.get(key) || {
          participantCount: 0,
          speakerCount: 0,
          listenerCount: 0,
        };
        counts.participantCount += 1;
        if (item.role === 'listener') counts.listenerCount += 1;
        else counts.speakerCount += 1;
        activeCounts.set(key, counts);
      });
    if (activeCounts.size) {
      await GroupCallRoom.bulkWrite(
        [...activeCounts.entries()].map(([callRoom, counts]) => ({
          updateOne: {
            filter: { _id: callRoom },
            update: [{
              $set: {
                participantCount: {
                  $max: [0, { $subtract: ['$participantCount', counts.participantCount] }],
                },
                speakerCount: {
                  $max: [0, { $subtract: ['$speakerCount', counts.speakerCount] }],
                },
                listenerCount: {
                  $max: [0, { $subtract: ['$listenerCount', counts.listenerCount] }],
                },
              },
            }],
          },
        })),
        { ordered: true, session }
      );
    }
    const ownedRoomIdSet = new Set(ownedRoomIds.map(String));
    const participantRooms = await GroupCallRoom.find({
      _id: {
        $in: participants
          .filter(item => (
            ['joining', 'active'].includes(item.state)
            && !ownedRoomIdSet.has(String(item.callRoom))
          ))
          .map(item => item.callRoom),
      },
    }).select('+providerRoomName').session(session).lean();
    const providerRoomById = new Map(
      participantRooms.map(item => [String(item._id), item.providerRoomName])
    );
    for (const participant of participants.filter(item => (
      ['joining', 'active'].includes(item.state)
      && !ownedRoomIdSet.has(String(item.callRoom))
    ))) {
      const providerRoomName = providerRoomById.get(String(participant.callRoom));
      if (!providerRoomName) continue;
      await enqueueGroupCallProviderCommand({
        type: 'remove_participant',
        callRoom: participant.callRoom,
        participant: participant._id,
        providerRoomName,
        providerIdentity: participant.providerIdentity,
        version: participant.version + 1,
        session,
        now,
      });
      providerCommandsQueued += 1;
    }
    const grants = await GroupCallAccessGrant.deleteMany(
      { $or: [{ user }, { participant: { $in: participantIds } }] },
      { session }
    );
    await GroupCallProviderEvent.updateMany(
      { participant: { $in: participantIds } },
      { $set: { participant: null } },
      { session }
    );
    await GroupCallProviderCommand.updateMany(
      { participant: { $in: participantIds } },
      { $set: { participant: null } },
      { session }
    );
    await GroupCallModerationAction.updateMany(
      { actor: user },
      { $set: { actor: null } },
      { session }
    );
    await removeUserGroupCallInvitationData({ userId: user, session });
    await removeUserGroupCallRecordingData({
      userId: user,
      session,
      now,
    });
    await GroupCallModerationAction.updateMany(
      { targetUser: user },
      { $set: { targetUser: null } },
      { session }
    );
    const removed = await GroupCallParticipant.deleteMany(
      { _id: { $in: participantIds } },
      { session }
    );
    return {
      participants: removed.deletedCount || 0,
      grants: grants.deletedCount || 0,
      providerCommandsQueued,
    };
  });
};

module.exports = {
  cancelScheduledVoiceChat,
  createGroupCallRoom,
  endGroupCallRoom,
  featureEnabled,
  getActiveGroupCallRoom,
  issueGroupCallAccessGrant,
  joinGroupCallRoom,
  listGroupCallParticipants,
  listScheduledVoiceChats,
  moderateVoiceChatParticipant,
  removeUserGroupCallRoomData,
  setVoiceChatHandRaised,
  scheduleVoiceChat,
  startScheduledVoiceChat,
};
