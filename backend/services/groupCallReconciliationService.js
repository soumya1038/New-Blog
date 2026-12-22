const crypto = require('crypto');
const { RoomServiceClient } = require('livekit-server-sdk');
const ConversationMember = require('../models/ConversationMember');
const GroupCallAccessGrant = require('../models/GroupCallAccessGrant');
const GroupCallParticipant = require('../models/GroupCallParticipant');
const GroupCallProviderCommand = require('../models/GroupCallProviderCommand');
const GroupCallReconciliationState = require('../models/GroupCallReconciliationState');
const GroupCallRoom = require('../models/GroupCallRoom');
const { isChatPhase6FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  runGroupMembershipTransaction,
} = require('./groupMembershipFoundationService');
const {
  enqueueGroupCallProviderCommand,
} = require('./groupCallProviderCommandService');
const {
  transitionVoiceChatInvitations,
} = require('./groupCallInvitationService');
const {
  recordingBlocksNewParticipant,
  stopOrCancelRoomRecording,
} = require('./groupCallRecordingService');

const boundedInteger = (value, fallback, min, max) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
};
const intervalMs = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_RECONCILIATION_INTERVAL_MS,
  30000,
  5000,
  3600000
);
const leaseMs = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_RECONCILIATION_LEASE_MS,
  300000,
  30000,
  3600000
);
const roomLimit = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_RECONCILIATION_ROOM_LIMIT,
  100,
  1,
  1000
);
const participantLimit = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_RECONCILIATION_PARTICIPANT_LIMIT,
  10000,
  2,
  10000
);
const repairLimit = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_RECONCILIATION_REPAIR_LIMIT,
  500,
  1,
  5000
);
const missingRoomGraceSeconds = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_RECONCILIATION_MISSING_ROOM_GRACE_SECONDS,
  60,
  10,
  3600
);
const joiningGraceSeconds = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_RECONCILIATION_JOINING_GRACE_SECONDS,
  60,
  10,
  3600
);
const retentionReviewDays = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_RETENTION_REVIEW_DAYS,
  365,
  1,
  3650
);
const plusDays = (date, days) => new Date(date.getTime() + days * 86400000);
const plusMilliseconds = (date, amount) => new Date(date.getTime() + amount);
const safeErrorCode = error => String(
  error?.code || error?.name || 'GROUP_CALL_RECONCILIATION_FAILED'
).replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 120);
const reconciliationError = (message, code) => Object.assign(
  new Error(message),
  { statusCode: 500, code }
);
const requireFeature = () => (
  isChatPhase6FeatureEnabled('groupCallFoundation')
  && isChatPhase6FeatureEnabled('providerReconciliation')
);
const normalizeReconciliationKey = value => {
  const normalized = String(value || 'livekit').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,119}$/.test(normalized)) {
    throw reconciliationError(
      'Invalid group-call reconciliation key',
      'GROUP_CALL_RECONCILIATION_KEY_INVALID'
    );
  }
  return normalized;
};
const providerHttpUrl = () => String(process.env.LIVEKIT_WS_URL || '')
  .trim()
  .replace(/^wss:/i, 'https:')
  .replace(/^ws:/i, 'http:');
const createProviderClient = () => {
  const host = providerHttpUrl();
  const apiKey = String(process.env.LIVEKIT_API_KEY || '').trim();
  const apiSecret = String(process.env.LIVEKIT_API_SECRET || '').trim();
  if (!/^https?:\/\//i.test(host) || !apiKey || !apiSecret) {
    throw reconciliationError(
      'LiveKit reconciliation is not configured',
      'LIVEKIT_NOT_CONFIGURED'
    );
  }
  return new RoomServiceClient(host, apiKey, apiSecret);
};
const emptyResult = () => ({
  providerContacted: false,
  roomsScanned: 0,
  providerRoomsObserved: 0,
  missingRoomsDeferred: 0,
  roomsEnded: 0,
  participantRowsScanned: 0,
  providerParticipantsObserved: 0,
  participantsActivated: 0,
  participantsLeft: 0,
  participantsRemoved: 0,
  providerParticipantsRemoved: 0,
  providerCommandsEnqueued: 0,
  roomCountsRepaired: 0,
});
const addResult = (target, source) => {
  for (const [key, value] of Object.entries(source || {})) {
    if (key === 'providerContacted') {
      target.providerContacted ||= value === true;
    } else if (Object.hasOwn(target, key)) {
      target[key] += Number(value) || 0;
    }
  }
};

