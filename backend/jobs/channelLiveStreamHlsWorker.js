const crypto = require('crypto');
const { EgressClient } = require('livekit-server-sdk');
const { EgressStatus } = require('@livekit/protocol');
const ChannelLiveStream = require('../models/ChannelLiveStream');
const { isChatPhase6FeatureEnabled } = require('../utils/chatFeatureFlags');
const { logError } = require('../utils/safeErrorLog');
const { runChannelTransaction } = require('../services/channelFoundationService');
const {
  createLiveStreamOutboxEvent,
} = require('../services/channelLiveStreamService');
const {
  buildLiveStreamHlsEgressOutput,
} = require('../services/channelLiveStreamHlsService');
const {
  enqueueChannelLiveStreamProviderCommand,
} = require('../services/channelLiveStreamProviderCommandService');

const boundedInteger = (value, fallback, min, max) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
};
const intervalMs = () => boundedInteger(
  process.env.CHAT_LIVE_STREAM_HLS_WORKER_INTERVAL_MS,
  5000,
  1000,
  60000
);
const leaseMs = () => boundedInteger(
  process.env.CHAT_LIVE_STREAM_HLS_WORKER_LEASE_MS,
  30000,
  5000,
  300000
);
const batchSize = () => boundedInteger(
  process.env.CHAT_LIVE_STREAM_HLS_WORKER_BATCH_SIZE,
  20,
  1,
  100
);
const maxAttempts = () => boundedInteger(
  process.env.CHAT_LIVE_STREAM_HLS_WORKER_MAX_ATTEMPTS,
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
  isChatPhase6FeatureEnabled('liveStream')
  && isChatPhase6FeatureEnabled('liveStreamHls')
);
const workerError = (message, code) => Object.assign(
  new Error(message),
  { code }
);
const safeErrorCode = error => String(
  error?.code || error?.name || 'CHANNEL_LIVE_STREAM_HLS_OPERATION_FAILED'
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
  { pending: 'stop_pending', processing: 'stop_processing', kind: 'stop' },
  { pending: 'finalizing', processing: 'finalizing', kind: 'finalize' },
  { pending: 'start_pending', processing: 'start_processing', kind: 'start' },
]);

const claimNextChannelLiveStreamHlsOperation = async (now = new Date()) => {
  for (const operation of operationClaims) {
    const claimToken = crypto.randomUUID();
    const stream = await ChannelLiveStream.findOneAndUpdate(
      {
        deliveryMode: 'broadcast_hls',
        operationNextAttemptAt: { $lte: now },
        operationAttempts: { $lt: maxAttempts() },
        $or: [
          {
            hlsStatus: operation.pending,
            $or: [
              { operationLeaseUntil: null },
              { operationLeaseUntil: { $lte: now } },
            ],
          },
          {
            hlsStatus: operation.processing,
            operationLeaseUntil: { $lte: now },
          },
        ],
      },
      {
        $set: {
          hlsStatus: operation.processing,
          operationLeaseUntil: new Date(now.getTime() + leaseMs()),
          operationClaimToken: claimToken,
        },
        $inc: { operationAttempts: 1 },
      },
      { returnDocument: 'after', sort: { operationNextAttemptAt: 1, _id: 1 } }
    ).select(
      '+providerRoomName +providerEgressId +hlsPlaylistObjectKey '
      + '+hlsLivePlaylistObjectKey +hlsSegmentPrefix +operationClaimToken'
    );
    if (stream) return { stream, kind: operation.kind };
  }
  return null;
};

