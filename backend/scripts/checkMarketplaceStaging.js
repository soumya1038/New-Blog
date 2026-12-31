// Read-only release tools. Supply independently approved, non-secret target
// names only. Neither mode reads .env or starts the API, scheduler or worker.
const { installedIssues, profileIssues } = require('./checkMarketplaceDeployment');

function httpsOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value && !!url.hostname;
  } catch { return false; }
}

function stagingIssues(env, role, revision, scope, origin, mongoTarget, redisTarget) {
  const issues = profileIssues(env, role, revision, scope);
  if (!httpsOrigin(origin) || env.BACKEND_PUBLIC_URL !== origin) issues.push('api-origin');
  if (env.OFFER_PROVIDER_CHECKS !== 'off' || env.CATALOG_APIE_ENABLED === 'true' ||
      env.CATALOG_APIE_COMMERCE_ENABLED === 'true') issues.push('external-or-pilot-enabled');
  if (role === 'worker' && env.QUEUE_CONCURRENCY_MARKETPLACE !== '4') issues.push('worker-concurrency');
  try {
    const url = new URL(env.MONGODB_URI);
    const params = [...url.searchParams];
    if (!['mongodb:', 'mongodb+srv:'].includes(url.protocol) || !url.host ||
        !/^\/[a-zA-Z0-9_-]+$/.test(url.pathname) || url.pathname === '/modern-blog' ||
        url.host + url.pathname !== mongoTarget || url.hash ||
        (url.protocol === 'mongodb:' && !params.some(([k, v]) => /^(ssl|tls)$/i.test(k) && v === 'true')) ||
        params.some(([key, value]) =>
          (/^(ssl|tls)$/i.test(key) && value !== 'true') ||
          (/^tls(insecure|allowinvalidcertificates|allowinvalidhostnames)$/i.test(key) && value !== 'false'))) {
      issues.push('mongo-target');
    }
  } catch { issues.push('mongo-target'); }
  try {
    const url = new URL(env.REDIS_URL);
    if (url.protocol !== 'rediss:' || !url.hostname ||
        url.hostname + ':' + (url.port || '6379') !== redisTarget ||
        !['', '/', '/0'].includes(url.pathname) || url.search || url.hash ||
        (env.RATE_LIMIT_REDIS_URL && env.RATE_LIMIT_REDIS_URL !== env.REDIS_URL)) issues.push('redis-target');
  } catch { issues.push('redis-target'); }
  return issues;
}

async function read(url) {
  const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (response.status !== 200 || !/^application\/json\b/i.test(response.headers.get('content-type') || '')) {
    await response.body?.cancel();
    throw Error('Probe rejected');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > 16384) throw Error('Oversized probe');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// Bracket readiness with release identity. Independent worker configuration,
// storage ownership and alert delivery must also be checked out of band.
async function probe(origin, revision, { request = read, now = Date.now, loopback = false } = {}) {
  const local = loopback && process.env.NODE_ENV === 'test' && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin);
  if ((!local && !httpsOrigin(origin)) || !/^[a-f0-9]{40}$/.test(revision || '')) return ['target'];
  const issues = [];
  const current = timestamp => {
    const age = now() - Date.parse(timestamp);
    return typeof timestamp === 'string' && age >= -5000 && age <= 30000;
  };
  const pinned = async () => {
    const data = await request(origin + '/health');
    return data?.service === 'lekhon-backend' && data.status === 'ok' &&
      data.commit === revision && current(data.timestamp);
  };
  try {
    if (!await pinned()) return ['revision-or-health'];
    const api = await request(origin + '/ready');
    const ops = await request(origin + '/ready/operations');
    if (api?.status !== 'ready' || api.service !== 'lekhon-backend' || !current(api.timestamp)) issues.push('api');
    if (ops?.status !== 'ready') issues.push('operations');
    for (const [key, expected] of Object.entries({ database: 'connected', queue: 'ready',
      realtime: 'redis_ready', recovery: 'ready', fulfillment: 'ready' })) {
      if (api?.checks?.[key] !== expected) issues.push(key);
    }
    for (const key of ['orderScheduler', 'messageRetention', 'orderCompletion', 'reconciliation', 'searchIndexes']) {
      if (api?.checks?.[key] !== 'ready' || ops?.checks?.[key] !== 'ready') issues.push(key);
    }
    const time = now();
    const slot = Math.floor(time / 21600000) * 21600000;
    for (const [key, oldest] of Object.entries({ messageRetention: time - 75 * 60000,
      orderCompletion: slot, oldestReconciliation: time - 10 * 60000 + 1 })) {
      const stamp = ops?.lastSuccessAt?.[key];
      const value = Date.parse(stamp);
      if (typeof stamp !== 'string' || !(value >= oldest && value <= time + 5000)) issues.push('checkpoint-' + key);
    }
    if (!await pinned()) issues.push('revision-changed');
  } catch { issues.push('probe-unavailable'); }
  return issues;
}

module.exports = { stagingIssues, probe };
if (require.main === module) (async () => {
  const [mode, ...args] = process.argv.slice(2);
  let issues;
  if (mode === '--check' && args.length === 6) issues = [...installedIssues(), ...stagingIssues(process.env, ...args)];
  else if (mode === '--probe' && args.length === 2) issues = await probe(...args);
  else issues = ['arguments'];
  console.log(JSON.stringify({ check: 'staging', issues }));
  if (issues.length) process.exitCode = 1;
})().catch(() => { console.error('Staging validation failed'); process.exitCode = 1; });
