// Process-local observations only. Public probes must never issue database
// commands, create schedules, trigger cleanup or expose exception messages.
const { performance } = require('node:perf_hooks');
const { createOperationsAlerts } = require('./operationsAlerts');

const interval = 30000;
const retentionGrace = 75 * 60000; // hourly at :17, plus 15 minutes
const financialGrace = 10 * 60000;

async function readCheckpoints() {
  const { Report, scopes } = require('../services/offerReconciliation');
  const { cursor } = require('./orderCompletion');
  const keys = scopes.map(scope => 'cursor:' + scope);
  const rows = await Report.find({ _id: { $in: [cursor, ...keys] } })
    .select('coveredThrough lastCompletedAt flagged').readConcern('majority').lean().maxTimeMS(3000);
  const byId = new Map(rows.map(row => [row._id, row]));
  const scans = keys.map(key => byId.get(key)?.lastCompletedAt?.getTime());
  return { completion: byId.get(cursor), oldest: scans.every(Number.isFinite) ? Math.min(...scans) : null };
}

function coverage(sample, now = Date.now()) {
  const { boundary } = require('./orderCompletion');
  const { completion, oldest } = sample;
  const slot = boundary(now).getTime();
  const last = completion?.lastCompletedAt?.getTime();
  const current = completion?.coveredThrough?.getTime() === slot && last >= slot && last <= now;
  return {
    orderCompletion: completion?.flagged ? 'failed' : current ? 'ready' : 'overdue',
    reconciliation: Number.isFinite(oldest) && oldest <= now && now - oldest < financialGrace ? 'ready' : 'stale',
  };
}

function createMonitor(now = () => performance.now(), report = (checks, ready) => {
  (ready ? console.info : console.warn)('[operations-monitor]', JSON.stringify(checks));
}, observe = createOperationsAlerts()) {
  let scheduler, retention, pending, previous, timer;
  let database, search, cleanupAt;
  const status = (sample, maxAge) => {
    if (!sample) return 'pending';
    if (['ready', 'pending'].includes(sample.state) && now() - sample.at >= maxAge) return 'stale';
    return sample.state;
  };
  function snapshot() {
    const checks = {
      orderScheduler: status(scheduler, 3 * interval),
      messageRetention: status(retention, retention?.state === 'pending' ? 3 * interval : retentionGrace),
    };
    const lastSuccessAt = { messageRetention: cleanupAt || null };
    if (database) {
      const state = status(database, 3 * interval);
      Object.assign(checks, state === 'ready' ? coverage(database.data) :
        { orderCompletion: state, reconciliation: state });
      lastSuccessAt.orderCompletion = database.data?.completion?.lastCompletedAt?.toISOString() || null;
      lastSuccessAt.oldestReconciliation = database.data?.oldest ? new Date(database.data.oldest).toISOString() : null;
    }
    if (search) checks.searchIndexes = status(search, search.state === 'pending' ? 90000 : 360000);
    return { ready: Object.values(checks).every(value => value === 'ready'), checks, lastSuccessAt };
  }
  function notify() {
    const { ready, checks } = snapshot();
    observe(checks, now());
    const key = JSON.stringify(checks);
    if (previous !== key && (ready || Object.values(checks).some(s => !['pending', 'ready'].includes(s)))) {
      previous = key;
      report(checks, ready);
    }
  }
  function recordCleanup(result) {
    if (result === 'ok') {
      cleanupAt = new Date().toISOString();
      console.info('[message-cleanup] Retention pass completed', { at: cleanupAt });
    }
    retention = { at: now(), state: result === 'disabled' ? 'disabled' :
      result === 'ttl' ? 'ttl-conflict' : result === 'indexes' ? 'missing-index' :
      result === 'ok' ? 'ready' : 'failed' };
    notify();
  }
  function poll(read) {
    // Keep a hung read in flight. Staleness is detected without queuing more
    // commands while Redis reconnects. Late results use their start time.
    notify();
    if (pending) return pending;
    const at = now();
    if (!scheduler) scheduler = { at, state: 'pending' };
    pending = Promise.resolve().then(read).then(ok => {
      const reason = ['local-only', 'retrying', 'conflict'].includes(ok) ? ok : 'unavailable';
      scheduler = { at, state: ok === true ? 'ready' : reason };
    }, () => { scheduler = { at, state: 'unavailable' }; })
      .finally(() => { pending = null; notify(); });
    return pending;
  }
  function watch(read, save, successDelay, retryDelay) {
    async function check() {
      const at = now();
      let delay = retryDelay;
      try {
        const data = await read();
        // Recheck overdue coverage soon after wake, without queueing reads
        // during a database outage or waiting for the full polling interval.
        delay = typeof successDelay === 'function' ? successDelay(data) : successDelay;
        save({ state: 'ready', at, data });
      } catch {
        save({ state: 'unavailable', at });
      }
      notify();
      setTimeout(check, delay).unref();
    }
    void check();
  }
  function start(read) {
    if (timer) return;
    retention ??= { at: now(), state: 'pending' };
    database = search = { at: now(), state: 'pending' };
    watch(readCheckpoints, sample => {
      database = { ...sample, data: sample.data || database.data };
    }, data => coverage(data).orderCompletion === 'overdue' ? 5000 : interval, 10000);
    watch(require('../utils/searchIndexBootstrap').ensureSearchIndexes, sample => {
      if (sample.state !== search.state) {
        const log = sample.state === 'ready' ? console.info : console.warn;
        log('[search] Weighted indexes', { status: sample.state, durationMs: Math.round(now() - sample.at) });
      }
      search = sample;
    }, 300000, 15000);
    poll(read);
    timer = setInterval(() => poll(read), interval);
    timer.unref();
  }
  return { snapshot, start, recordCleanup, poll };
}

module.exports = { ...createMonitor(), createMonitor, coverage, readCheckpoints };
