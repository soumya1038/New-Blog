// Only fixed check names and durations leave the process. Monitoring must
// never delay a worker or turn a committed scan into a failed job.
const checks = ['orderScheduler', 'orderCompletion', 'reconciliation', 'messageRetention', 'searchIndexes'];
const graceMs = 180000;

function emit(check, event, durationMs) {
  const tags = { check, event };
  const seconds = Math.max(0, Math.floor(durationMs / 1000));
  const recovered = event === 'recovered';
  (recovered ? console.info : console.warn)('[operations-alert]', { ...tags, seconds });
  try {
    const sentry = require('../utils/sentry');
    if (sentry.isSentryEnabled()) {
      sentry.captureException(new Error('Backend operations ' + event), {
        level: recovered ? 'info' : 'warning', tags, extras: { seconds },
      });
    }
  } catch {
    console.warn('[operations-alert] Reporting unavailable');
  }
}

function createOperationsAlerts(send = emit) {
  const incidents = new Map();
  return (states, now) => {
    for (const key of checks) {
      if (!Object.hasOwn(states, key)) continue;
      const incident = incidents.get(key);
      if (states[key] === 'ready') {
        if (incident?.alerted) send(key, 'recovered', now - incident.since);
        incidents.delete(key);
      } else if (!incident) {
        incidents.set(key, { since: now, alerted: false });
      } else if (!incident.alerted && now - incident.since >= graceMs) {
        incident.alerted = true;
        send(key, 'unhealthy', now - incident.since);
      }
    }
  };
}

// Only the worker that committed coverage emits this event. A reboot and
// a healthy poll of an existing checkpoint must not replay the alert.
function recordCompletionDelay(slot, finished, send = emit) {
  const delay = finished - slot;
  if (delay >= graceMs) send('orderCompletion', 'late_run', delay);
}

module.exports = { createOperationsAlerts, recordCompletionDelay };