const providerRequestSegments = egress => {
  const request = egress?.request?.value || {};
  return [
    ...(Array.isArray(request.segmentOutputs) ? request.segmentOutputs : []),
    ...(request.output?.case === 'segments' && request.output?.value
      ? [request.output.value]
      : []),
  ];
};
const egressMatchesStream = (egress, stream) => (
  String(egress?.roomName || '') === String(stream.providerRoomName || '')
  && providerRequestSegments(egress).some(segment => (
    String(segment?.playlistName || '') === stream.hlsPlaylistObjectKey
    && String(segment?.livePlaylistName || '') === stream.hlsLivePlaylistObjectKey
    && String(segment?.filenamePrefix || '') === stream.hlsSegmentPrefix
  ))
);
const validateProviderEgressId = value => {
  const egressId = String(value || '').trim();
  if (!egressId || egressId.length > 255 || /[\0\r\n]/.test(egressId)) {
    throw workerError(
      'LiveKit returned an invalid HLS egress identity',
      'CHANNEL_LIVE_STREAM_HLS_EGRESS_RESPONSE_INVALID'
    );
  }
  return egressId;
};
const egressFailed = egress => [
  EgressStatus.EGRESS_FAILED,
  EgressStatus.EGRESS_ABORTED,
  EgressStatus.EGRESS_LIMIT_REACHED,
].includes(egress?.status);
const egressComplete = egress => egress?.status === EgressStatus.EGRESS_COMPLETE;
const egressOutputConfirmed = (egress, stream) => (
  Array.isArray(egress?.segmentResults)
  && egress.segmentResults.some(item => {
    const playlistName = String(item?.playlistName || '');
    const livePlaylistName = String(item?.livePlaylistName || '');
    const playlistLocation = String(item?.playlistLocation || '');
    return (
      playlistName === stream.hlsPlaylistObjectKey
      || livePlaylistName === stream.hlsLivePlaylistObjectKey
      || playlistLocation.endsWith(`/${stream.hlsPlaylistObjectKey}`)
    );
  })
);
const findMatchingProviderEgress = async ({ stream, client, active }) => {
  const egresses = await client.listEgress({
    roomName: stream.providerRoomName,
    active,
  });
  if (!Array.isArray(egresses)) {
    throw workerError(
      'LiveKit returned an invalid HLS egress list',
      'CHANNEL_LIVE_STREAM_HLS_EGRESS_RESPONSE_INVALID'
    );
  }
  const matches = egresses.filter(item => egressMatchesStream(item, stream));
  if (matches.length > 1) {
    throw workerError(
      'Multiple provider egresses matched one live stream',
      'CHANNEL_LIVE_STREAM_HLS_EGRESS_CONFLICT'
    );
  }
  return matches[0] || null;
};

const markHlsStarted = async ({
  claimed,
  egressId,
  now = new Date(),
}) => runChannelTransaction(async session => {
  const stream = await ChannelLiveStream.findOne({
    _id: claimed._id,
    hlsStatus: 'start_processing',
    operationClaimToken: claimed.operationClaimToken,
  }).select(
    '+providerRoomName +providerEgressId +hlsPlaylistObjectKey '
    + '+hlsLivePlaylistObjectKey +hlsSegmentPrefix +operationClaimToken'
  ).session(session);
  if (!stream) {
    throw workerError(
      'HLS operation claim was lost',
      'CHANNEL_LIVE_STREAM_HLS_CLAIM_LOST'
    );
  }
  stream.providerEgressId = egressId;
  stream.operationLeaseUntil = null;
  stream.operationClaimToken = '';
  stream.operationAttempts = 0;
  stream.operationNextAttemptAt = null;
  stream.lastErrorCode = '';
  if (stream.status === 'ending') {
    stream.hlsStatus = 'stop_pending';
    stream.operationNextAttemptAt = now;
  } else {
    stream.hlsStatus = 'live';
    stream.status = 'active';
    stream.startedAt = stream.startedAt || now;
  }
  stream.version += 1;
  await stream.save({ session });
  await createLiveStreamOutboxEvent({
    stream,
    eventType: stream.status === 'active'
      ? 'channel.live_stream.live'
      : 'channel.live_stream.ending',
    session,
    now,
  });
  return stream;
});

const completeHlsStop = async ({
  claimed,
  now = new Date(),
}) => runChannelTransaction(async session => {
  const stream = await ChannelLiveStream.findOne({
    _id: claimed._id,
    hlsStatus: { $in: ['stop_processing', 'finalizing'] },
    operationClaimToken: claimed.operationClaimToken,
  }).select(
    '+providerRoomName +providerEgressId +hlsPlaylistObjectKey '
    + '+hlsLivePlaylistObjectKey +hlsSegmentPrefix +operationClaimToken'
  ).session(session);
  if (!stream) {
    throw workerError(
      'HLS operation claim was lost',
      'CHANNEL_LIVE_STREAM_HLS_CLAIM_LOST'
    );
  }
  stream.hlsStatus = 'stopped';
  stream.status = 'ended';
  stream.activeSlot = null;
  stream.endedAt = stream.endedAt || now;
  stream.durationSeconds = stream.startedAt
    ? Math.max(0, Math.floor((stream.endedAt.getTime() - stream.startedAt.getTime()) / 1000))
    : 0;
  stream.operationAttempts = 0;
  stream.operationNextAttemptAt = null;
  stream.operationLeaseUntil = null;
  stream.operationClaimToken = '';
  stream.lastErrorCode = '';
  stream.version += 1;
  await stream.save({ session });
  await enqueueChannelLiveStreamProviderCommand({
    type: 'end_room',
    liveStream: stream._id,
    providerRoomName: stream.providerRoomName,
    version: stream.version,
    session,
    now,
  });
  await createLiveStreamOutboxEvent({
    stream,
    eventType: 'channel.live_stream.ended',
    session,
    now,
  });
  return stream;
});

