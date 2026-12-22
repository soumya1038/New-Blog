const crypto = require('crypto');
const {
  EgressClient,
} = require('livekit-server-sdk');
const {
  EgressStatus,
} = require('@livekit/protocol');
const GroupCallRecording = require('../models/GroupCallRecording');
const GroupCallRoom = require('../models/GroupCallRoom');
const { isChatPhase6FeatureEnabled } = require('../utils/chatFeatureFlags');
const { logError } = require('../utils/safeErrorLog');
const {
  runGroupMembershipTransaction,
} = require('../services/groupMembershipFoundationService');
const {
  createRecordingOutboxEvent,
  expirePendingRecordingConsents,
} = require('../services/groupCallRecordingService');
const {
  buildRecordingEgressOutput,
  deleteRecordingObject,
} = require('../services/groupCallRecordingStorageService');

const boundedInteger = (value, fallback, min, max) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
};
const intervalMs = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_RECORDING_WORKER_INTERVAL_MS,
  5000,
  1000,
  60000
);
const leaseMs = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_RECORDING_WORKER_LEASE_MS,
  30000,
  5000,
  300000
);
const batchSize = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_RECORDING_WORKER_BATCH_SIZE,
  20,
  1,
  100
);
const maxAttempts = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_RECORDING_WORKER_MAX_ATTEMPTS,
  12,
  1,
  50
);
const providerHttpUrl = () => String(process.env.LIVEKIT_WS_URL || '')
  .trim()
  .replace(/^wss:/i, 'https:')
  .replace(/^ws:/i, 'http:');
const providerClient = () => new EgressClient(
  providerHttpUrl(),
  process.env.LIVEKIT_API_KEY,
  process.env.LIVEKIT_API_SECRET
);
const featureEnabled = () => (
  isChatPhase6FeatureEnabled('groupCallFoundation')
  && isChatPhase6FeatureEnabled('recording')
);
const workerError = (message, code) => Object.assign(
  new Error(message),
  { code }
);
const safeErrorCode = error => String(
  error?.code || error?.name || 'GROUP_CALL_RECORDING_OPERATION_FAILED'
).replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 120);
const isProviderNotFound = error => (
  Number(error?.status || error?.statusCode) === 404
  || String(error?.code || '').toLowerCase() === 'not_found'
);
const nextRetryAt = (now, attempts) => new Date(
  now.getTime()
  + Math.min(5 * 60 * 1000, 1000 * (2 ** Math.min(8, attempts)))
);
const operationClaims = Object.freeze([
  {
    pending: 'stop_pending',
    processing: 'stop_processing',
    kind: 'stop',
  },
  {
    pending: 'finalizing',
    processing: 'finalizing',
    kind: 'finalize',
  },
  {
    pending: 'start_pending',
    processing: 'start_processing',
    kind: 'start',
  },
  {
    pending: 'delete_pending',
    processing: 'delete_processing',
    kind: 'delete',
  },
]);

const claimNextRecordingOperation = async (now = new Date()) => {
  for (const operation of operationClaims) {
    const claimToken = crypto.randomUUID();
    const recording = await GroupCallRecording.findOneAndUpdate(
      {
        operationNextAttemptAt: { $lte: now },
        operationAttempts: { $lt: maxAttempts() },
        $or: [
          {
            status: operation.pending,
            $or: [
              { operationLeaseUntil: null },
              { operationLeaseUntil: { $lte: now } },
            ],
          },
          {
            status: operation.processing,
            operationLeaseUntil: { $lte: now },
          },
        ],
      },
      {
        $set: {
          status: operation.processing,
          operationKind: operation.kind,
          operationLeaseUntil: new Date(now.getTime() + leaseMs()),
          operationClaimToken: claimToken,
        },
        $inc: { operationAttempts: 1 },
      },
      {
        returnDocument: 'after',
        sort: { operationNextAttemptAt: 1, _id: 1 },
      }
    ).select(
      '+providerEgressId +storageObjectKey +operationClaimToken'
    );
    if (recording) return recording;
  }
  return null;
};

