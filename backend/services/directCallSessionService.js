const crypto = require('crypto');
const mongoose = require('mongoose');
const DirectCallLeg = require('../models/DirectCallLeg');
const DirectCallDiagnosticSubmission = require('../models/DirectCallDiagnosticSubmission');
const DirectCallParticipantLease = require('../models/DirectCallParticipantLease');
const DirectCallReport = require('../models/DirectCallReport');
const DirectCallSession = require('../models/DirectCallSession');
const DirectCallTransition = require('../models/DirectCallTransition');
const User = require('../models/User');
const { ensureDirectConversation } = require('./conversationFoundationService');
const { runTransactionWithRetry } = require('./orderedMessageCommandService');
const { isChatPhase5FeatureEnabled } = require('../utils/chatFeatureFlags');
const { incrementCacheCounter } = require('../utils/cacheStore');
const {
  recordChatOperation,
} = require('../utils/chatOperationalTelemetry');

const ACTIVE_STATUSES = Object.freeze([
  'ringing',
  'connecting',
  'active',
  'reconnecting',
]);
const TERMINAL_STATUSES = Object.freeze([
  'completed',
  'missed',
  'rejected',
  'busy',
  'cancelled',
  'failed',
]);
const CLIENT_CALL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const DEVICE_HASH_PATTERN = /^[a-f0-9]{64}$/;
const DEFAULT_RING_TIMEOUT_SECONDS = 45;
const DEFAULT_ACTIVE_LEASE_SECONDS = 12 * 60 * 60;
const DEFAULT_RETENTION_REVIEW_DAYS = 365;

const featureEnabled = () => isChatPhase5FeatureEnabled('directCallFoundation');

const commandError = (statusCode, message, code) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
};

const assertFeatureEnabled = () => {
  if (!featureEnabled()) {
    throw commandError(404, 'Direct call sessions are not enabled', 'FEATURE_DISABLED');
  }
};

const toObjectId = (value, label) => {
  if (!mongoose.isValidObjectId(value)) {
    throw commandError(400, `Invalid ${label}`, 'INVALID_IDENTIFIER');
  }
  return new mongoose.Types.ObjectId(String(value));
};

const isSameId = (left, right) => String(left || '') === String(right || '');
const boundedInteger = (value, fallback, min, max) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
};
const ringTimeoutSeconds = () => boundedInteger(
  process.env.CHAT_DIRECT_CALL_RING_TIMEOUT_SECONDS,
  DEFAULT_RING_TIMEOUT_SECONDS,
  5,
  120
);
const activeLeaseSeconds = () => boundedInteger(
  process.env.CHAT_DIRECT_CALL_ACTIVE_LEASE_SECONDS,
  DEFAULT_ACTIVE_LEASE_SECONDS,
  60,
  24 * 60 * 60
);
const retentionReviewDays = () => boundedInteger(
  process.env.CHAT_DIRECT_CALL_RETENTION_REVIEW_DAYS,
  DEFAULT_RETENTION_REVIEW_DAYS,
  1,
  3650
);
const initiationLimitPerMinute = () => boundedInteger(
  process.env.CHAT_DIRECT_CALL_INITIATION_LIMIT_PER_MINUTE,
  10,
  1,
  120
);
const initiationLimitPerDay = () => boundedInteger(
  process.env.CHAT_DIRECT_CALL_INITIATION_LIMIT_PER_DAY,
  100,
  1,
  1000
);
const peerInitiationLimitPerHour = () => boundedInteger(
  process.env.CHAT_DIRECT_CALL_PEER_INITIATION_LIMIT_PER_HOUR,
  5,
  1,
  120
);
const plusSeconds = (date, seconds) => new Date(date.getTime() + (seconds * 1000));
const plusDays = (date, days) => new Date(date.getTime() + (days * 24 * 60 * 60 * 1000));

const normalizeClientCallId = (value) => {
  const normalized = String(value || '').trim();
  if (!CLIENT_CALL_ID_PATTERN.test(normalized)) {
    throw commandError(
      400,
      'clientCallId must be 8-128 safe idempotency characters',
      'INVALID_CLIENT_CALL_ID'
    );
  }
  return normalized;
};

const normalizeCallType = (value) => {
  const normalized = String(value || '').trim().toLowerCase();
  if (!['audio', 'video'].includes(normalized)) {
    throw commandError(400, 'Invalid call type', 'INVALID_CALL_TYPE');
  }
  return normalized;
};

const normalizeDeviceHash = (value, label = 'device') => {
  const normalized = String(value || '').trim().toLowerCase();
  if (!DEVICE_HASH_PATTERN.test(normalized)) {
    throw commandError(400, `Invalid ${label} identity`, 'INVALID_DEVICE');
  }
  return normalized;
};