const markHlsFailed = async ({
  claimed,
  errorCode,
  now = new Date(),
}) => runChannelTransaction(async session => {
  const stream = await ChannelLiveStream.findOne({
    _id: claimed._id,
    hlsStatus: { $in: ['start_processing', 'stop_processing', 'finalizing'] },
    operationClaimToken: claimed.operationClaimToken,
  }).select('+providerRoomName +operationClaimToken').session(session);
  if (!stream) {
    throw workerError(
      'HLS operation claim was lost',
      'CHANNEL_LIVE_STREAM_HLS_CLAIM_LOST'
    );
  }
  stream.hlsStatus = 'failed';
  stream.status = 'failed';
  stream.activeSlot = null;
  stream.endedAt = stream.endedAt || now;
  stream.endReason = 'failed';
  stream.operationNextAttemptAt = null;
  stream.operationLeaseUntil = null;
  stream.operationClaimToken = '';
  stream.lastErrorCode = errorCode;
  stream.version += 1;
  await stream.save({ session });
  await enqueueChannelLiveStreamProviderCommand({
    type: 'end_room',
    liveStream: stream._id,
    providerRoomName: stream.providerRoomName,
    version: stream.version,
    session,
    now,
  });
  await createLiveStreamOutboxEvent({
    stream,
    eventType: 'channel.live_stream.failed',
    session,
    now,
  });
});