const providerRequestFilepaths = egress => {
  const request = egress?.request?.value || {};
  const outputs = [
    ...(Array.isArray(request.fileOutputs) ? request.fileOutputs : []),
    ...(request.output?.case === 'file' && request.output?.value
      ? [request.output.value]
      : []),
  ];
  return outputs.map(item => String(item?.filepath || '')).filter(Boolean);
};
const egressMatchesRecording = (egress, recording) => (
  String(egress?.roomName || '') === String(recording.providerRoomName || '')
  && providerRequestFilepaths(egress).includes(recording.storageObjectKey)
);
const validateProviderEgressId = value => {
  const egressId = String(value || '').trim();
  if (!egressId || egressId.length > 255 || /[\0\r\n]/.test(egressId)) {
    throw workerError(
      'LiveKit returned an invalid egress identity',
      'GROUP_CALL_RECORDING_EGRESS_RESPONSE_INVALID'
    );
  }
  return egressId;
};
const egressFailed = egress => [
  EgressStatus.EGRESS_FAILED,
  EgressStatus.EGRESS_ABORTED,
  EgressStatus.EGRESS_LIMIT_REACHED,
].includes(egress?.status);
const egressComplete = egress => (
  egress?.status === EgressStatus.EGRESS_COMPLETE
);
const egressOutputConfirmed = (egress, objectKey) => (
  Array.isArray(egress?.fileResults)
  && egress.fileResults.some(item => {
    const filename = String(item?.filename || '');
    const location = String(item?.location || '');
    return filename === objectKey
      || filename.endsWith(`/${objectKey}`)
      || location.endsWith(`/${objectKey}`);
  })
);

const loadRecordingOperationContext = async recording => {
  const room = await GroupCallRoom.findById(recording.callRoom)
    .select('+providerRoomName')
    .lean();
  if (!room) {
    throw workerError(
      'Recording room no longer exists',
      'GROUP_CALL_RECORDING_ROOM_MISSING'
    );
  }
  return {
    ...recording.toObject(),
    providerRoomName: room.providerRoomName,
    callType: room.callType,
    room,
  };
};

const findMatchingProviderEgress = async ({
  context,
  client,
  active,
}) => {
  const egresses = await client.listEgress({
    roomName: context.providerRoomName,
    active,
  });
  if (!Array.isArray(egresses)) {
    throw workerError(
      'LiveKit returned an invalid egress list',
      'GROUP_CALL_RECORDING_EGRESS_RESPONSE_INVALID'
    );
  }
  const matches = egresses.filter(item => (
    egressMatchesRecording(item, context)
  ));
  if (matches.length > 1) {
    throw workerError(
      'Multiple provider recordings matched one recording request',
      'GROUP_CALL_RECORDING_EGRESS_CONFLICT'
    );
  }
  return matches[0] || null;
};

const markRecordingStarted = async ({
  recording,
  egressId,
  now = new Date(),
}) => runGroupMembershipTransaction(async session => {
  const current = await GroupCallRecording.findOne({
    _id: recording._id,
    status: 'start_processing',
    operationClaimToken: recording.operationClaimToken,
  }).select('+operationClaimToken').session(session);
  if (!current) {
    throw workerError(
      'Recording operation claim was lost',
      'GROUP_CALL_RECORDING_CLAIM_LOST'
    );
  }
  const room = await GroupCallRoom.findById(current.callRoom).session(session);
  current.providerEgressId = egressId;
  current.startedAt = current.startedAt || now;
  current.operationLeaseUntil = null;
  current.operationClaimToken = '';
  current.lastErrorCode = '';
  if (
    current.stopRequestedAt
    || !room
    || room.status !== 'active'
    || room.activeSlot !== 'active'
  ) {
    current.status = 'stop_pending';
    current.operationKind = 'stop';
    current.operationAttempts = 0;
    current.operationNextAttemptAt = now;
    current.stopRequestedAt = current.stopRequestedAt || now;
  } else {
    current.status = 'recording';
    current.operationKind = 'none';
    current.operationAttempts = 0;
    current.operationNextAttemptAt = null;
  }
  current.version += 1;
  await current.save({ session });
  if (room) {
    room.recordingStatus = current.status === 'recording'
      ? 'recording'
      : 'stopping';
    room.version += 1;
    await room.save({ session });
    await createRecordingOutboxEvent({
      recording: current,
      room,
      eventType: 'call.recording.started',
      session,
      now,
    });
  }
  return current;
});

