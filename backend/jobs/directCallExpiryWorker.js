const {
  expireDueDirectCalls,
  featureEnabled,
} = require('../services/directCallSessionService');
const { logError } = require('../utils/safeErrorLog');

const intervalMs = 5000;
const batchSize = Math.max(
  1,
  Math.min(500, Number(process.env.CHAT_DIRECT_CALL_EXPIRY_BATCH_SIZE) || 100)
);
let timer = null;
let running = false;
let workerIo = null;

const processDirectCallExpiryBatch = async () => {
  if (running || !featureEnabled()) {
    return { skipped: true, inspected: 0, expired: 0, expiredCalls: [] };
  }
  running = true;
  try {
    const result = await expireDueDirectCalls({ limit: batchSize });
    for (const call of result.expiredCalls) {
      const payload = {
        callId: call.callId,
        status: call.status,
        reason: call.terminalReason,
        version: call.version,
      };
      workerIo?.to(`user:${call.caller}`).emit('call:expired', payload);
      workerIo?.to(`user:${call.receiver}`).emit('call:expired', payload);
    }
    return { skipped: false, ...result };
  } finally {
    running = false;
  }
};

const startDirectCallExpiryWorker = io => {
  if (timer || !featureEnabled()) return timer;
  workerIo = io || null;
  processDirectCallExpiryBatch().catch(error => {
    logError('[direct-call-expiry] Startup batch failed:', error);
  });
  timer = setInterval(() => {
    processDirectCallExpiryBatch().catch(error => {
      logError('[direct-call-expiry] Batch failed:', error);
    });
  }, intervalMs);
  timer.unref?.();
  return timer;
};

const stopDirectCallExpiryWorker = () => {
  if (timer) clearInterval(timer);
  timer = null;
  workerIo = null;
};

module.exports = {
  processDirectCallExpiryBatch,
  startDirectCallExpiryWorker,
  stopDirectCallExpiryWorker,
};