const rescheduleFinalization = async ({ claimed, now = new Date() }) => {
  const result = await ChannelLiveStream.updateOne(
    {
      _id: claimed._id,
      hlsStatus: 'finalizing',
      operationClaimToken: claimed.operationClaimToken,
    },
    {
      $set: {
        operationNextAttemptAt: new Date(now.getTime() + 5000),
        operationLeaseUntil: null,
        operationClaimToken: '',
        lastErrorCode: '',
      },
    }
  );
  if (result.modifiedCount !== 1) {
    throw workerError(
      'HLS operation claim was lost',
      'CHANNEL_LIVE_STREAM_HLS_CLAIM_LOST'
    );
  }
};
const queueFinalization = async ({
  claimed,
  egressId,
  now = new Date(),
}) => {
  const result = await ChannelLiveStream.updateOne(
    {
      _id: claimed._id,
      hlsStatus: 'stop_processing',
      operationClaimToken: claimed.operationClaimToken,
    },
    {
      $set: {
        hlsStatus: 'finalizing',
        providerEgressId: egressId,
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
      'HLS operation claim was lost',
      'CHANNEL_LIVE_STREAM_HLS_CLAIM_LOST'
    );
  }
};

const executeStartOperation = async ({ claimed, client, now = new Date() }) => {
  let egress = await findMatchingProviderEgress({
    stream: claimed,
    client,
    active: true,
  });
  if (!egress) {
    const { output, options } = buildLiveStreamHlsEgressOutput({
      playlistObjectKey: claimed.hlsPlaylistObjectKey,
      livePlaylistObjectKey: claimed.hlsLivePlaylistObjectKey,
      segmentPrefix: claimed.hlsSegmentPrefix,
      audioOnly: claimed.callType === 'audio',
    });
    egress = await client.startRoomCompositeEgress(
      claimed.providerRoomName,
      output,
      options
    );
  }
  if (egressFailed(egress)) {
    await markHlsFailed({
      claimed,
      errorCode: 'CHANNEL_LIVE_STREAM_HLS_START_FAILED',
      now,
    });
    return;
  }
  await markHlsStarted({
    claimed,
    egressId: validateProviderEgressId(egress?.egressId),
    now,
  });
};

const executeStopOperation = async ({ claimed, client, now = new Date() }) => {
  let egressId = String(claimed.providerEgressId || '').trim();
  if (!egressId) {
    const existing = await findMatchingProviderEgress({
      stream: claimed,
      client,
      active: false,
    });
    if (!existing) {
      throw workerError(
        'Provider HLS egress could not be located',
        'CHANNEL_LIVE_STREAM_HLS_EGRESS_NOT_FOUND'
      );
    }
    egressId = validateProviderEgressId(existing.egressId);
    if (egressComplete(existing)) {
      if (!egressOutputConfirmed(existing, claimed)) {
        throw workerError(
          'Provider HLS output is not confirmed',
          'CHANNEL_LIVE_STREAM_HLS_OUTPUT_UNCONFIRMED'
        );
      }
      await completeHlsStop({ claimed, now });
      return;
    }
  }
  let stopped;
  try {
    stopped = await client.stopEgress(egressId);
  } catch (error) {
    if (!isProviderNotFound(error)) throw error;
    const existing = await findMatchingProviderEgress({
      stream: claimed,
      client,
      active: false,
    });
    if (!existing) throw error;
    stopped = existing;
  }
  if (egressFailed(stopped)) {
    await markHlsFailed({
      claimed,
      errorCode: 'CHANNEL_LIVE_STREAM_HLS_STOP_FAILED',
      now,
    });
    return;
  }
  if (egressComplete(stopped)) {
    if (!egressOutputConfirmed(stopped, claimed)) {
      throw workerError(
        'Provider HLS output is not confirmed',
        'CHANNEL_LIVE_STREAM_HLS_OUTPUT_UNCONFIRMED'
      );
    }
    await completeHlsStop({ claimed, now });
    return;
  }
  await queueFinalization({ claimed, egressId, now });
};

const executeFinalizeOperation = async ({
  claimed,
  client,
  now = new Date(),
}) => {
  const egressId = validateProviderEgressId(claimed.providerEgressId);
  const egresses = await client.listEgress({ egressId });
  const egress = Array.isArray(egresses)
    ? egresses.find(item => String(item?.egressId) === egressId)
    : null;
  if (!egress) {
    throw workerError(
      'Provider HLS finalization is unavailable',
      'CHANNEL_LIVE_STREAM_HLS_EGRESS_NOT_FOUND'
    );
  }
  if (egressFailed(egress)) {
    await markHlsFailed({
      claimed,
      errorCode: 'CHANNEL_LIVE_STREAM_HLS_FINALIZE_FAILED',
      now,
    });
    return;
  }
  if (!egressComplete(egress)) {
    await rescheduleFinalization({ claimed, now });
    return;
  }
  if (!egressOutputConfirmed(egress, claimed)) {
    throw workerError(
      'Provider HLS output is not confirmed',
      'CHANNEL_LIVE_STREAM_HLS_OUTPUT_UNCONFIRMED'
    );
  }
  await completeHlsStop({ claimed, now });
};

const failOperation = async ({ claimed, error, now = new Date() }) => {
  const dead = claimed.operationAttempts >= maxAttempts();
  if (dead) {
    await markHlsFailed({
      claimed,
      errorCode: safeErrorCode(error),
      now,
    });
    return 'dead';
  }
  const result = await ChannelLiveStream.updateOne(
    {
      _id: claimed._id,
      hlsStatus: { $in: ['start_processing', 'stop_processing', 'finalizing'] },
      operationClaimToken: claimed.operationClaimToken,
    },
    {
      $set: {
        hlsStatus: claimed.hlsStatus === 'start_processing'
          ? 'start_pending'
          : claimed.hlsStatus === 'stop_processing'
            ? 'stop_pending'
            : 'finalizing',
        operationNextAttemptAt: nextRetryAt(now, claimed.operationAttempts),
        operationLeaseUntil: null,
        operationClaimToken: '',
        lastErrorCode: safeErrorCode(error),
      },
    }
  );
  if (result.modifiedCount !== 1) {
    throw workerError(
      'HLS operation claim was lost',
      'CHANNEL_LIVE_STREAM_HLS_CLAIM_LOST'
    );
  }
  return 'retry';
};

const processChannelLiveStreamHlsBatch = async ({
  client = null,
  limit = batchSize(),
} = {}) => {
  if (!featureEnabled()) {
    return { skipped: true, processed: 0, completed: 0, retried: 0, dead: 0 };
  }
  const egressClient = client || providerClient();
  let processed = 0;
  let completed = 0;
  let retried = 0;
  let dead = 0;
  while (processed < limit) {
    const operation = await claimNextChannelLiveStreamHlsOperation();
    if (!operation) break;
    processed += 1;
    try {
      if (operation.kind === 'start') {
        await executeStartOperation({
          claimed: operation.stream,
          client: egressClient,
        });
      } else if (operation.kind === 'stop') {
        await executeStopOperation({
          claimed: operation.stream,
          client: egressClient,
        });
      } else {
        await executeFinalizeOperation({
          claimed: operation.stream,
          client: egressClient,
        });
      }
      completed += 1;
    } catch (error) {
      const outcome = await failOperation({
        claimed: operation.stream,
        error,
      });
      if (outcome === 'dead') dead += 1;
      else retried += 1;
    }
  }
  return { skipped: false, processed, completed, retried, dead };
};

let timer = null;
let running = false;
const startChannelLiveStreamHlsWorker = () => {
  if (timer || !featureEnabled()) return timer;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await processChannelLiveStreamHlsBatch();
    } finally {
      running = false;
    }
  };
  tick().catch(error => logError(
    '[channel-live-stream-hls] Startup batch failed:',
    error
  ));
  timer = setInterval(() => {
    tick().catch(error => logError(
      '[channel-live-stream-hls] Batch failed:',
      error
    ));
  }, intervalMs());
  timer.unref?.();
  return timer;
};
const stopChannelLiveStreamHlsWorker = () => {
  if (timer) clearInterval(timer);
  timer = null;
  running = false;
};

module.exports = {
  claimNextChannelLiveStreamHlsOperation,
  processChannelLiveStreamHlsBatch,
  startChannelLiveStreamHlsWorker,
  stopChannelLiveStreamHlsWorker,
};