const markRecordingStopped = async ({
  recording,
  now = new Date(),
}) => runGroupMembershipTransaction(async session => {
  const current = await GroupCallRecording.findOne({
    _id: recording._id,
    status: { $in: ['stop_processing', 'finalizing'] },
    operationClaimToken: recording.operationClaimToken,
  }).select('+operationClaimToken').session(session);
  if (!current) {
    throw workerError(
      'Recording operation claim was lost',
      'GROUP_CALL_RECORDING_CLAIM_LOST'
    );
  }
  const room = await GroupCallRoom.findById(current.callRoom).session(session);
  current.status = 'stopped';
  current.activeSlot = null;
  current.storageStatus = 'available';
  current.stoppedAt = current.stoppedAt || now;
  current.operationKind = 'none';
  current.operationAttempts = 0;
  current.operationNextAttemptAt = null;
  current.operationLeaseUntil = null;
  current.operationClaimToken = '';
  current.lastErrorCode = '';
  current.version += 1;
  await current.save({ session });
  if (room) {
    room.recordingStatus = 'stopped';
    room.version += 1;
    await room.save({ session });
    await createRecordingOutboxEvent({
      recording: current,
      room,
      eventType: 'call.recording.stopped',
      session,
      now,
    });
  }
  return current;
});

const markRecordingProviderFailed = async ({
  recording,
  errorCode,
  now = new Date(),
}) => runGroupMembershipTransaction(async session => {
  const current = await GroupCallRecording.findOne({
    _id: recording._id,
    status: { $in: ['start_processing', 'stop_processing', 'finalizing'] },
    operationClaimToken: recording.operationClaimToken,
  }).select('+operationClaimToken').session(session);
  if (!current) {
    throw workerError(
      'Recording operation claim was lost',
      'GROUP_CALL_RECORDING_CLAIM_LOST'
    );
  }
  const room = await GroupCallRoom.findById(current.callRoom).session(session);
  current.status = 'failed';
  current.activeSlot = null;
  current.storageStatus = 'failed';
  current.stoppedAt = current.stoppedAt || now;
  current.operationKind = 'none';
  current.operationNextAttemptAt = null;
  current.operationLeaseUntil = null;
  current.operationClaimToken = '';
  current.lastErrorCode = errorCode;
  current.version += 1;
  await current.save({ session });
  if (room) {
    room.recordingStatus = 'failed';
    room.version += 1;
    await room.save({ session });
    await createRecordingOutboxEvent({
      recording: current,
      room,
      eventType: 'call.recording.failed',
      session,
      now,
    });
  }
  return current;
});

const rescheduleFinalization = async ({
  recording,
  now = new Date(),
}) => {
  const result = await GroupCallRecording.updateOne(
    {
      _id: recording._id,
      status: 'finalizing',
      operationClaimToken: recording.operationClaimToken,
    },
    {
      $set: {
        operationKind: 'finalize',
        operationNextAttemptAt: new Date(now.getTime() + 5000),
        operationLeaseUntil: null,
        operationClaimToken: '',
        lastErrorCode: '',
      },
    }
  );
  if (result.modifiedCount !== 1) {
    throw workerError(
      'Recording operation claim was lost',
      'GROUP_CALL_RECORDING_CLAIM_LOST'
    );
  }
};

const queueFinalization = async ({
  recording,
  egressId,
  now = new Date(),
}) => {
  const result = await GroupCallRecording.updateOne(
    {
      _id: recording._id,
      status: 'stop_processing',
      operationClaimToken: recording.operationClaimToken,
    },
    {
      $set: {
        status: 'finalizing',
        providerEgressId: egressId,
        operationKind: 'finalize',
        operationAttempts: 0,
        operationNextAttemptAt: new Date(now.getTime() + 5000),
        operationLeaseUntil: null,
        operationClaimToken: '',
        lastErrorCode: '',
      },
      $inc: { version: 1 },
    }
  );
  if (result.modifiedCount !== 1) {
    throw workerError(
      'Recording operation claim was lost',
      'GROUP_CALL_RECORDING_CLAIM_LOST'
    );
  }
};

const completeRecordingDeletion = async ({
  recording,
  now = new Date(),
}) => runGroupMembershipTransaction(async session => {
  const current = await GroupCallRecording.findOne({
    _id: recording._id,
    status: 'delete_processing',
    operationClaimToken: recording.operationClaimToken,
  }).select('+operationClaimToken').session(session);
  if (!current) {
    throw workerError(
      'Recording operation claim was lost',
      'GROUP_CALL_RECORDING_CLAIM_LOST'
    );
  }
  const room = await GroupCallRoom.findById(current.callRoom).session(session);
  current.status = 'deleted';
  current.storageStatus = 'deleted';
  current.deletedAt = now;
  current.operationKind = 'none';
  current.operationAttempts = 0;
  current.operationNextAttemptAt = null;
  current.operationLeaseUntil = null;
  current.operationClaimToken = '';
  current.lastErrorCode = '';
  current.version += 1;
  await current.save({ session });
  if (room) {
    if (room.status === 'active' && room.recordingStatus === 'stopped') {
      room.recordingStatus = 'disabled';
      room.version += 1;
      await room.save({ session });
    }
    await createRecordingOutboxEvent({
      recording: current,
      room,
      eventType: 'call.recording.deleted',
      session,
      now,
    });
  }
  return current;
});

