const groups = new Map();
let expirySweep = { state: 'not-run', consecutiveFailures: 0 };
const WINDOW = 200;
const P95_TARGET_MS = 300;
const ERROR_TARGET_PERCENT = 1;
const errorKinds = new Set(['MongoServerError', 'MongoNetworkError', 'MongoServerSelectionError', 'MongoOperationTimeoutError']);

const logCatalogIssue = (event, error, requestId) => {
  console.warn(JSON.stringify({ event, at: new Date().toISOString(),
    errorType: errorKinds.has(error?.name) ? error.name : 'Error',
    ...(Number.isSafeInteger(error?.code) && { code: error.code }),
    ...(typeof requestId === 'string' && /^[a-f0-9-]{36}$/.test(requestId) && { requestId }),
  }));
};

function observeCatalogRequest(req, res, next) {
  const family = /^\/(admin|buyer|seller|schemas)(?:\/|$)/.exec(req.path)?.[1] || 'other';
  const kind = req.method === 'GET' || req.method === 'HEAD' ? 'read' : 'write';
  const key = family + '_' + kind;
  const start = performance.now();
  res.once('finish', () => {
    const durationMs = Math.round(performance.now() - start);
    const group = groups.get(key) || { count: 0, conflicts: 0, errors: 0, samples: [] };
    const failed = res.statusCode >= 500;
    group.count += 1;
    if (res.statusCode === 409) group.conflicts += 1;
    if (failed) group.errors += 1;
    group.samples.push({ durationMs, failed });
    if (group.samples.length > WINDOW) group.samples.shift();
    groups.set(key, group);
  });
  next();
}

function recordExpirySweep({ examined, failures }) {
  const previous = expirySweep;
  expirySweep = {
    state: failures ? 'error' : 'ok', lastRunAt: new Date().toISOString(), examined,
    lastSuccessAt: failures ? previous.lastSuccessAt : new Date().toISOString(),
    consecutiveFailures: failures ? previous.consecutiveFailures + 1 : 0,
  };
}

function getApieOperationalSnapshot() {
  const requests = Object.fromEntries([...groups].map(([key, { count, conflicts, errors, samples }]) => {
    const times = samples.map(row => row.durationMs).sort((a, b) => a - b);
    const p95Ms = times[Math.ceil(times.length * 0.95) - 1] || 0;
    const errorPercent = Math.round(10000 * samples.filter(row => row.failed).length / times.length) / 100;
    return [key, { count, conflicts, errors, samples: times.length, p95Ms, errorPercent,
      ...(times.length >= 20 && { slow: p95Ms > P95_TARGET_MS, elevatedErrors: errorPercent >= ERROR_TARGET_PERCENT }) }];
  }));
  return { requests, expirySweep: { ...expirySweep },
    thresholds: { p95Ms: P95_TARGET_MS, errorPercent: ERROR_TARGET_PERCENT, window: WINDOW } };
}

module.exports = { observeCatalogRequest, getApieOperationalSnapshot, recordExpirySweep, logCatalogIssue };
