// Process-local observations only. Public probes must never issue database
// commands, create schedules, trigger cleanup or expose exception messages.
const { performance } = require('node:perf_hooks');

const interval = 30000;
const retentionGrace = 75 * 60000; // hourly at :17, plus 15 minutes

function createMonitor(now = () => performance.now(), report = (checks, ready) => {
  (ready ? console.info : console.warn)('[operations-monitor]', JSON.stringify(checks));
}) {
  let scheduler, retention, pending, previous, timer;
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
    return { ready: Object.values(checks).every(value => value === 'ready'), checks };
  }
  function notify() {
    const { ready, checks } = snapshot();
    const key = JSON.stringify(checks);
    if (previous !== key && (ready || Object.values(checks).some(s => !['pending', 'ready'].includes(s)))) {
      previous = key;
      report(checks, ready);
    }
  }
  function recordCleanup(result) {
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
      scheduler = { at, state: ok === true ? 'ready' : 'unavailable' };
    }, () => { scheduler = { at, state: 'unavailable' }; })
      .finally(() => { pending = null; notify(); });
    return pending;
  }
  function start(read) {
    if (timer) return;
    retention ??= { at: now(), state: 'pending' };
    poll(read);
    timer = setInterval(() => poll(read), interval);
    timer.unref();
  }
  return { snapshot, start, recordCleanup, poll };
}

module.exports = { ...createMonitor(), createMonitor };