const normalizeReceiverDeviceHashes = (values = []) => {
  if (!Array.isArray(values)) {
    throw commandError(400, 'Receiver devices must be a list', 'INVALID_DEVICE_LIST');
  }
  const unique = new Set(values.map(value => normalizeDeviceHash(value, 'receiver device')));
  if (unique.size > 20) {
    throw commandError(400, 'Too many receiver devices', 'DEVICE_LIMIT_EXCEEDED');
  }
  return Array.from(unique);
};

const normalizeExpectedVersion = (value) => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw commandError(400, 'expectedVersion is required', 'EXPECTED_VERSION_REQUIRED');
  }
  return parsed;
};

const serializeCallSession = (session) => {
  const value = session?.toObject ? session.toObject() : { ...(session || {}) };
  delete value.initiatedByDeviceHash;
  delete value.acceptedByDeviceHash;
  delete value.endedBy;
  delete value.endedByDeviceHash;
  delete value.deletedBy;
  delete value.__v;
  return value;
};

const quotaKeyHash = value => {
  const secret = process.env.DEVICE_ID_HASH_SECRET || process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw commandError(503, 'Call abuse quota identity is unavailable', 'CALL_QUOTA_UNAVAILABLE');
  }
  return crypto.createHmac('sha256', secret).update(value).digest('hex');
};

const consumeInitiationQuota = async ({ callerId, receiverId }) => {
  const callerHash = quotaKeyHash(`call-quota:caller:${callerId}`);
  const peerHash = quotaKeyHash(
    `call-quota:pair:${[String(callerId), String(receiverId)].sort().join(':')}`
  );
  const checks = [
    {
      key: `call:initiate:minute:${callerHash}`,
      ttl: 60,
      limit: initiationLimitPerMinute(),
    },
    {
      key: `call:initiate:day:${callerHash}`,
      ttl: 24 * 60 * 60,
      limit: initiationLimitPerDay(),
    },
    {
      key: `call:initiate:peer-hour:${peerHash}`,
      ttl: 60 * 60,
      limit: peerInitiationLimitPerHour(),
    },
  ];
  for (const check of checks) {
    const result = await incrementCacheCounter(check.key, check.ttl);
    if (process.env.NODE_ENV === 'production' && !result.distributed) {
      throw commandError(
        503,
        'Distributed call abuse quota is unavailable',
        'CALL_QUOTA_UNAVAILABLE'
      );
    }
    if (result.count > check.limit) {
      const error = commandError(
        429,
        'Call initiation limit exceeded',
        'CALL_INITIATION_RATE_LIMITED'
      );
      error.retryAfterSeconds = result.ttlSeconds;
      throw error;
    }
  }
};

const actorRoleFor = (call, actorId) => {
  if (!actorId) return 'system';
  if (isSameId(call.caller, actorId)) return 'caller';
  if (isSameId(call.receiver, actorId)) return 'receiver';
  throw commandError(403, 'Not a call participant', 'CALL_PARTICIPANT_REQUIRED');
};

const requireParticipant = (call, actorId) => {
  actorRoleFor(call, actorId);
  return call;
};

const createTransition = ({
  call,
  sequence,
  fromStatus,
  toStatus,
  reason = 'none',
  actorId = null,
  actorDeviceIdHash = null,
  occurredAt,
  session,
}) => DirectCallTransition.create([{
  transitionId: crypto.randomUUID(),
  callSession: call._id,
  callId: call.callId,
  sequence,
  fromStatus,
  toStatus,
  reason,
  actorRole: actorRoleFor(call, actorId),
  actor: actorId,
  actorDeviceIdHash,
  occurredAt,
}], { session });

const endLegsAndReleaseLeases = async ({
  call,
  receiverLegState,
  endedAt,
  session,
}) => {
  const receiverUpdate = receiverLegState
    ? DirectCallLeg.updateMany(
      {
        callSession: call._id,
        role: 'receiver',
        state: { $in: ['ringing', 'accepted'] },
      },
      {
        $set: {
          state: receiverLegState,
          endedAt,
          lastSeenAt: endedAt,
        },
      },
      { session }
    )
    : Promise.resolve();

  await Promise.all([
    receiverUpdate,
    DirectCallLeg.updateMany(
      {
        callSession: call._id,
        role: 'caller',
        state: { $in: ['originated', 'accepted'] },
      },
      {
        $set: {
          state: 'ended',
          endedAt,
          lastSeenAt: endedAt,
        },
      },
      { session }
    ),
    DirectCallParticipantLease.deleteMany({ callSession: call._id }, { session }),
  ]);
};