const executeStartOperation = async ({
  recording,
  client,
  now = new Date(),
}) => {
  const context = await loadRecordingOperationContext(recording);
  let egress = await findMatchingProviderEgress({
    context,
    client,
    active: true,
  });
  if (!egress) {
    const { output, options } = buildRecordingEgressOutput({
      objectKey: context.storageObjectKey,
      audioOnly: context.callType === 'audio',
    });
    egress = await client.startRoomCompositeEgress(
      context.providerRoomName,
      output,
      options
    );
  }
  if (egressFailed(egress)) {
    await markRecordingProviderFailed({
      recording,
      errorCode: 'GROUP_CALL_RECORDING_EGRESS_START_FAILED',
      now,
    });
    return;
  }
  await markRecordingStarted({
    recording,
    egressId: validateProviderEgressId(egress?.egressId),
    now,
  });
};

const executeStopOperation = async ({
  recording,
  client,
  now = new Date(),
}) => {
  const context = await loadRecordingOperationContext(recording);
  let egressId = String(context.providerEgressId || '').trim();
  if (!egressId) {
    const existing = await findMatchingProviderEgress({
      context,
      client,
      active: false,
    });
    if (!existing) {
      throw workerError(
        'Provider recording could not be located',
        'GROUP_CALL_RECORDING_EGRESS_NOT_FOUND'
      );
    }
    egressId = validateProviderEgressId(existing.egressId);
    if (egressComplete(existing)) {
      if (!egressOutputConfirmed(existing, context.storageObjectKey)) {
        throw workerError(
          'Provider recording output is not confirmed',
          'GROUP_CALL_RECORDING_OUTPUT_UNCONFIRMED'
        );
      }
      await markRecordingStopped({ recording, now });
      return;
    }
  }
  let stopped;
  try {
    stopped = await client.stopEgress(egressId);
  } catch (error) {
    if (!isProviderNotFound(error)) throw error;
    const existing = await findMatchingProviderEgress({
      context,
      client,
      active: false,
    });
    if (!existing) throw error;
    stopped = existing;
  }
  if (egressFailed(stopped)) {
    await markRecordingProviderFailed({
      recording,
      errorCode: 'GROUP_CALL_RECORDING_EGRESS_STOP_FAILED',
      now,
    });
    return;
  }
  if (egressComplete(stopped)) {
    if (!egressOutputConfirmed(stopped, context.storageObjectKey)) {
      throw workerError(
        'Provider recording output is not confirmed',
        'GROUP_CALL_RECORDING_OUTPUT_UNCONFIRMED'
      );
    }
    await markRecordingStopped({ recording, now });
    return;
  }
  await queueFinalization({ recording, egressId, now });
};

const executeFinalizeOperation = async ({
  recording,
  client,
  now = new Date(),
}) => {
  const context = await loadRecordingOperationContext(recording);
  const egressId = validateProviderEgressId(context.providerEgressId);
  const egresses = await client.listEgress({ egressId });
  const egress = Array.isArray(egresses)
    ? egresses.find(item => String(item?.egressId) === egressId)
    : null;
  if (!egress) {
    throw workerError(
      'Provider recording finalization is unavailable',
      'GROUP_CALL_RECORDING_EGRESS_NOT_FOUND'
    );
  }
  if (egressFailed(egress)) {
    await markRecordingProviderFailed({
      recording,
      errorCode: 'GROUP_CALL_RECORDING_EGRESS_FINALIZE_FAILED',
      now,
    });
    return;
  }
  if (!egressComplete(egress)) {
    await rescheduleFinalization({ recording, now });
    return;
  }
  if (!egressOutputConfirmed(egress, context.storageObjectKey)) {
    throw workerError(
      'Provider recording output is not confirmed',
      'GROUP_CALL_RECORDING_OUTPUT_UNCONFIRMED'
    );
  }
  await markRecordingStopped({ recording, now });
};

const executeDeleteOperation = async ({
  recording,
  fetchImpl,
  now = new Date(),
}) => {
  await deleteRecordingObject({
    objectKey: recording.storageObjectKey,
    fetchImpl,
    now,
  });
  await completeRecordingDeletion({ recording, now });
};

