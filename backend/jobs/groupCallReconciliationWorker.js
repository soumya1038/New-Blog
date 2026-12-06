const {
  reconcileGroupCallProviderState,
} = require('../services/groupCallReconciliationService');
const { isChatPhase6FeatureEnabled } = require('../utils/chatFeatureFlags');
const { logError } = require('../utils/safeErrorLog');

const intervalMs = () => {
  const parsed = Number(process.env.CHAT_GROUP_CALL_RECONCILIATION_INTERVAL_MS);
  return Number.isInteger(parsed) && parsed >= 5000 && parsed <= 3600000
    ? parsed
    : 30000;
};

let timer = null;
let running = false;
const startGroupCallReconciliationWorker = () => {
  if (
    timer
    || !isChatPhase6FeatureEnabled('groupCallFoundation')
    || !isChatPhase6FeatureEnabled('providerReconciliation')
  ) {
    return timer;
  }
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await reconcileGroupCallProviderState();
    } finally {
      running = false;
    }
  };
  tick().catch(error => logError(
    '[group-call-reconciliation] Startup scan failed:',
    error
  ));
  timer = setInterval(() => {
    tick().catch(error => logError(
      '[group-call-reconciliation] Scan failed:',
      error
    ));
  }, intervalMs());
  timer.unref?.();
  return timer;
};

const stopGroupCallReconciliationWorker = () => {
  if (timer) clearInterval(timer);
  timer = null;
  running = false;
};

module.exports = {
  startGroupCallReconciliationWorker,
  stopGroupCallReconciliationWorker,
};