const transitionToTerminal = async ({
  call,
  expectedVersion,
  status,
  reason,
  actorId = null,
  actorDeviceIdHash = null,
  allowedStatuses,
  receiverLegState,
  now,
  session,
}) => {
  const durationSeconds = call.connectedAt
    ? Math.max(0, Math.floor((now.getTime() - call.connectedAt.getTime()) / 1000))
    : 0;
  const nextVersion = expectedVersion + 1;
  const updated = await DirectCallSession.findOneAndUpdate(
    {
      _id: call._id,
      version: expectedVersion,
      status: { $in: allowedStatuses },
    },
    {
      $set: {
        status,
        terminalReason: reason,
        endedAt: now,
        durationSeconds,
        lastTransitionAt: now,
        endedBy: actorId,
        endedByDeviceHash: actorDeviceIdHash,
      },
      $inc: { version: 1 },
    },
    { returnDocument: 'after', session }
  ).select(
    '+initiatedByDeviceHash +acceptedByDeviceHash +endedBy +endedByDeviceHash +deletedBy'
  );
  if (!updated) {
    throw commandError(409, 'Call state changed; refresh and retry', 'CALL_VERSION_CONFLICT');
  }

  await endLegsAndReleaseLeases({
    call,
    receiverLegState,
    endedAt: now,
    session,
  });
  await createTransition({
    call,
    sequence: nextVersion,
    fromStatus: call.status,
    toStatus: status,
    reason,
    actorId,
    actorDeviceIdHash,
    occurredAt: now,
    session,
  });
  return updated;
};

const loadCallForTransition = async ({ callId, actorId, session }) => {
  const call = await DirectCallSession.findOne({ callId: String(callId || '').toLowerCase() })
    .select(
      '+initiatedByDeviceHash +acceptedByDeviceHash +endedBy +endedByDeviceHash +deletedBy'
    )
    .session(session);
  if (!call) throw commandError(404, 'Call session not found', 'CALL_NOT_FOUND');
  requireParticipant(call, actorId);
  return call;
};