const claimGroupCallReconciliation = async ({
  reconciliationKey = 'livekit',
  now = new Date(),
} = {}) => {
  const safeKey = normalizeReconciliationKey(reconciliationKey);
  const leaseToken = crypto.randomUUID();
  const runId = crypto.randomUUID();
  try {
    await GroupCallReconciliationState.updateOne(
      { reconciliationKey: safeKey },
      {
        $setOnInsert: {
          reconciliationKey: safeKey,
          retentionReviewAt: plusDays(now, retentionReviewDays()),
        },
      },
      {
        upsert: true,
        setDefaultsOnInsert: true,
      }
    );
  } catch (error) {
    if (error?.code !== 11000) throw error;
  }
  return GroupCallReconciliationState.findOneAndUpdate(
    {
      reconciliationKey: safeKey,
      $or: [
        { status: { $ne: 'running' } },
        { leaseUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        status: 'running',
        leaseUntil: plusMilliseconds(now, leaseMs()),
        leaseToken,
        lastRunId: runId,
        lastStartedAt: now,
        lastErrorCode: '',
      },
    },
    {
      returnDocument: 'after',
    }
  ).select('+leaseToken');
};

const renewGroupCallReconciliationLease = async ({
  state,
  now = new Date(),
}) => {
  const result = await GroupCallReconciliationState.updateOne(
    {
      _id: state._id,
      status: 'running',
      leaseToken: state.leaseToken,
      lastRunId: state.lastRunId,
    },
    {
      $set: {
        leaseUntil: plusMilliseconds(now, leaseMs()),
      },
    }
  );
  if (result.modifiedCount !== 1) {
    throw reconciliationError(
      'Group-call reconciliation lease was lost',
      'GROUP_CALL_RECONCILIATION_LEASE_LOST'
    );
  }
};

const completeGroupCallReconciliation = async ({
  state,
  result,
  error = null,
  completedAt = new Date(),
}) => {
  const succeeded = !error;
  const update = {
    status: succeeded ? 'succeeded' : 'failed',
    leaseUntil: null,
    leaseToken: '',
    lastCompletedAt: completedAt,
    lastErrorCode: succeeded ? '' : safeErrorCode(error),
    lastResult: result,
  };
  if (succeeded) update.lastSuccessfulAt = completedAt;
  if (result.providerContacted) update.lastProviderContactAt = completedAt;
  const persisted = await GroupCallReconciliationState.findOneAndUpdate(
    {
      _id: state._id,
      status: 'running',
      leaseToken: state.leaseToken,
      lastRunId: state.lastRunId,
    },
    { $set: update },
    { returnDocument: 'after' }
  );
  if (!persisted) {
    throw reconciliationError(
      'Group-call reconciliation lease was lost',
      'GROUP_CALL_RECONCILIATION_LEASE_LOST'
    );
  }
  return persisted;
};

const endMissingProviderRoom = async ({
  roomId,
  now,
  graceCutoff,
}) => runGroupMembershipTransaction(async session => {
  const room = await GroupCallRoom.findOne({
    _id: roomId,
    status: 'active',
    activeSlot: 'active',
  }).select('+providerRoomName').session(session);
  if (!room) return { roomsEnded: 0, missingRoomsDeferred: 0 };
  if (!room.startedAt || room.startedAt > graceCutoff) {
    return { roomsEnded: 0, missingRoomsDeferred: 1 };
  }
  const durationSeconds = Math.max(
    0,
    Math.floor((now.getTime() - room.startedAt.getTime()) / 1000)
  );
  const ended = await GroupCallRoom.updateOne(
    {
      _id: room._id,
      status: 'active',
      activeSlot: 'active',
      version: room.version,
    },
    {
      $set: {
        status: 'ended',
        activeSlot: null,
        endedAt: now,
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
  if (ended.modifiedCount !== 1) {
    return { roomsEnded: 0, missingRoomsDeferred: 0 };
  }
  await GroupCallParticipant.updateMany(
    {
      callRoom: room._id,
      state: { $in: ['invited', 'joining', 'active'] },
    },
    {
      $set: {
        state: 'left',
        leftAt: now,
        lastProviderEventAt: now,
        lastProviderEventId: 'reconciliation_missing_room',
      },
      $inc: { version: 1 },
    },
    { session }
  );
  await GroupCallAccessGrant.updateMany(
    {
      callRoom: room._id,
      revokedAt: null,
    },
    {
      $set: {
        revokedAt: now,
        revokeReason: 'provider_room_finished',
      },
    },
    { session }
  );
  if (room.mode === 'voice_chat') {
    await transitionVoiceChatInvitations({
      room,
      status: 'expired',
      eventType: 'call.voice_chat.ended',
      session,
      now,
    });
  }
  await stopOrCancelRoomRecording({
    roomId: room._id,
    session,
    now,
  });
  return { roomsEnded: 1, missingRoomsDeferred: 0 };
});

const outstandingRemovalIdentities = async ({
  roomId,
  identities,
  session,
}) => {
  if (!identities.length) return new Set();
  const commands = await GroupCallProviderCommand.find({
    callRoom: roomId,
    type: 'remove_participant',
    providerIdentity: { $in: identities },
    status: { $in: ['pending', 'processing', 'retry', 'dead'] },
  })
    .select('+providerIdentity')
    .session(session)
    .lean();
  return new Set(commands.map(item => item.providerIdentity));
};

const reconcileProviderRoomSnapshot = async ({
  roomId,
  providerIdentities,
  runId,
  now,
}) => runGroupMembershipTransaction(async session => {
  const room = await GroupCallRoom.findOne({
    _id: roomId,
    status: 'active',
    activeSlot: 'active',
  }).select('+providerRoomName').session(session);
  if (!room) return { result: emptyResult(), unknownIdentities: [] };

  const participants = await GroupCallParticipant.find({ callRoom: room._id })
    .select('+providerIdentity +lastProviderEventId')
    .sort({ _id: 1 })
    .limit(participantLimit() + 1)
    .session(session);
  if (participants.length > participantLimit()) {
    throw reconciliationError(
      'Normalized group-call participant scan exceeded its safety limit',
      'GROUP_CALL_RECONCILIATION_PARTICIPANT_LIMIT'
    );
  }

  const providerSet = new Set(providerIdentities);
  const knownByIdentity = new Map(
    participants.map(item => [item.providerIdentity, item])
  );
  const unknownIdentities = providerIdentities.filter(
    identity => !knownByIdentity.has(identity)
  );
  const activeMemberships = await ConversationMember.find({
    conversation: room.conversation,
    user: { $in: participants.map(item => item.user) },
    status: 'active',
  }).select('user').session(session).lean();
  const activeMemberIds = new Set(
    activeMemberships.map(item => String(item.user))
  );
  const joiningIds = participants
    .filter(item => item.state === 'joining' && providerSet.has(item.providerIdentity))
    .map(item => item._id);
  const grants = joiningIds.length
    ? await GroupCallAccessGrant.find({
      callRoom: room._id,
      participant: { $in: joiningIds },
      revokedAt: null,
    }).select('participant').session(session).lean()
    : [];
  const grantedParticipantIds = new Set(
    grants.map(item => String(item.participant))
  );
  const joiningCutoff = new Date(
    now.getTime() - joiningGraceSeconds() * 1000
  );
  const removals = [];
  let changes = 0;
  const result = emptyResult();
  result.participantRowsScanned = participants.length;
  result.providerParticipantsObserved = providerIdentities.length;

  for (const participant of participants) {
    const observed = providerSet.has(participant.providerIdentity);
    const activeMember = activeMemberIds.has(String(participant.user));
    let changed = false;

    if (!activeMember && ['joining', 'active'].includes(participant.state)) {
      participant.state = 'removed';
      participant.leftAt = now;
      participant.handRaisedAt = null;
      participant.lastProviderEventAt = now;
      participant.lastProviderEventId = `reconcile_${runId}`;
      participant.version += 1;
      result.participantsRemoved += 1;
      changed = true;
      await GroupCallAccessGrant.updateMany(
        {
          participant: participant._id,
          revokedAt: null,
        },
        {
          $set: {
            revokedAt: now,
            revokeReason: 'membership_revoked',
          },
        },
        { session }
      );
      if (observed) removals.push(participant);
    } else if (
      observed
      && participant.state === 'joining'
      && recordingBlocksNewParticipant(room)
    ) {
      participant.state = 'removed';
      participant.leftAt = now;
      participant.lastProviderEventAt = now;
      participant.lastProviderEventId = `reconcile_${runId}`;
      participant.version += 1;
      result.participantsRemoved += 1;
      removals.push(participant);
      changed = true;
    } else if (
      observed
      && participant.state === 'joining'
      && grantedParticipantIds.has(String(participant._id))
    ) {
      participant.state = 'active';
      participant.joinedAt = participant.joinedAt || now;
      participant.leftAt = null;
      participant.lastProviderEventAt = now;
      participant.lastProviderEventId = `reconcile_${runId}`;
      participant.version += 1;
      result.participantsActivated += 1;
      changed = true;
    } else if (observed && participant.state === 'joining') {
      participant.state = 'removed';
      participant.leftAt = now;
      participant.lastProviderEventAt = now;
      participant.lastProviderEventId = `reconcile_${runId}`;
      participant.version += 1;
      result.participantsRemoved += 1;
      removals.push(participant);
      changed = true;
    } else if (
      !observed
      && participant.state === 'active'
    ) {
      participant.state = 'left';
      participant.leftAt = now;
      participant.lastProviderEventAt = now;
      participant.lastProviderEventId = `reconcile_${runId}`;
      participant.version += 1;
      result.participantsLeft += 1;
      changed = true;
    } else if (
      !observed
      && participant.state === 'joining'
      && participant.updatedAt <= joiningCutoff
    ) {
      participant.state = 'left';
      participant.leftAt = now;
      participant.lastProviderEventAt = now;
      participant.lastProviderEventId = `reconcile_${runId}`;
      participant.version += 1;
      result.participantsLeft += 1;
      changed = true;
    } else if (
      observed
      && ['left', 'removed', 'declined'].includes(participant.state)
    ) {
      removals.push(participant);
    }

    if (changed) {
      changes += 1;
      await participant.save({ session });
    }
  }

  const repairCount = changes + removals.length + unknownIdentities.length;
  if (repairCount > repairLimit()) {
    throw reconciliationError(
      'Group-call reconciliation drift exceeded its repair safety limit',
      'GROUP_CALL_RECONCILIATION_REPAIR_LIMIT'
    );
  }

  const uniqueRemovals = [...new Map(
    removals.map(item => [item.providerIdentity, item])
  ).values()];
  const alreadyQueued = await outstandingRemovalIdentities({
    roomId: room._id,
    identities: uniqueRemovals.map(item => item.providerIdentity),
    session,
  });
  for (const participant of uniqueRemovals) {
    if (alreadyQueued.has(participant.providerIdentity)) continue;
    await enqueueGroupCallProviderCommand({
      type: 'remove_participant',
      callRoom: room._id,
      participant: participant._id,
      providerRoomName: room.providerRoomName,
      providerIdentity: participant.providerIdentity,
      version: participant.version,
      session,
      now,
    });
    result.providerCommandsEnqueued += 1;
  }

  const activeParticipants = participants.filter(
    item => item.state === 'active'
  );
  const participantCount = activeParticipants.length;
  const listenerCount = activeParticipants.filter(
    item => item.role === 'listener'
  ).length;
  const speakerCount = participantCount - listenerCount;
  if (
    room.participantCount !== participantCount
    || room.listenerCount !== listenerCount
    || room.speakerCount !== speakerCount
  ) {
    await GroupCallRoom.updateOne(
      { _id: room._id, status: 'active', activeSlot: 'active' },
      {
        $set: {
          participantCount,
          listenerCount,
          speakerCount,
        },
      },
      { session }
    );
    result.roomCountsRepaired = 1;
  }

  return { result, unknownIdentities };
});

const normalizeProviderIdentities = participants => {
  if (!Array.isArray(participants)) {
    throw reconciliationError(
      'LiveKit returned an invalid participant snapshot',
      'GROUP_CALL_RECONCILIATION_PROVIDER_RESPONSE_INVALID'
    );
  }
  if (participants.length > participantLimit()) {
    throw reconciliationError(
      'LiveKit participant snapshot exceeded its safety limit',
      'GROUP_CALL_RECONCILIATION_PROVIDER_PARTICIPANT_LIMIT'
    );
  }
  const identities = [];
  const seen = new Set();
  for (const participant of participants) {
    const identity = String(participant?.identity || '');
    if (!identity || identity.length > 255 || /[\0\r\n]/.test(identity)) {
      throw reconciliationError(
        'LiveKit returned an invalid participant identity',
        'GROUP_CALL_RECONCILIATION_PROVIDER_RESPONSE_INVALID'
      );
    }
    if (!seen.has(identity)) {
      seen.add(identity);
      identities.push(identity);
    }
  }
  return identities;
};

const reconcileGroupCallProviderState = async ({
  client = null,
  reconciliationKey = 'livekit',
  now = new Date(),
} = {}) => {
  if (!requireFeature()) {
    return {
      skipped: true,
      reason: 'feature_disabled',
      result: emptyResult(),
    };
  }
  const state = await claimGroupCallReconciliation({
    reconciliationKey,
    now,
  });
  if (!state) {
    return {
      skipped: true,
      reason: 'lease_held',
      result: emptyResult(),
    };
  }
  const result = emptyResult();
  try {
    const rooms = await GroupCallRoom.find({
      status: 'active',
      activeSlot: 'active',
    })
      .select('+providerRoomName')
      .sort({ _id: 1 })
      .limit(roomLimit() + 1)
      .lean();
    if (rooms.length > roomLimit()) {
      throw reconciliationError(
        'Active group-call room scan exceeded its safety limit',
        'GROUP_CALL_RECONCILIATION_ROOM_LIMIT'
      );
    }
    result.roomsScanned = rooms.length;
    if (rooms.length) {
      const provider = client || createProviderClient();
      const providerRooms = await provider.listRooms(
        rooms.map(item => item.providerRoomName)
      );
      result.providerContacted = true;
      if (!Array.isArray(providerRooms)) {
        throw reconciliationError(
          'LiveKit returned an invalid room snapshot',
          'GROUP_CALL_RECONCILIATION_PROVIDER_RESPONSE_INVALID'
        );
      }
      const requestedNames = new Set(rooms.map(item => item.providerRoomName));
      const observedNames = new Set(
        providerRooms
          .map(item => String(item?.name || ''))
          .filter(name => requestedNames.has(name))
      );
      result.providerRoomsObserved = observedNames.size;
      const graceCutoff = new Date(
        now.getTime() - missingRoomGraceSeconds() * 1000
      );

      for (const room of rooms) {
        await renewGroupCallReconciliationLease({ state, now: new Date() });
        if (!observedNames.has(room.providerRoomName)) {
          addResult(result, await endMissingProviderRoom({
            roomId: room._id,
            now,
            graceCutoff,
          }));
          continue;
        }
        const providerParticipants = await provider.listParticipants(
          room.providerRoomName
        );
        const providerIdentities = normalizeProviderIdentities(
          providerParticipants
        );
        const reconciled = await reconcileProviderRoomSnapshot({
          roomId: room._id,
          providerIdentities,
          runId: state.lastRunId,
          now,
        });
        addResult(result, reconciled.result);
        for (const identity of reconciled.unknownIdentities) {
          await provider.removeParticipant(room.providerRoomName, identity);
          result.providerParticipantsRemoved += 1;
        }
      }
    }
    const completed = await completeGroupCallReconciliation({
      state,
      result,
    });
    return {
      skipped: false,
      runId: state.lastRunId,
      result,
      status: completed.status,
    };
  } catch (error) {
    await completeGroupCallReconciliation({
      state,
      result,
      error,
    });
    throw error;
  }
};

const serializeReconciliationState = state => {
  if (!state) return null;
  const value = state.toObject ? state.toObject() : { ...state };
  delete value._id;
  delete value.__v;
  delete value.leaseToken;
  return value;
};

const getGroupCallReconciliationStatus = async ({
  reconciliationKey = 'livekit',
  now = new Date(),
} = {}) => {
  const safeKey = normalizeReconciliationKey(reconciliationKey);
  const state = await GroupCallReconciliationState.findOne({
    reconciliationKey: safeKey,
  }).lean();
  if (!state) {
    return {
      enabled: requireFeature(),
      providerStatus: 'unverified',
      state: null,
    };
  }
  let providerStatus = 'unverified';
  if (state.status === 'running') {
    providerStatus = 'running';
  } else if (state.status === 'failed') {
    providerStatus = 'failed';
  } else if (state.lastProviderContactAt) {
    const staleAfterMs = Math.max(intervalMs() * 3, 120000);
    providerStatus = now.getTime() - state.lastProviderContactAt.getTime() > staleAfterMs
      ? 'stale'
      : 'healthy';
  }
  return {
    enabled: requireFeature(),
    providerStatus,
    state: serializeReconciliationState(state),
  };
};

module.exports = {
  claimGroupCallReconciliation,
  getGroupCallReconciliationStatus,
  reconcileGroupCallProviderState,
  reconcileProviderRoomSnapshot,
  renewGroupCallReconciliationLease,
};
