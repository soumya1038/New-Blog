// No request payloads, customer identifiers or monetary amounts in telemetry.
const { performance } = require('node:perf_hooks');
const mongoose = require('mongoose');
const queue = require('./queueService');
const recovery = require('./financialRecovery');
const FinancialEvent = require('../models/FinancialEvent');
const { Report, scopes } = require('../services/offerReconciliation');

const enabled = () => process.env.FINANCIAL_MONITOR_ENABLED === 'true';
const interval = 5000;
const staleMs = 15000;
const countKeys = ['waiting', 'active', 'delayed', 'failed', 'paused'];
let timer, latest, lastState, pending;

function evaluate({ workerAt, counts, paused, overdue, open, stalled, scheduler }, now) {
  const workerAgeMs = Number.isSafeInteger(workerAt) ? now - workerAt : null;
  const worker = workerAgeMs !== null && workerAgeMs >= -2000 && workerAgeMs < staleMs;
  if (!countKeys.every(key => Number.isSafeInteger(counts[key]) && counts[key] >= 0) ||
      typeof paused !== 'boolean') throw Error('Invalid queue sample');
  const alerts = [];
  if (!worker) alerts.push('worker_missing');
  if (paused || counts.paused) alerts.push('queue_paused');
  if (counts.failed) alerts.push('job_failed');
  if (overdue.provider >= 30000) alerts.push('provider_overdue');
  if (overdue.fulfillment >= 30000) alerts.push('fulfillment_overdue');
  if (open) alerts.push('financial_review');
  if (stalled) alerts.push('reconciliation_stalled');
  if (scheduler !== true) alerts.push('order_schedule_unhealthy');
  // A review case should page operations without taking checkout offline.
  return { ready: worker && !paused && !counts.paused, alerts,
    workerAgeMs, counts: Object.fromEntries(countKeys.map(key => [key, counts[key]])),
    overdueMs: { provider: overdue.provider, fulfillment: overdue.fulfillment } };
}

async function sample() {
  if (mongoose.connection.readyState !== 1 || !recovery.activeLanes().includes('provider')) {
    throw Error('Recovery unavailable');
  }
  const oldest = lane => FinancialEvent.findOne({ lane, dueAt: { $type: 'date' } })
    .sort({ dueAt: 1, _id: 1 }).select('dueAt -_id').maxTimeMS(1500).lean();
  // Wait for every read to settle before allowing another batch. A failed
  // database read must not leave Redis requests accumulating on each tick.
  const results = await Promise.allSettled([
    queue.readFulfillmentQueue(), oldest('provider'), oldest('fulfillment'),
    Report.exists({ open: true }).maxTimeMS(1500),
    Report.find({ _id: { $in: scopes.map(scope => 'cursor:' + scope) } })
      .select('nextAt -_id').maxTimeMS(1500).lean(),
    require('./autoCompleteOrders').scheduleHealthy(),
  ]);
  const [state, provider, fulfillment, open, cursors, scheduler] = results.map(result => {
    if (result.status === 'rejected') throw result.reason;
    return result.value;
  });
  const now = Date.now();
  const lag = row => row ? Math.max(0, now - row.dueAt.getTime()) : 0;
  const stalled = cursors.length !== scopes.length ||
    cursors.some(row => !Number.isFinite(row.nextAt?.getTime()) || now - row.nextAt > 60000);
  return evaluate({ ...state, overdue: { provider: lag(provider), fulfillment: lag(fulfillment) },
    open: Boolean(open), stalled, scheduler }, now);
}

function snapshot() {
  if (!enabled()) return null;
  if (!latest || performance.now() - latest.at >= staleMs) {
    return { ready: false, alerts: ['monitor_stale'] };
  }
  return latest.data;
}

function start(role) {
  if (!enabled() || timer) return;
  const worker = role === 'worker';
  const started = performance.now();
  const poll = async () => {
    if (worker) {
      if (mongoose.connection.readyState !== 1 || recovery.status() !== 'ready' ||
          !recovery.activeLanes().includes('fulfillment') ||
          !await queue.markFulfillmentWorker()) throw Error('Worker unavailable');
      return;
    }
    const at = performance.now();
    const data = await sample();
    latest = { at, data: { ...data, sampledAt: new Date().toISOString() } };
  };
  const logTransition = () => {
    if (!worker && performance.now() - started >= staleMs) {
      const state = snapshot();
      const key = state.alerts.join(',');
      if (lastState !== key) {
        const log = key ? console.warn : console.info;
        log('[financial-monitor]', JSON.stringify(state));
        lastState = key;
      }
    }
  };
  const tick = () => {
    logTransition();
    if (!pending) {
      pending = poll().catch(() => { latest = null; }).finally(() => {
        pending = null;
        logTransition();
      });
    }
  };
  tick();
  timer = setInterval(tick, interval);
  timer.unref();
}

module.exports = { start, snapshot, evaluate };
