const mongoose = require('mongoose');
const { recoverOne } = require('../services/financialEvents');
const { isCatalogRehearsalConnection } = require('../utils/catalogStorage');

async function runBatch(lane) {
  const start = Date.now();
  let claimed = 0, retry = 0, oldestMs = 0;
  for (let i = 0; i < 10 && Date.now() - start < 5000; i++) {
    const result = await recoverOne(lane);
    if (!result) break;
    claimed++;
    if (result.retry) retry++;
    oldestMs = Math.max(oldestMs, result.ageMs);
  }
  return { lane, claimed, retry, oldestMs, durationMs: Date.now() - start };
}

const pollers = new Map();
function status() {
  if (!pollers.size) return null;
  const states = [...pollers.values()];
  if (states.some(state => state.failed)) return 'unavailable';
  return states.every(state => state.failed === false) ? 'ready' : 'checking';
}
let wakeIdlePoller = () => {};
let expedited = 0;
let nextWarning = 0;
function wakeFulfillment() {
  expedited++;
  const now = Date.now();
  if (now >= nextWarning) {
    nextWarning = now + 30000;
    console.warn('[financial-recovery] Dispatch unconfirmed', { expedited, localWorker: pollers.has('fulfillment') });
  }
  wakeIdlePoller();
}

function start(role = 'api') {
  if (process.env.FINANCIAL_RECOVERY_ENABLED === 'false' ||
      isCatalogRehearsalConnection(mongoose.connection)) return;
  const separate = process.env.QUEUE_START_WORKERS_IN_API === 'false';
  const lanes = role === 'worker' ? ['fulfillment'] : separate ? ['provider'] : ['provider', 'fulfillment'];
  for (const lane of lanes) {
    if (pollers.has(lane)) continue;
    const state = { timer: null, active: null, stopped: false };
    pollers.set(lane, state);
    let idle = true;
    const interval = role === 'worker' ? 1000 : 5000;
    const tick = async () => {
      if (state.stopped) return;
      idle = false;
      let wait = interval;
      try {
        state.active = runBatch(lane);
        const result = await state.active;
        if (state.failed) console.info('[financial-recovery] Worker recovered', { lane });
        state.failed = false;
        if (result.claimed) {
          console.info('[financial-recovery] Batch', result);
          wait = 250;
        } else idle = true;
      } catch (error) {
        state.failed = true;
        console.error('[financial-recovery] Worker failed', { lane, code: Number(error.code) || 0 });
      } finally {
        state.active = null;
        if (!state.stopped) state.timer = setTimeout(tick, wait).unref();
      }
    };
    if (lane === 'fulfillment') wakeIdlePoller = () => {
      if (!idle) return;
      idle = false;
      clearTimeout(state.timer);
      state.timer = setTimeout(tick, 0).unref();
    };
    state.timer = setTimeout(tick, interval).unref();
  }
}

async function stop() {
  wakeIdlePoller = () => {};
  const pending = [];
  for (const state of pollers.values()) {
    state.stopped = true;
    clearTimeout(state.timer);
    if (state.active) pending.push(state.active);
  }
  await Promise.allSettled(pending);
  pollers.clear();
}

module.exports = { runBatch, start, stop, wakeFulfillment, status, activeLanes: () => [...pollers.keys()] };