const initiateDirectCall = async ({
  callerId,
  receiverId,
  type,
  clientCallId,
  callerDeviceIdHash,
  receiverDeviceIdHashes = [],
  now = new Date(),
}) => {
  assertFeatureEnabled();

  const caller = toObjectId(callerId, 'caller');
  const receiver = toObjectId(receiverId, 'receiver');
  if (isSameId(caller, receiver)) {
    throw commandError(400, 'Cannot call yourself', 'INVALID_RECEIVER');
  }
  const safeType = normalizeCallType(type);
  const safeClientCallId = normalizeClientCallId(clientCallId);
  const safeCallerDeviceHash = normalizeDeviceHash(callerDeviceIdHash, 'caller device');
  const safeReceiverDeviceHashes = normalizeReceiverDeviceHashes(receiverDeviceIdHashes);

  const existingBeforeQuota = await DirectCallSession.findOne({
    caller,
    clientCallId: safeClientCallId,
  }).select(
    '+initiatedByDeviceHash +acceptedByDeviceHash +endedBy +endedByDeviceHash +deletedBy'
  );
  if (existingBeforeQuota) {
    if (
      !isSameId(existingBeforeQuota.receiver, receiver)
      || existingBeforeQuota.type !== safeType
      || existingBeforeQuota.initiatedByDeviceHash !== safeCallerDeviceHash
    ) {
      throw commandError(
        409,
        'clientCallId was already used with different call data',
        'CALL_IDEMPOTENCY_CONFLICT'
      );
    }
    return {
      call: serializeCallSession(existingBeforeQuota),
      idempotentReplay: true,
    };
  }
  await consumeInitiationQuota({ callerId: caller, receiverId: receiver });

  return runTransactionWithRetry(async session => {
    const existing = await DirectCallSession.findOne({
      caller,
      clientCallId: safeClientCallId,
    })
      .select(
        '+initiatedByDeviceHash +acceptedByDeviceHash +endedBy +endedByDeviceHash +deletedBy'
      )
      .session(session);
    if (existing) {
      if (
        !isSameId(existing.receiver, receiver)
        || existing.type !== safeType
        || existing.initiatedByDeviceHash !== safeCallerDeviceHash
      ) {
        throw commandError(
          409,
          'clientCallId was already used with different call data',
          'CALL_IDEMPOTENCY_CONFLICT'
        );
      }
      return { call: serializeCallSession(existing), idempotentReplay: true };
    }

    const users = await User.find({ _id: { $in: [caller, receiver] } })
      .select('_id blockedUsers isActive suspendedUntil')
      .session(session);
    const callerUser = users.find(user => isSameId(user._id, caller));
    const receiverUser = users.find(user => isSameId(user._id, receiver));
    if (!callerUser || !receiverUser || receiverUser.isActive === false) {
      throw commandError(404, 'Receiver not found', 'RECEIVER_NOT_FOUND');
    }
    if (callerUser.isActive === false) {
      throw commandError(403, 'Caller account is unavailable', 'CALLER_UNAVAILABLE');
    }
    if (
      receiverUser.suspendedUntil
      && receiverUser.suspendedUntil.getTime() > now.getTime()
    ) {
      throw commandError(404, 'Receiver not found', 'RECEIVER_NOT_FOUND');
    }
    if (
      callerUser.blockedUsers?.some(id => isSameId(id, receiver))
      || receiverUser.blockedUsers?.some(id => isSameId(id, caller))
    ) {
      throw commandError(403, 'You cannot call this user', 'CALL_BLOCKED');
    }

    const conversation = await ensureDirectConversation({
      leftUserId: caller,
      rightUserId: receiver,
      session,
      repairMemberships: false,
    });

    await DirectCallParticipantLease.deleteMany({
      user: { $in: [caller, receiver] },
      expiresAt: { $lte: now },
    }, { session });
    const busyLease = await DirectCallParticipantLease.findOne({
      user: { $in: [caller, receiver] },
      expiresAt: { $gt: now },
    }).session(session);

    const callId = crypto.randomUUID();
    const receiverOffline = safeReceiverDeviceHashes.length === 0;
    const initialStatus = busyLease
      ? 'busy'
      : (receiverOffline ? 'missed' : 'ringing');
    const terminalReason = busyLease
      ? 'participant_busy'
      : (receiverOffline ? 'receiver_offline' : 'none');
    const isTerminal = TERMINAL_STATUSES.includes(initialStatus);
    const ringExpiresAt = initialStatus === 'ringing'
      ? plusSeconds(now, ringTimeoutSeconds())
      : null;
    const [call] = await DirectCallSession.create([{
      callId,
      clientCallId: safeClientCallId,
      conversation: conversation._id,
      caller,
      receiver,
      type: safeType,
      status: initialStatus,
      terminalReason,
      version: 0,
      initiatedByDeviceHash: safeCallerDeviceHash,
      ringingAt: now,
      ringExpiresAt,
      endedAt: isTerminal ? now : null,
      lastTransitionAt: now,
      retentionReviewAt: plusDays(now, retentionReviewDays()),
    }], { session });

    await createTransition({
      call,
      sequence: 0,
      fromStatus: null,
      toStatus: initialStatus,
      reason: terminalReason,
      actorId: caller,
      actorDeviceIdHash: safeCallerDeviceHash,
      occurredAt: now,
      session,
    });

    const legs = [{
      legId: crypto.randomUUID(),
      callSession: call._id,
      callId,
      user: caller,
      role: 'caller',
      deviceIdHash: safeCallerDeviceHash,
      state: isTerminal ? 'ended' : 'originated',
      endedAt: isTerminal ? now : null,
      lastSeenAt: now,
    }];
    if (initialStatus === 'ringing') {
      safeReceiverDeviceHashes.forEach(deviceIdHash => {
        legs.push({
          legId: crypto.randomUUID(),
          callSession: call._id,
          callId,
          user: receiver,
          role: 'receiver',
          deviceIdHash,
          state: 'ringing',
          ringingAt: now,
          lastSeenAt: now,
        });
      });
    }
    await DirectCallLeg.insertMany(legs, { session });

    if (initialStatus === 'ringing') {
      await DirectCallParticipantLease.insertMany([
        {
          user: caller,
          callSession: call._id,
          callId,
          role: 'caller',
          expiresAt: ringExpiresAt,
        },
        {
          user: receiver,
          callSession: call._id,
          callId,
          role: 'receiver',
          expiresAt: ringExpiresAt,
        },
      ], { session });
    }

    return { call: serializeCallSession(call), idempotentReplay: false };
  });
};

