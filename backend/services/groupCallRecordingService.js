const crypto = require('crypto');
const mongoose = require('mongoose');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const ConversationMember = require('../models/ConversationMember');
const GroupCallParticipant = require('../models/GroupCallParticipant');
const GroupCallRecording = require('../models/GroupCallRecording');
const GroupCallRecordingConsent = require('../models/GroupCallRecordingConsent');
const GroupCallRoom = require('../models/GroupCallRoom');
const { isChatPhase6FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  getNormalizedGroupActor,
  runGroupMembershipTransaction,
} = require('./groupMembershipFoundationService');
const { requireGroupPermission } = require('./groupModerationService');
const {
  createPresignedRecordingObjectUrl,
  recordingObjectKey,
} = require('./groupCallRecordingStorageService');

const recordingError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const boundedInteger = (value, fallback, min, max) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
};
const consentWindowSeconds = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_RECORDING_CONSENT_WINDOW_SECONDS,
  300,
  30,
  3600
);
const recordingParticipantLimit = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_RECORDING_MAX_PARTICIPANTS,
  100,
  1,
  1000
);
const retentionReviewDays = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_RECORDING_RETENTION_REVIEW_DAYS,
  365,
  1,
  3650
);
const plusSeconds = (date, seconds) => new Date(
  date.getTime() + seconds * 1000
);
const plusDays = (date, days) => new Date(date.getTime() + days * 86400000);
const toObjectId = (value, label) => {
  if (!mongoose.isValidObjectId(value)) {
    throw recordingError(400, `Invalid ${label}`, 'INVALID_IDENTIFIER');
  }
  return new mongoose.Types.ObjectId(String(value));
};
const normalizeExpectedVersion = value => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw recordingError(
      400,
      'expectedVersion is required',
      'EXPECTED_VERSION_REQUIRED'
    );
  }
  return parsed;
};
const requireFeature = () => {
  if (
    !isChatPhase6FeatureEnabled('groupCallFoundation')
    || !isChatPhase6FeatureEnabled('recording')
  ) {
    throw recordingError(
      404,
      'Group-call recording is not enabled',
      'FEATURE_DISABLED'
    );
  }
};
const consentVersion = () => {
  const value = String(
    process.env.CHAT_GROUP_CALL_RECORDING_CONSENT_VERSION || ''
  ).trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value)) {
    throw recordingError(
      503,
      'Recording consent notice is not configured',
      'GROUP_CALL_RECORDING_CONSENT_NOT_CONFIGURED'
    );
  }
  return value;
};
const serializeRecording = recording => {
  if (!recording) return null;
  const value = recording.toObject
    ? recording.toObject()
    : { ...recording };
  delete value._id;
  delete value.__v;
  delete value.callRoom;
  delete value.conversation;
  delete value.requestedBy;
  delete value.providerEgressId;
  delete value.storageObjectKey;
  delete value.operationClaimToken;
  delete value.operationLeaseUntil;
  delete value.operationNextAttemptAt;
  delete value.operationAttempts;
  delete value.operationKind;
  delete value.lastErrorCode;
  delete value.retentionReviewAt;
  return value;
};
const serializeOwnConsent = consent => {
  if (!consent) return null;
  const value = consent.toObject ? consent.toObject() : { ...consent };
  delete value._id;
  delete value.__v;
  delete value.recording;
  delete value.callRoom;
  delete value.user;
  delete value.participant;
  delete value.retentionReviewAt;
  return value;
};
const recordingBlocksNewParticipant = room => [
  'consent_pending',
  'consent_approved',
  'starting',
  'recording',
  'stopping',
].includes(room?.recordingStatus);