const failRecordingOperation = async ({
  recording,
  error,
  now = new Date(),
}) => {
  const dead = recording.operationAttempts >= maxAttempts();
  const retryStatus = {
    start: 'start_pending',
    stop: 'stop_pending',
    finalize: 'finalizing',
    delete: 'delete_pending',
  }[recording.operationKind];
  if (!retryStatus) {
    throw workerError(
      'Recording operation state is invalid',
      'GROUP_CALL_RECORDING_OPERATION_INVALID'
    );
  }
  if (dead) {
    const updated = await GroupCallRecording.findOneAndUpdate(
      {
        _id: recording._id,
        operationClaimToken: recording.operationClaimToken,
      },
      {
        $set: {
          status: 'failed',
          activeSlot: ['stop', 'finalize'].includes(recording.operationKind)
            ? 'active'
            : null,
          storageStatus: recording.operationKind === 'delete'
            ? 'failed'
            : recording.storageStatus,
          operationKind: 'none',
          operationNextAttemptAt: null,
          operationLeaseUntil: null,
          operationClaimToken: '',
          lastErrorCode: safeErrorCode(error),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after' }
    );
    if (!updated) {
      throw workerError(
        'Recording operation claim was lost',
        'GROUP_CALL_RECORDING_CLAIM_LOST'
      );
    }
    await GroupCallRoom.updateOne(
      { _id: recording.callRoom },
      {
        $set: { recordingStatus: 'failed' },
        $inc: { version: 1 },
      }
    );
    return { dead: true };
  }
  const result = await GroupCallRecording.updateOne(
    {
      _id: recording._id,
      operationClaimToken: recording.operationClaimToken,
    },
    {
      $set: {
        status: retryStatus,
        operationNextAttemptAt: nextRetryAt(now, recording.operationAttempts),
        operationLeaseUntil: null,
        operationClaimToken: '',
        lastErrorCode: safeErrorCode(error),
      },
    }
  );
  if (result.modifiedCount !== 1) {
    throw workerError(
      'Recording operation claim was lost',
      'GROUP_CALL_RECORDING_CLAIM_LOST'
    );
  }
  return { dead: false };
};

const processGroupCallRecordingBatch = async ({
  client = null,
  fetchImpl = global.fetch,
  limit = batchSize(),
} = {}) => {
  if (!featureEnabled()) {
    return {
      skipped: true,
      processed: 0,
      completed: 0,
      retried: 0,
      dead: 0,
      expiredConsents: 0,
    };
  }
  const expired = await expirePendingRecordingConsents({ limit });
  let processed = 0;
  let completed = 0;
  let retried = 0;
  let dead = 0;
  const egressClient = client || providerClient();
  while (processed < limit) {
    const recording = await claimNextRecordingOperation();
    if (!recording) break;
    processed += 1;
    try {
      if (recording.operationKind === 'start') {
        await executeStartOperation({
          recording,
          client: egressClient,
        });
      } else if (recording.operationKind === 'stop') {
        await executeStopOperation({
          recording,
          client: egressClient,
        });
      } else if (recording.operationKind === 'finalize') {
        await executeFinalizeOperation({
          recording,
          client: egressClient,
        });
      } else if (recording.operationKind === 'delete') {
        await executeDeleteOperation({ recording, fetchImpl });
      } else {
        throw workerError(
          'Unsupported recording operation',
          'GROUP_CALL_RECORDING_OPERATION_INVALID'
        );
      }
      completed += 1;
    } catch (error) {
      const failed = await failRecordingOperation({ recording, error });
      if (failed.dead) dead += 1;
      else retried += 1;
    }
  }
  return {
    skipped: false,
    processed,
    completed,
    retried,
    dead,
    expiredConsents: expired.expired,
  };
};

let timer = null;
let running = false;
const startGroupCallRecordingWorker = () => {
  if (timer || !featureEnabled()) return timer;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await processGroupCallRecordingBatch();
    } finally {
      running = false;
    }
  };
  tick().catch(error => logError(
    '[group-call-recording] Startup batch failed:',
    error
  ));
  timer = setInterval(() => {
    tick().catch(error => logError(
      '[group-call-recording] Batch failed:',
      error
    ));
  }, intervalMs());
  timer.unref?.();
  return timer;
};

const stopGroupCallRecordingWorker = () => {
  if (timer) clearInterval(timer);
  timer = null;
  running = false;
};

module.exports = {
  claimNextRecordingOperation,
  egressMatchesRecording,
  processGroupCallRecordingBatch,
  startGroupCallRecordingWorker,
  stopGroupCallRecordingWorker,
};