const acceptDirectCall = async ({
  callId,
  actorId,
  actorDeviceIdHash,
  expectedVersion,
  now = new Date(),
}) => {
  assertFeatureEnabled();
  const actor = toObjectId(actorId, 'actor');
  const deviceHash = normalizeDeviceHash(actorDeviceIdHash);
  const version = normalizeExpectedVersion(expectedVersion);

  return runTransactionWithRetry(async session => {
    const call = await loadCallForTransition({ callId, actorId: actor, session });
    if (!isSameId(call.receiver, actor)) {
      throw commandError(403, 'Only the receiver can accept the call', 'RECEIVER_REQUIRED');
    }
    if (
      ['connecting', 'active', 'reconnecting'].includes(call.status)
      && call.acceptedByDeviceHash === deviceHash
    ) {
      return { call: serializeCallSession(call), idempotentReplay: true };
    }
    if (call.version !== version || call.status !== 'ringing') {
      throw commandError(409, 'Call state changed; refresh and retry', 'CALL_VERSION_CONFLICT');
    }
    if (call.ringExpiresAt && call.ringExpiresAt.getTime() <= now.getTime()) {
      const timedOut = await transitionToTerminal({
        call,
        expectedVersion: version,
        status: 'missed',
        reason: 'ring_timeout',
        allowedStatuses: ['ringing'],
        receiverLegState: 'timed_out',
        now,
        session,
      });
      return {
        call: serializeCallSession(timedOut),
        idempotentReplay: false,
        timedOut: true,
      };
    }

    const leg = await DirectCallLeg.findOne({
      callSession: call._id,
      user: actor,
      role: 'receiver',
      deviceIdHash: deviceHash,
      state: 'ringing',
    }).session(session);
    if (!leg) {
      throw commandError(403, 'This device was not invited to the call', 'CALL_LEG_REQUIRED');
    }

    const nextVersion = version + 1;
    const updated = await DirectCallSession.findOneAndUpdate(
      { _id: call._id, version, status: 'ringing' },
      {
        $set: {
          status: 'connecting',
          acceptedAt: now,
          acceptedByDeviceHash: deviceHash,
          lastTransitionAt: now,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    ).select(
      '+initiatedByDeviceHash +acceptedByDeviceHash +endedBy +endedByDeviceHash +deletedBy'
    );
    if (!updated) {
      throw commandError(409, 'Call state changed; refresh and retry', 'CALL_VERSION_CONFLICT');
    }

    await Promise.all([
      DirectCallLeg.updateOne(
        { _id: leg._id, state: 'ringing' },
        {
          $set: {
            state: 'accepted',
            acceptedAt: now,
            lastSeenAt: now,
          },
        },
        { session }
      ),
      DirectCallLeg.updateMany(
        {
          callSession: call._id,
          role: 'receiver',
          _id: { $ne: leg._id },
          state: 'ringing',
        },
        {
          $set: {
            state: 'cancelled',
            endedAt: now,
            lastSeenAt: now,
          },
        },
        { session }
      ),
      DirectCallParticipantLease.updateMany(
        { callSession: call._id },
        { $set: { expiresAt: plusSeconds(now, activeLeaseSeconds()) } },
        { session }
      ),
    ]);
    await createTransition({
      call,
      sequence: nextVersion,
      fromStatus: 'ringing',
      toStatus: 'connecting',
      actorId: actor,
      actorDeviceIdHash: deviceHash,
      occurredAt: now,
      session,
    });
    return { call: serializeCallSession(updated), idempotentReplay: false };
  });
};

const rejectDirectCall = async ({
  callId,
  actorId,
  actorDeviceIdHash,
  expectedVersion,
  now = new Date(),
}) => {
  assertFeatureEnabled();
  const actor = toObjectId(actorId, 'actor');
  const deviceHash = normalizeDeviceHash(actorDeviceIdHash);
  const version = normalizeExpectedVersion(expectedVersion);

  return runTransactionWithRetry(async session => {
    const call = await loadCallForTransition({ callId, actorId: actor, session });
    if (!isSameId(call.receiver, actor)) {
      throw commandError(403, 'Only the receiver can reject the call', 'RECEIVER_REQUIRED');
    }
    if (call.status === 'rejected') {
      return { call: serializeCallSession(call), idempotentReplay: true };
    }
    if (call.version !== version) {
      throw commandError(409, 'Call state changed; refresh and retry', 'CALL_VERSION_CONFLICT');
    }
    const leg = await DirectCallLeg.exists({
      callSession: call._id,
      user: actor,
      role: 'receiver',
      deviceIdHash: deviceHash,
      state: 'ringing',
    }).session(session);
    if (!leg) {
      throw commandError(403, 'This device was not invited to the call', 'CALL_LEG_REQUIRED');
    }
    const updated = await transitionToTerminal({
      call,
      expectedVersion: version,
      status: 'rejected',
      reason: 'declined',
      actorId: actor,
      actorDeviceIdHash: deviceHash,
      allowedStatuses: ['ringing'],
      receiverLegState: 'rejected',
      now,
      session,
    });
    return { call: serializeCallSession(updated), idempotentReplay: false };
  });
};

const cancelDirectCall = async ({
  callId,
  actorId,
  actorDeviceIdHash,
  expectedVersion,
  now = new Date(),
}) => {
  assertFeatureEnabled();
  const actor = toObjectId(actorId, 'actor');
  const deviceHash = normalizeDeviceHash(actorDeviceIdHash);
  const version = normalizeExpectedVersion(expectedVersion);

  return runTransactionWithRetry(async session => {
    const call = await loadCallForTransition({ callId, actorId: actor, session });
    if (!isSameId(call.caller, actor)) {
      throw commandError(403, 'Only the caller can cancel ringing', 'CALLER_REQUIRED');
    }
    if (call.status === 'cancelled') {
      return { call: serializeCallSession(call), idempotentReplay: true };
    }
    if (call.version !== version) {
      throw commandError(409, 'Call state changed; refresh and retry', 'CALL_VERSION_CONFLICT');
    }
    const updated = await transitionToTerminal({
      call,
      expectedVersion: version,
      status: 'cancelled',
      reason: 'caller_cancelled',
      actorId: actor,
      actorDeviceIdHash: deviceHash,
      allowedStatuses: ['ringing'],
      receiverLegState: 'cancelled',
      now,
      session,
    });
    return { call: serializeCallSession(updated), idempotentReplay: false };
  });
};

const setConnectedDirectCall = async ({
  callId,
  actorId,
  actorDeviceIdHash,
  expectedVersion,
  now = new Date(),
}) => {
  assertFeatureEnabled();
  const actor = toObjectId(actorId, 'actor');
  const deviceHash = normalizeDeviceHash(actorDeviceIdHash);
  const version = normalizeExpectedVersion(expectedVersion);

  const transactionResult = await runTransactionWithRetry(async session => {
    const call = await loadCallForTransition({ callId, actorId: actor, session });
    if (call.status === 'active') {
      return {
        call: serializeCallSession(call),
        idempotentReplay: true,
        measureInitialSetup: false,
      };
    }
    if (
      call.version !== version
      || !['connecting', 'reconnecting'].includes(call.status)
    ) {
      throw commandError(409, 'Call state changed; refresh and retry', 'CALL_VERSION_CONFLICT');
    }
    if (
      isSameId(call.receiver, actor)
      && call.acceptedByDeviceHash !== deviceHash
    ) {
      throw commandError(403, 'Only the accepting device can connect', 'ACCEPTED_DEVICE_REQUIRED');
    }

    const nextVersion = version + 1;
    const updated = await DirectCallSession.findOneAndUpdate(
      {
        _id: call._id,
        version,
        status: call.status,
      },
      {
        $set: {
          status: 'active',
          connectedAt: call.connectedAt || now,
          reconnectStartedAt: null,
          lastTransitionAt: now,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    ).select(
      '+initiatedByDeviceHash +acceptedByDeviceHash +endedBy +endedByDeviceHash +deletedBy'
    );
    if (!updated) {
      throw commandError(409, 'Call state changed; refresh and retry', 'CALL_VERSION_CONFLICT');
    }
    await Promise.all([
      DirectCallParticipantLease.updateMany(
        { callSession: call._id },
        { $set: { expiresAt: plusSeconds(now, activeLeaseSeconds()) } },
        { session }
      ),
      createTransition({
        call,
        sequence: nextVersion,
        fromStatus: call.status,
        toStatus: 'active',
        actorId: actor,
        actorDeviceIdHash: deviceHash,
        occurredAt: now,
        session,
      }),
    ]);
    return {
      call: serializeCallSession(updated),
      idempotentReplay: false,
      measureInitialSetup: call.status === 'connecting',
    };
  });
  const {
    measureInitialSetup,
    ...result
  } = transactionResult;
  if (
    measureInitialSetup
    && result.call?.acceptedAt
    && result.call?.connectedAt
  ) {
    recordChatOperation({
      service: 'calls',
      operation: 'call_setup',
      outcome: 'success',
      durationMs:
        new Date(result.call.connectedAt).getTime()
        - new Date(result.call.acceptedAt).getTime(),
    });
  }
  return result;
};

const beginDirectCallReconnect = async ({
  callId,
  actorId,
  actorDeviceIdHash,
  expectedVersion,
  now = new Date(),
}) => {
  assertFeatureEnabled();
  const actor = toObjectId(actorId, 'actor');
  const deviceHash = normalizeDeviceHash(actorDeviceIdHash);
  const version = normalizeExpectedVersion(expectedVersion);

  return runTransactionWithRetry(async session => {
    const call = await loadCallForTransition({ callId, actorId: actor, session });
    if (call.status === 'reconnecting') {
      return { call: serializeCallSession(call), idempotentReplay: true };
    }
    if (call.version !== version || call.status !== 'active') {
      throw commandError(409, 'Call state changed; refresh and retry', 'CALL_VERSION_CONFLICT');
    }
    if (
      isSameId(call.receiver, actor)
      && call.acceptedByDeviceHash !== deviceHash
    ) {
      throw commandError(403, 'Only the accepting device can reconnect', 'ACCEPTED_DEVICE_REQUIRED');
    }
    const nextVersion = version + 1;
    const updated = await DirectCallSession.findOneAndUpdate(
      { _id: call._id, version, status: 'active' },
      {
        $set: {
          status: 'reconnecting',
          reconnectStartedAt: now,
          lastTransitionAt: now,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    ).select(
      '+initiatedByDeviceHash +acceptedByDeviceHash +endedBy +endedByDeviceHash +deletedBy'
    );
    if (!updated) {
      throw commandError(409, 'Call state changed; refresh and retry', 'CALL_VERSION_CONFLICT');
    }
    await Promise.all([
      DirectCallParticipantLease.updateMany(
        { callSession: call._id },
        { $set: { expiresAt: plusSeconds(now, activeLeaseSeconds()) } },
        { session }
      ),
      createTransition({
        call,
        sequence: nextVersion,
        fromStatus: 'active',
        toStatus: 'reconnecting',
        actorId: actor,
        actorDeviceIdHash: deviceHash,
        occurredAt: now,
        session,
      }),
    ]);
    return { call: serializeCallSession(updated), idempotentReplay: false };
  });
};

const endDirectCall = async ({
  callId,
  actorId,
  actorDeviceIdHash,
  expectedVersion,
  reason = 'hangup',
  now = new Date(),
}) => {
  assertFeatureEnabled();
  const actor = toObjectId(actorId, 'actor');
  const deviceHash = normalizeDeviceHash(actorDeviceIdHash);
  const version = normalizeExpectedVersion(expectedVersion);
  const safeReason = ['hangup', 'setup_failed', 'network_failure'].includes(reason)
    ? reason
    : 'hangup';

  const transactionResult = await runTransactionWithRetry(async session => {
    const call = await loadCallForTransition({ callId, actorId: actor, session });
    if (TERMINAL_STATUSES.includes(call.status)) {
      return { call: serializeCallSession(call), idempotentReplay: true };
    }
    if (call.version !== version) {
      throw commandError(409, 'Call state changed; refresh and retry', 'CALL_VERSION_CONFLICT');
    }
    if (
      isSameId(call.receiver, actor)
      && call.acceptedByDeviceHash
      && call.acceptedByDeviceHash !== deviceHash
    ) {
      throw commandError(403, 'Only the accepting device can end the call', 'ACCEPTED_DEVICE_REQUIRED');
    }
    const completed = Boolean(call.connectedAt);
    const measureSetupFailure = (
      call.status === 'connecting'
      && Boolean(call.acceptedAt)
      && !completed
    );
    const updated = await transitionToTerminal({
      call,
      expectedVersion: version,
      status: completed ? 'completed' : 'failed',
      reason: completed ? 'hangup' : safeReason,
      actorId: actor,
      actorDeviceIdHash: deviceHash,
      allowedStatuses: ['connecting', 'active', 'reconnecting'],
      receiverLegState: 'ended',
      now,
      session,
    });
    return {
      call: serializeCallSession(updated),
      idempotentReplay: false,
      measureSetupFailure,
      setupFailureOutcome: safeReason === 'hangup'
        ? 'cancelled'
        : 'unavailable',
    };
  });
  const {
    measureSetupFailure,
    setupFailureOutcome,
    ...result
  } = transactionResult;
  if (
    measureSetupFailure
    && result.call?.acceptedAt
    && result.call?.endedAt
  ) {
    recordChatOperation({
      service: 'calls',
      operation: 'call_setup',
      outcome: setupFailureOutcome,
      durationMs:
        new Date(result.call.endedAt).getTime()
        - new Date(result.call.acceptedAt).getTime(),
    });
  }
  return result;
};

const expireDueDirectCalls = async ({
  limit = 100,
  now = new Date(),
} = {}) => {
  if (!featureEnabled()) return { inspected: 0, expired: 0 };
  const safeLimit = boundedInteger(limit, 100, 1, 500);
  const due = await DirectCallSession.find({
    status: 'ringing',
    ringExpiresAt: { $lte: now },
  })
    .select('_id callId version')
    .sort({ ringExpiresAt: 1, _id: 1 })
    .limit(safeLimit)
    .lean();
  let expired = 0;
  const expiredCalls = [];
  for (const item of due) {
    try {
      const expiredCall = await runTransactionWithRetry(async session => {
        const call = await DirectCallSession.findOne({
          _id: item._id,
          version: item.version,
          status: 'ringing',
          ringExpiresAt: { $lte: now },
        })
          .select(
            '+initiatedByDeviceHash +acceptedByDeviceHash +endedBy +endedByDeviceHash +deletedBy'
          )
          .session(session);
        if (!call) return null;
        const updated = await transitionToTerminal({
          call,
          expectedVersion: call.version,
          status: 'missed',
          reason: 'ring_timeout',
          allowedStatuses: ['ringing'],
          receiverLegState: 'timed_out',
          now,
          session,
        });
        return serializeCallSession(updated);
      });
      if (expiredCall) {
        expired += 1;
        expiredCalls.push(expiredCall);
      }
    } catch (error) {
      if (error?.code !== 'CALL_VERSION_CONFLICT') throw error;
    }
  }
  return { inspected: due.length, expired, expiredCalls };
};

const getDirectCallForParticipant = async ({ callId, userId }) => {
  assertFeatureEnabled();
  const user = toObjectId(userId, 'user');
  const call = await DirectCallSession.findOne({
    callId: String(callId || '').trim().toLowerCase(),
    deletedBy: { $ne: user },
    $or: [{ caller: user }, { receiver: user }],
  }).lean();
  if (!call) throw commandError(404, 'Call session not found', 'CALL_NOT_FOUND');
  return serializeCallSession(call);
};

const authorizeDirectCallSignaling = async ({
  callId,
  userId,
  deviceIdHash,
  allowedStatuses = ['connecting', 'active', 'reconnecting'],
  requiredRole = null,
}) => {
  assertFeatureEnabled();
  const user = toObjectId(userId, 'user');
  const safeDeviceHash = normalizeDeviceHash(deviceIdHash);
  const call = await DirectCallSession.findOne({
    callId: String(callId || '').trim().toLowerCase(),
    status: { $in: allowedStatuses },
    $or: [{ caller: user }, { receiver: user }],
  }).select(
    '+initiatedByDeviceHash +acceptedByDeviceHash +endedBy +endedByDeviceHash +deletedBy'
  );
  if (!call) throw commandError(404, 'Active call session not found', 'CALL_NOT_FOUND');
  const actorRole = actorRoleFor(call, user);
  if (requiredRole && actorRole !== requiredRole) {
    throw commandError(403, `${requiredRole} signaling required`, 'CALL_SIGNAL_ROLE_REQUIRED');
  }
  if (
    (actorRole === 'caller' && call.initiatedByDeviceHash !== safeDeviceHash)
    || (actorRole === 'receiver' && call.acceptedByDeviceHash !== safeDeviceHash)
  ) {
    throw commandError(
      403,
      'This device is not authorized for call signaling',
      'CALL_SIGNAL_DEVICE_REQUIRED'
    );
  }
  return serializeCallSession(call);
};

const listDirectCallDeviceState = async ({
  userId,
  deviceIdHash,
  limit = 20,
}) => {
  assertFeatureEnabled();
  const user = toObjectId(userId, 'user');
  const safeDeviceHash = normalizeDeviceHash(deviceIdHash);
  const pageLimit = boundedInteger(limit, 20, 1, 20);
  const legs = await DirectCallLeg.find({
    user,
    deviceIdHash: safeDeviceHash,
    state: { $in: ['originated', 'ringing', 'accepted'] },
  })
    .select('+deviceIdHash')
    .sort({ updatedAt: -1, _id: -1 })
    .limit(pageLimit)
    .lean();
  if (!legs.length) return { calls: [] };
  const calls = await DirectCallSession.find({
    _id: { $in: legs.map(leg => leg.callSession) },
    status: { $in: ACTIVE_STATUSES },
  })
    .select(
      '+initiatedByDeviceHash +acceptedByDeviceHash +endedBy +endedByDeviceHash +deletedBy'
    )
    .lean();
  const callsById = new Map(calls.map(call => [String(call._id), call]));
  return {
    calls: legs.flatMap(leg => {
      const call = callsById.get(String(leg.callSession));
      if (!call) return [];
      if (
        (leg.role === 'caller' && call.initiatedByDeviceHash !== safeDeviceHash)
        || (
          leg.role === 'receiver'
          && leg.state === 'accepted'
          && call.acceptedByDeviceHash !== safeDeviceHash
        )
      ) {
        return [];
      }
      return [{
        ...serializeCallSession(call),
        deviceRole: leg.role,
        deviceLegState: leg.state,
      }];
    }),
  };
};

const removeUserDirectCallData = async ({ userId }) => {
  const user = toObjectId(userId, 'user');
  const sessions = await DirectCallSession.find({
    $or: [{ caller: user }, { receiver: user }],
  }).select('_id').lean();
  const sessionIds = sessions.map(item => item._id);
  if (!sessionIds.length) {
    return {
      sessions: 0,
      legs: 0,
      leases: 0,
      transitions: 0,
      reports: 0,
      diagnostics: 0,
    };
  }
  const [
    legs,
    leases,
    transitions,
    reports,
    diagnostics,
    removedSessions,
  ] = await Promise.all([
    DirectCallLeg.deleteMany({ callSession: { $in: sessionIds } }),
    DirectCallParticipantLease.deleteMany({ callSession: { $in: sessionIds } }),
    DirectCallTransition.deleteMany({ callSession: { $in: sessionIds } }),
    DirectCallReport.deleteMany({ callSession: { $in: sessionIds } }),
    DirectCallDiagnosticSubmission.deleteMany({ callSession: { $in: sessionIds } }),
    DirectCallSession.deleteMany({ _id: { $in: sessionIds } }),
  ]);
  return {
    sessions: removedSessions.deletedCount || 0,
    legs: legs.deletedCount || 0,
    leases: leases.deletedCount || 0,
    transitions: transitions.deletedCount || 0,
    reports: reports.deletedCount || 0,
    diagnostics: diagnostics.deletedCount || 0,
  };
};

module.exports = {
  ACTIVE_STATUSES,
  TERMINAL_STATUSES,
  acceptDirectCall,
  authorizeDirectCallSignaling,
  beginDirectCallReconnect,
  cancelDirectCall,
  endDirectCall,
  expireDueDirectCalls,
  featureEnabled,
  getDirectCallForParticipant,
  initiateDirectCall,
  listDirectCallDeviceState,
  normalizeDeviceHash,
  rejectDirectCall,
  removeUserDirectCallData,
  serializeCallSession,
  setConnectedDirectCall,
};