const createRecordingOutboxEvent = async ({
  recording,
  room,
  eventType,
  session,
  now = new Date(),
}) => ChatOutboxEvent.findOneAndUpdate(
  {
    eventId: `${eventType}:${recording.recordingId}:${recording.version}`,
  },
  {
    $setOnInsert: {
      eventId: `${eventType}:${recording.recordingId}:${recording.version}`,
      aggregateType: 'call',
      aggregateId: recording._id,
      conversation: room.conversation,
      audienceType: 'active_conversation_members',
      eventType,
      payload: {
        callId: room.callId,
        recordingId: recording.recordingId,
        status: recording.status,
        recordingStatus: room.recordingStatus,
        requiredConsentCount: recording.requiredConsentCount,
        approvedConsentCount: recording.approvedConsentCount,
        declinedConsentCount: recording.declinedConsentCount,
        consentVersion: recording.consentVersion,
        version: recording.version,
      },
      status: 'pending',
      attempts: 0,
      nextAttemptAt: now,
    },
  },
  {
    upsert: true,
    returnDocument: 'after',
    setDefaultsOnInsert: true,
    session,
  }
);

const requestGroupCallRecording = async ({
  callId,
  actorId,
  expectedRoomVersion,
  now = new Date(),
}) => {
  requireFeature();
  const actor = toObjectId(actorId, 'actor');
  const roomVersion = normalizeExpectedVersion(expectedRoomVersion);
  const noticeVersion = consentVersion();
  try {
    return await runGroupMembershipTransaction(async session => {
      const room = await GroupCallRoom.findOne({
        callId: String(callId || '').trim().toLowerCase(),
        status: 'active',
        activeSlot: 'active',
      }).session(session);
      if (!room) {
        throw recordingError(
          404,
          'Active group call not found',
          'GROUP_CALL_NOT_FOUND'
        );
      }
      await requireGroupPermission({
        groupId: room.group,
        userId: actor,
        permission: 'manageCalls',
        session,
      });
      if (
        room.version !== roomVersion
        || room.recordingStatus !== 'disabled'
      ) {
        throw recordingError(
          409,
          'Group call state changed',
          'GROUP_CALL_VERSION_CONFLICT'
        );
      }
      const activeParticipants = await GroupCallParticipant.find({
        callRoom: room._id,
        state: 'active',
      })
        .sort({ _id: 1 })
        .limit(recordingParticipantLimit() + 1)
        .session(session);
      if (
        !activeParticipants.length
        || activeParticipants.length > recordingParticipantLimit()
      ) {
        throw recordingError(
          409,
          'This room cannot enter the recording consent flow',
          'GROUP_CALL_RECORDING_PARTICIPANT_LIMIT'
        );
      }
      if (!activeParticipants.some(item => String(item.user) === String(actor))) {
        throw recordingError(
          403,
          'Join the call before requesting recording consent',
          'GROUP_CALL_RECORDING_ACTIVE_PARTICIPANT_REQUIRED'
        );
      }
      if (await GroupCallParticipant.exists({
        callRoom: room._id,
        state: 'joining',
      }).session(session)) {
        throw recordingError(
          409,
          'Wait for joining participants before requesting recording',
          'GROUP_CALL_RECORDING_ROSTER_UNSTABLE'
        );
      }
      const activeMembers = await ConversationMember.countDocuments({
        conversation: room.conversation,
        user: { $in: activeParticipants.map(item => item.user) },
        status: 'active',
      }).session(session);
      if (activeMembers !== activeParticipants.length) {
        throw recordingError(
          409,
          'The active call roster is not authorized',
          'GROUP_CALL_RECORDING_ROSTER_UNSTABLE'
        );
      }
      const recordingId = crypto.randomUUID();
      const [recording] = await GroupCallRecording.create([{
        recordingId,
        callRoom: room._id,
        callId: room.callId,
        conversation: room.conversation,
        requestedBy: actor,
        status: 'consent_pending',
        activeSlot: 'active',
        consentPolicy: 'unanimous_active_participants',
        consentVersion: noticeVersion,
        requiredConsentCount: activeParticipants.length,
        approvedConsentCount: 0,
        declinedConsentCount: 0,
        version: 0,
        storageProvider: 's3',
        storageObjectKey: recordingObjectKey({
          callId: room.callId,
          recordingId,
          callType: room.callType,
        }),
        storageStatus: 'pending',
        requestedAt: now,
        consentDeadlineAt: plusSeconds(now, consentWindowSeconds()),
        operationKind: 'none',
        retentionReviewAt: plusDays(now, retentionReviewDays()),
      }], { session });
      await GroupCallRecordingConsent.insertMany(
        activeParticipants.map(participant => ({
          consentId: crypto.randomUUID(),
          recording: recording._id,
          recordingId,
          callRoom: room._id,
          callId: room.callId,
          user: participant.user,
          participant: participant._id,
          status: 'pending',
          noticeVersion,
          version: 0,
          retentionReviewAt: plusDays(now, retentionReviewDays()),
        })),
        { session }
      );
      const updatedRoom = await GroupCallRoom.findOneAndUpdate(
        {
          _id: room._id,
          version: roomVersion,
          status: 'active',
          activeSlot: 'active',
          recordingStatus: 'disabled',
        },
        {
          $set: { recordingStatus: 'consent_pending' },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session }
      );
      if (!updatedRoom) {
        throw recordingError(
          409,
          'Group call state changed',
          'GROUP_CALL_VERSION_CONFLICT'
        );
      }
      await createRecordingOutboxEvent({
        recording,
        room: updatedRoom,
        eventType: 'call.recording.consent_requested',
        session,
        now,
      });
      const ownConsent = await GroupCallRecordingConsent.findOne({
        recording: recording._id,
        user: actor,
      }).session(session);
      return {
        recording: serializeRecording(recording),
        ownConsent: serializeOwnConsent(ownConsent),
        roomVersion: updatedRoom.version,
      };
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw recordingError(
        409,
        'A recording workflow already exists for this room',
        'GROUP_CALL_RECORDING_ALREADY_ACTIVE'
      );
    }
    throw error;
  }
};

const respondToGroupCallRecordingConsent = async ({
  recordingId,
  userId,
  decision,
  expectedVersion,
  now = new Date(),
}) => {
  requireFeature();
  const user = toObjectId(userId, 'user');
  const version = normalizeExpectedVersion(expectedVersion);
  const safeDecision = String(decision || '').trim().toLowerCase();
  if (!['approved', 'declined'].includes(safeDecision)) {
    throw recordingError(
      400,
      'Recording consent must be approved or declined',
      'GROUP_CALL_RECORDING_CONSENT_INVALID'
    );
  }
  return runGroupMembershipTransaction(async session => {
    const recording = await GroupCallRecording.findOne({
      recordingId: String(recordingId || '').trim().toLowerCase(),
      status: 'consent_pending',
      activeSlot: 'active',
    }).session(session);
    if (!recording) {
      throw recordingError(
        404,
        'Recording consent request not found',
        'GROUP_CALL_RECORDING_NOT_FOUND'
      );
    }
    const room = await GroupCallRoom.findOne({
      _id: recording.callRoom,
      status: 'active',
      activeSlot: 'active',
      recordingStatus: 'consent_pending',
    }).session(session);
    if (!room || recording.consentDeadlineAt <= now) {
      throw recordingError(
        409,
        'Recording consent request is no longer active',
        'GROUP_CALL_RECORDING_CONSENT_EXPIRED'
      );
    }
    const activeMember = await ConversationMember.exists({
      conversation: room.conversation,
      user,
      status: 'active',
    }).session(session);
    const consent = await GroupCallRecordingConsent.findOne({
      recording: recording._id,
      user,
    }).select('+user +participant').session(session);
    if (!activeMember || !consent) {
      throw recordingError(
        403,
        'You are not part of this recording consent set',
        'GROUP_CALL_RECORDING_CONSENT_REQUIRED'
      );
    }
    const activeParticipant = await GroupCallParticipant.exists({
      _id: consent.participant,
      callRoom: room._id,
      user,
      state: 'active',
    }).session(session);
    if (!activeParticipant) {
      throw recordingError(
        409,
        'The consent roster changed',
        'GROUP_CALL_RECORDING_ROSTER_CHANGED'
      );
    }
    if (
      consent.status === safeDecision
      && consent.version === version + 1
    ) {
      return {
        recording: serializeRecording(recording),
        ownConsent: serializeOwnConsent(consent),
        idempotentReplay: true,
      };
    }
    const updatedConsent = await GroupCallRecordingConsent.findOneAndUpdate(
      {
        _id: consent._id,
        status: 'pending',
        version,
      },
      {
        $set: {
          status: safeDecision,
          respondedAt: now,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    ).select('+user +participant');
    if (!updatedConsent) {
      throw recordingError(
        409,
        'Recording consent state changed',
        'GROUP_CALL_RECORDING_CONSENT_VERSION_CONFLICT'
      );
    }
    const [approvedConsentCount, declinedConsentCount] = await Promise.all([
      GroupCallRecordingConsent.countDocuments({
        recording: recording._id,
        status: 'approved',
      }).session(session),
      GroupCallRecordingConsent.countDocuments({
        recording: recording._id,
        status: 'declined',
      }).session(session),
    ]);
    recording.approvedConsentCount = approvedConsentCount;
    recording.declinedConsentCount = declinedConsentCount;
    recording.version += 1;
    let eventType = '';
    if (declinedConsentCount > 0) {
      recording.status = 'cancelled';
      recording.activeSlot = null;
      recording.operationKind = 'none';
      await GroupCallRecordingConsent.updateMany(
        {
          recording: recording._id,
          status: 'pending',
        },
        {
          $set: {
            status: 'revoked',
            respondedAt: now,
          },
          $inc: { version: 1 },
        },
        { session }
      );
      room.recordingStatus = 'disabled';
      room.version += 1;
      eventType = 'call.recording.consent_declined';
    } else if (approvedConsentCount === recording.requiredConsentCount) {
      recording.status = 'ready';
      room.recordingStatus = 'consent_approved';
      room.version += 1;
      eventType = 'call.recording.consent_approved';
    }
    await recording.save({ session });
    if (eventType) {
      await room.save({ session });
      await createRecordingOutboxEvent({
        recording,
        room,
        eventType,
        session,
        now,
      });
    }
    return {
      recording: serializeRecording(recording),
      ownConsent: serializeOwnConsent(updatedConsent),
      idempotentReplay: false,
      roomVersion: room.version,
    };
  });
};

const assertRecordingRosterStillApproved = async ({
  recording,
  room,
  session,
}) => {
  const consents = await GroupCallRecordingConsent.find({
    recording: recording._id,
    status: 'approved',
  }).select('+user +participant').session(session).lean();
  if (consents.length !== recording.requiredConsentCount) {
    throw recordingError(
      409,
      'Unanimous recording consent is incomplete',
      'GROUP_CALL_RECORDING_CONSENT_INCOMPLETE'
    );
  }
  const activeParticipants = await GroupCallParticipant.find({
    callRoom: room._id,
    state: 'active',
  }).select('user').session(session).lean();
  const consentParticipantIds = new Set(
    consents.map(item => String(item.participant))
  );
  if (
    activeParticipants.length !== consents.length
    || activeParticipants.some(
      participant => !consentParticipantIds.has(String(participant._id))
    )
    || await GroupCallParticipant.exists({
      callRoom: room._id,
      state: 'joining',
    }).session(session)
  ) {
    throw recordingError(
      409,
      'The call roster changed after consent',
      'GROUP_CALL_RECORDING_ROSTER_CHANGED'
    );
  }
  const memberCount = await ConversationMember.countDocuments({
    conversation: room.conversation,
    user: { $in: consents.map(item => item.user) },
    status: 'active',
  }).session(session);
  if (memberCount !== consents.length) {
    throw recordingError(
      409,
      'The consent roster is no longer authorized',
      'GROUP_CALL_RECORDING_ROSTER_CHANGED'
    );
  }
};

const startGroupCallRecording = async ({
  recordingId,
  actorId,
  expectedVersion,
  now = new Date(),
}) => {
  requireFeature();
  const actor = toObjectId(actorId, 'actor');
  const version = normalizeExpectedVersion(expectedVersion);
  return runGroupMembershipTransaction(async session => {
    const recording = await GroupCallRecording.findOne({
      recordingId: String(recordingId || '').trim().toLowerCase(),
      activeSlot: 'active',
    }).session(session);
    if (!recording) {
      throw recordingError(
        404,
        'Recording request not found',
        'GROUP_CALL_RECORDING_NOT_FOUND'
      );
    }
    const room = await GroupCallRoom.findOne({
      _id: recording.callRoom,
      status: 'active',
      activeSlot: 'active',
    }).session(session);
    if (!room) {
      throw recordingError(
        409,
        'The call is no longer active',
        'GROUP_CALL_NOT_ACTIVE'
      );
    }
    await requireGroupPermission({
      groupId: room.group,
      userId: actor,
      permission: 'manageCalls',
      session,
    });
    if (
      recording.version !== version
      || recording.status !== 'ready'
      || room.recordingStatus !== 'consent_approved'
    ) {
      throw recordingError(
        409,
        'Recording state changed',
        'GROUP_CALL_RECORDING_VERSION_CONFLICT'
      );
    }
    await assertRecordingRosterStillApproved({
      recording,
      room,
      session,
    });
    recording.status = 'start_pending';
    recording.operationKind = 'start';
    recording.operationAttempts = 0;
    recording.operationNextAttemptAt = now;
    recording.lastErrorCode = '';
    recording.version += 1;
    await recording.save({ session });
    room.recordingStatus = 'starting';
    room.version += 1;
    await room.save({ session });
    await createRecordingOutboxEvent({
      recording,
      room,
      eventType: 'call.recording.starting',
      session,
      now,
    });
    return {
      recording: serializeRecording(recording),
      roomVersion: room.version,
    };
  });
};

const stopGroupCallRecording = async ({
  recordingId,
  actorId,
  expectedVersion,
  now = new Date(),
}) => {
  requireFeature();
  const actor = toObjectId(actorId, 'actor');
  const version = normalizeExpectedVersion(expectedVersion);
  return runGroupMembershipTransaction(async session => {
    const recording = await GroupCallRecording.findOne({
      recordingId: String(recordingId || '').trim().toLowerCase(),
      activeSlot: 'active',
    }).session(session);
    if (!recording) {
      throw recordingError(
        404,
        'Active recording not found',
        'GROUP_CALL_RECORDING_NOT_FOUND'
      );
    }
    const room = await GroupCallRoom.findById(recording.callRoom)
      .session(session);
    if (!room) {
      throw recordingError(
        404,
        'Group call not found',
        'GROUP_CALL_NOT_FOUND'
      );
    }
    await requireGroupPermission({
      groupId: room.group,
      userId: actor,
      permission: 'manageCalls',
      session,
    });
    if (recording.version !== version) {
      throw recordingError(
        409,
        'Recording state changed',
        'GROUP_CALL_RECORDING_VERSION_CONFLICT'
      );
    }
    if (recording.status === 'stop_pending') {
      return {
        recording: serializeRecording(recording),
        idempotentReplay: true,
      };
    }
    if (recording.status !== 'recording') {
      throw recordingError(
        409,
        'Recording is not active',
        'GROUP_CALL_RECORDING_NOT_ACTIVE'
      );
    }
    recording.status = 'stop_pending';
    recording.operationKind = 'stop';
    recording.operationAttempts = 0;
    recording.operationNextAttemptAt = now;
    recording.stopRequestedAt = now;
    recording.lastErrorCode = '';
    recording.version += 1;
    await recording.save({ session });
    room.recordingStatus = 'stopping';
    room.version += 1;
    await room.save({ session });
    await createRecordingOutboxEvent({
      recording,
      room,
      eventType: 'call.recording.stopping',
      session,
      now,
    });
    return {
      recording: serializeRecording(recording),
      idempotentReplay: false,
      roomVersion: room.version,
    };
  });
};

const cancelGroupCallRecording = async ({
  recordingId,
  actorId,
  expectedVersion,
  now = new Date(),
}) => {
  requireFeature();
  const actor = toObjectId(actorId, 'actor');
  const version = normalizeExpectedVersion(expectedVersion);
  return runGroupMembershipTransaction(async session => {
    const recording = await GroupCallRecording.findOne({
      recordingId: String(recordingId || '').trim().toLowerCase(),
      activeSlot: 'active',
    }).session(session);
    if (!recording) {
      throw recordingError(
        404,
        'Recording request not found',
        'GROUP_CALL_RECORDING_NOT_FOUND'
      );
    }
    const room = await GroupCallRoom.findById(recording.callRoom)
      .session(session);
    await requireGroupPermission({
      groupId: room.group,
      userId: actor,
      permission: 'manageCalls',
      session,
    });
    if (
      recording.version !== version
      || !['consent_pending', 'ready', 'start_pending'].includes(recording.status)
    ) {
      throw recordingError(
        409,
        'Recording state changed',
        'GROUP_CALL_RECORDING_VERSION_CONFLICT'
      );
    }
    recording.status = 'cancelled';
    recording.activeSlot = null;
    recording.operationKind = 'none';
    recording.operationNextAttemptAt = null;
    recording.version += 1;
    await recording.save({ session });
    await GroupCallRecordingConsent.updateMany(
      {
        recording: recording._id,
        status: 'pending',
      },
      {
        $set: { status: 'revoked', respondedAt: now },
        $inc: { version: 1 },
      },
      { session }
    );
    room.recordingStatus = 'disabled';
    room.version += 1;
    await room.save({ session });
    await createRecordingOutboxEvent({
      recording,
      room,
      eventType: 'call.recording.cancelled',
      session,
      now,
    });
    return {
      recording: serializeRecording(recording),
      roomVersion: room.version,
    };
  });
};

const getGroupCallRecordingState = async ({
  callId,
  userId,
}) => {
  requireFeature();
  const user = toObjectId(userId, 'user');
  const room = await GroupCallRoom.findOne({
    callId: String(callId || '').trim().toLowerCase(),
  }).lean();
  if (!room) {
    throw recordingError(
      404,
      'Group call not found',
      'GROUP_CALL_NOT_FOUND'
    );
  }
  await getNormalizedGroupActor({
    groupId: room.group,
    userId: user,
  });
  const recording = await GroupCallRecording.findOne({
    callRoom: room._id,
  }).sort({ requestedAt: -1, _id: -1 });
  if (!recording) return { recording: null, ownConsent: null };
  const ownConsent = await GroupCallRecordingConsent.findOne({
    recording: recording._id,
    user,
  });
  return {
    recording: serializeRecording(recording),
    ownConsent: serializeOwnConsent(ownConsent),
  };
};

const getGroupCallRecordingDownload = async ({
  recordingId,
  userId,
  now = new Date(),
}) => {
  requireFeature();
  const user = toObjectId(userId, 'user');
  const recording = await GroupCallRecording.findOne({
    recordingId: String(recordingId || '').trim().toLowerCase(),
    status: 'stopped',
    storageStatus: 'available',
  }).select('+storageObjectKey');
  if (!recording) {
    throw recordingError(
      404,
      'Recording is not available',
      'GROUP_CALL_RECORDING_NOT_AVAILABLE'
    );
  }
  const room = await GroupCallRoom.findById(recording.callRoom).lean();
  await requireGroupPermission({
    groupId: room.group,
    userId: user,
    permission: 'manageCalls',
  });
  const ttlSeconds = boundedInteger(
    process.env.CHAT_GROUP_CALL_RECORDING_URL_TTL_SECONDS,
    300,
    60,
    900
  );
  return {
    recordingId: recording.recordingId,
    url: createPresignedRecordingObjectUrl({
      method: 'GET',
      objectKey: recording.storageObjectKey,
      now,
      expiresSeconds: ttlSeconds,
    }),
    expiresAt: plusSeconds(now, ttlSeconds),
  };
};

const requestGroupCallRecordingDeletion = async ({
  recordingId,
  actorId,
  expectedVersion,
  now = new Date(),
}) => {
  requireFeature();
  const actor = toObjectId(actorId, 'actor');
  const version = normalizeExpectedVersion(expectedVersion);
  return runGroupMembershipTransaction(async session => {
    const recording = await GroupCallRecording.findOne({
      recordingId: String(recordingId || '').trim().toLowerCase(),
    }).session(session);
    if (!recording) {
      throw recordingError(
        404,
        'Recording not found',
        'GROUP_CALL_RECORDING_NOT_FOUND'
      );
    }
    const room = await GroupCallRoom.findById(recording.callRoom)
      .session(session);
    await requireGroupPermission({
      groupId: room.group,
      userId: actor,
      permission: 'manageCalls',
      session,
    });
    if (
      recording.version !== version
      || recording.status !== 'stopped'
      || recording.storageStatus !== 'available'
    ) {
      throw recordingError(
        409,
        'Recording cannot be deleted in its current state',
        'GROUP_CALL_RECORDING_VERSION_CONFLICT'
      );
    }
    recording.status = 'delete_pending';
    recording.storageStatus = 'deletion_pending';
    recording.operationKind = 'delete';
    recording.operationAttempts = 0;
    recording.operationNextAttemptAt = now;
    recording.deletionRequestedAt = now;
    recording.version += 1;
    await recording.save({ session });
    await createRecordingOutboxEvent({
      recording,
      room,
      eventType: 'call.recording.deletion_requested',
      session,
      now,
    });
    return { recording: serializeRecording(recording) };
  });
};

const expirePendingRecordingConsents = async ({
  now = new Date(),
  limit = 25,
} = {}) => {
  if (
    !isChatPhase6FeatureEnabled('groupCallFoundation')
    || !isChatPhase6FeatureEnabled('recording')
  ) {
    return { skipped: true, expired: 0 };
  }
  const due = await GroupCallRecording.find({
    status: 'consent_pending',
    activeSlot: 'active',
    consentDeadlineAt: { $lte: now },
  }).sort({ consentDeadlineAt: 1, _id: 1 }).limit(limit).lean();
  let expired = 0;
  for (const candidate of due) {
    const changed = await runGroupMembershipTransaction(async session => {
      const recording = await GroupCallRecording.findOneAndUpdate(
        {
          _id: candidate._id,
          status: 'consent_pending',
          activeSlot: 'active',
          consentDeadlineAt: { $lte: now },
        },
        {
          $set: {
            status: 'cancelled',
            activeSlot: null,
            operationKind: 'none',
            operationNextAttemptAt: null,
            lastErrorCode: 'CONSENT_EXPIRED',
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session }
      );
      if (!recording) return false;
      await GroupCallRecordingConsent.updateMany(
        {
          recording: recording._id,
          status: 'pending',
        },
        {
          $set: { status: 'revoked', respondedAt: now },
          $inc: { version: 1 },
        },
        { session }
      );
      const room = await GroupCallRoom.findById(recording.callRoom)
        .session(session);
      if (room && room.recordingStatus === 'consent_pending') {
        room.recordingStatus = 'disabled';
        room.version += 1;
        await room.save({ session });
        await createRecordingOutboxEvent({
          recording,
          room,
          eventType: 'call.recording.consent_expired',
          session,
          now,
        });
      }
      return true;
    });
    if (changed) expired += 1;
  }
  return { skipped: false, expired };
};

const stopOrCancelRoomRecording = async ({
  roomId,
  session,
  now = new Date(),
}) => {
  const recording = await GroupCallRecording.findOne({
    callRoom: roomId,
    activeSlot: 'active',
  }).select('+operationClaimToken').session(session);
  if (!recording) return { changed: false };
  const room = await GroupCallRoom.findById(roomId).session(session);
  if (['consent_pending', 'ready', 'start_pending'].includes(recording.status)) {
    recording.status = 'cancelled';
    recording.activeSlot = null;
    recording.operationKind = 'none';
    recording.operationNextAttemptAt = null;
    recording.version += 1;
    await GroupCallRecordingConsent.updateMany(
      { recording: recording._id, status: 'pending' },
      {
        $set: { status: 'revoked', respondedAt: now },
        $inc: { version: 1 },
      },
      { session }
    );
  } else {
    recording.stopRequestedAt = now;
    if (recording.status === 'recording') {
      recording.status = 'stop_pending';
      recording.operationKind = 'stop';
      recording.operationAttempts = 0;
      recording.operationNextAttemptAt = now;
    }
    recording.version += 1;
  }
  await recording.save({ session });
  if (room) {
    room.recordingStatus = recording.status === 'cancelled'
      ? 'disabled'
      : 'stopping';
    room.version += 1;
    await room.save({ session });
    await createRecordingOutboxEvent({
      recording,
      room,
      eventType: recording.status === 'cancelled'
        ? 'call.recording.cancelled'
        : 'call.recording.stopping',
      session,
      now,
    });
  }
  return { changed: true, status: recording.status };
};

const removeUserGroupCallRecordingData = async ({
  userId,
  session,
  now = new Date(),
}) => {
  const user = toObjectId(userId, 'user');
  const consents = await GroupCallRecordingConsent.find({
    user,
    status: { $in: ['pending', 'approved'] },
  }).select('+user +participant').session(session).lean();
  const recordingIds = [...new Set(consents.map(item => String(item.recording)))];
  const transitionedRecordingIds = [];
  for (const recordingObjectId of recordingIds) {
    const recording = await GroupCallRecording.findOne({
      _id: recordingObjectId,
      activeSlot: 'active',
    }).session(session);
    if (!recording) continue;
    transitionedRecordingIds.push(recording._id);
    const room = await GroupCallRoom.findById(recording.callRoom)
      .session(session);
    if (['consent_pending', 'ready', 'start_pending'].includes(recording.status)) {
      recording.status = 'cancelled';
      recording.activeSlot = null;
      recording.operationKind = 'none';
      recording.operationNextAttemptAt = null;
      room.recordingStatus = 'disabled';
    } else {
      recording.stopRequestedAt = now;
      if (recording.status === 'recording') {
        recording.status = 'stop_pending';
        recording.operationKind = 'stop';
        recording.operationAttempts = 0;
        recording.operationNextAttemptAt = now;
      }
      room.recordingStatus = 'stopping';
    }
    recording.version += 1;
    room.version += 1;
    await recording.save({ session });
    await room.save({ session });
    await createRecordingOutboxEvent({
      recording,
      room,
      eventType: recording.status === 'cancelled'
        ? 'call.recording.cancelled'
        : 'call.recording.stopping',
      session,
      now,
    });
  }
  await GroupCallRecording.updateMany(
    { requestedBy: user },
    { $set: { requestedBy: null } },
    { session }
  );
  const revoked = transitionedRecordingIds.length
    ? await GroupCallRecordingConsent.updateMany(
      {
        user,
        recording: { $in: transitionedRecordingIds },
      },
      {
        $set: {
          user: null,
          participant: null,
          status: 'revoked',
          respondedAt: now,
        },
        $inc: { version: 1 },
      },
      { session }
    )
    : { modifiedCount: 0 };
  const redacted = await GroupCallRecordingConsent.updateMany(
    {
      user,
      ...(transitionedRecordingIds.length
        ? { recording: { $nin: transitionedRecordingIds } }
        : {}),
    },
    {
      $set: {
        user: null,
        participant: null,
      },
      $inc: { version: 1 },
    },
    { session }
  );
  return {
    redactedConsents:
      Number(revoked.modifiedCount || 0) + Number(redacted.modifiedCount || 0),
  };
};

module.exports = {
  cancelGroupCallRecording,
  createRecordingOutboxEvent,
  expirePendingRecordingConsents,
  getGroupCallRecordingDownload,
  getGroupCallRecordingState,
  recordingBlocksNewParticipant,
  removeUserGroupCallRecordingData,
  requestGroupCallRecording,
  requestGroupCallRecordingDeletion,
  respondToGroupCallRecordingConsent,
  serializeRecording,
  startGroupCallRecording,
  stopGroupCallRecording,
  stopOrCancelRoomRecording,
};
