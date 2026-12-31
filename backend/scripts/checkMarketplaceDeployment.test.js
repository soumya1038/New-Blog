const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { installedIssues, profileIssues } = require('./checkMarketplaceDeployment');

const secret = () => randomBytes(32).toString('hex');
const sha = '1'.repeat(40);
const scope = 'rehearsal';
const env = {
  NODE_ENV: 'production', PORT: '5000', RENDER_GIT_BRANCH: 'development', RENDER_GIT_COMMIT: sha,
  FRONTEND_URL: 'https://shop.invalid', PUBLIC_SITE_URL: 'https://shop.invalid',
  BACKEND_PUBLIC_URL: 'https://api.invalid', MONGODB_URI: 'mongodb://mongo.invalid/stage',
  REDIS_URL: 'rediss://redis.invalid:6379', MONGODB_SCHEMA_MODE: 'provisioned',
  QUEUE_ENABLED: 'true', QUEUE_START_WORKERS_IN_API: 'false', FINANCIAL_MONITOR_SCOPE: scope,
  FINANCIAL_MONITOR_ENABLED: 'true', FINANCIAL_RECOVERY_ENABLED: 'true', OFFER_RECONCILIATION_ENABLED: 'true',
  OFFER_CAMPAIGNS_ENABLED: 'false', RAZORPAYX_AUTO_PAYOUTS: 'false', OFFER_PROVIDER_CHECKS: 'off',
  RAZORPAY_KEY_ID: 'rzp_test_' + secret(), BREVO_FROM_EMAIL: 'alerts@shop.invalid',
  LIVEKIT_WS_URL: 'wss://rtc.invalid', JWT_EXPIRE: '10m',
};
for (const key of ['JWT_SECRET', 'ENCRYPTION_KEY', 'API_KEY_HASH_SECRET', 'VERIFICATION_CODE_PEPPER',
  'TWO_FACTOR_SECRET', 'TEMPORARY_STATE_SECRET', 'CONTENT_VIEW_HASH_SECRET', 'RAZORPAY_WEBHOOK_SECRET',
  'BREVO_API_KEY', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET',
  'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET', 'RAZORPAY_KEY_SECRET', 'GROQ_API_KEY']) env[key] = secret();

test('dependency drift and missing packages are reported by name only', () => {
  const issues = installedIssues(name => {
    if (name === 'multer') return '1.4.5';
    if (name === 'bullmq') throw Error(secret());
    return require('../package-lock.json').packages['node_modules/' + name].version;
  });
  assert.deepEqual(issues, ['dependency-bullmq', 'dependency-multer']);
});

for (const role of ['server', 'worker']) test(role + ' requires a pinned Test Mode rehearsal profile', () => {
  const check = overrides => profileIssues({ ...env, ...overrides }, role, sha, scope);
  assert.deepEqual(check({}), []);
  for (const [key, value] of Object.entries({
    NODE_ENV: 'development', RENDER_GIT_BRANCH: 'main', RENDER_GIT_COMMIT: sha.slice(0, 7),
    FINANCIAL_MONITOR_SCOPE: 'elsewhere', REDIS_URL: '', QUEUE_ENABLED: 'false',
    QUEUE_START_WORKERS_IN_API: 'true', FINANCIAL_RECOVERY_ENABLED: 'false',
    OFFER_RECONCILIATION_ENABLED: 'false', FINANCIAL_MONITOR_ENABLED: 'false',
    RAZORPAY_KEY_ID: 'rzp_live_' + secret(), OFFER_PROVIDER_CHECKS: 'live',
    OFFER_CAMPAIGNS_ENABLED: 'true', RAZORPAYX_AUTO_PAYOUTS: undefined, MONGODB_SCHEMA_MODE: '',
    JWT_SECRET: '', LOCAL_MARKETPLACE_SERVICES: 'true',
  })) assert.ok(check({ [key]: value }).length, key);
  assert.deepEqual(check({ RAZORPAY_KEY_ID: 'rzp_live_' + secret() }), ['provider-mode']);
});

const { stagingIssues, probe } = require('./checkMarketplaceStaging');
const { startupIssues, redisIssues } = require('./checkStagingStartup');

test('Render startup ties each service to its role, approved targets and release heartbeat', () => {
  for (const role of ['server', 'worker']) {
    const api = role === 'server';
    const service = {
      ...env, STAGING_EXPECTED_SHA: sha, FINANCIAL_MONITOR_SCOPE: 'staging-' + sha,
      OFFER_RECONCILIATION_ALERTS: 'true', SENTRY_ENVIRONMENT: 'staging',
      RENDER_SERVICE_TYPE: api ? 'web' : 'worker', RENDER_EXTERNAL_URL: api ? env.BACKEND_PUBLIC_URL : '',
      RENDER_SERVICE_NAME: api ? 'lekhon-staging-api' : 'lekhon-staging-worker',
      QUEUE_CONCURRENCY_MARKETPLACE: '4',
      STAGING_API_ORIGIN: env.BACKEND_PUBLIC_URL, STAGING_SITE_ORIGIN: env.FRONTEND_URL,
      STAGING_MONGO_TARGET: 'mongo.invalid/stage', STAGING_REDIS_TARGET: 'redis.invalid:6379',
      MONGODB_URI: 'mongodb+srv://svc:' + secret() + '@mongo.invalid/stage?retryWrites=true&w=majority',
      REDIS_URL: 'rediss://:' + secret() + '@redis.invalid:6379/0',
    };
    const check = changes => startupIssues({ ...service, ...changes }, role);
    assert.deepEqual(check({}), []);
    assert.deepEqual(check({ MONGODB_URI: 'mongodb://svc:x@mongo.invalid/stage?tls=true' }), []);
    for (const [key, value] of Object.entries({
      RENDER_SERVICE_TYPE: api ? 'worker' : 'web', RENDER_SERVICE_NAME: 'blog-backend',
      STAGING_EXPECTED_SHA: '2'.repeat(40), FINANCIAL_MONITOR_SCOPE: 'staging-previous',
      FRONTEND_URL: 'https://other.invalid', CORS_ALLOWED_ORIGINS: env.FRONTEND_URL,
      NODE_TLS_REJECT_UNAUTHORIZED: '0', STAGING_MONGO_TARGET: '', STAGING_REDIS_TARGET: '',
      OFFER_RECONCILIATION_ALERTS: 'false', SENTRY_ENVIRONMENT: 'production',
      MODERATION_REGISTRAR_URI: secret(), RAZORPAYX_ACCOUNT_NUMBER: secret(), SHIPROCKET_EMAIL: secret(),
      REDIS_URL: env.REDIS_URL, MONGODB_URI: 'mongodb+srv://mongo.invalid/stage',
    })) assert.ok(check({ [key]: value }).length, key);
    if (api) assert.ok(check({ RENDER_EXTERNAL_URL: 'https://other.invalid' }).includes('service'));
    if (api) assert.ok(check({ GROQ_API_KEY: '' }).includes('api-config'));
    for (const option of ['&dbName=other', '&w=1', '&proxyHost=proxy.invalid', '&tlsInsecure=true']) {
      assert.ok(check({ MONGODB_URI: service.MONGODB_URI + option }).includes('mongo-options'));
    }
  }
});

test('staging Redis must be a ready primary with no eviction and healthy append-only persistence', () => {
  const good = ['role:master', 'loading:0', 'maxmemory_policy:noeviction', 'aof_enabled:1', 'aof_last_write_status:ok'];
  assert.deepEqual(redisIssues(good.join('\r\n')), []);
  for (const field of good) assert.ok(redisIssues(good.filter(item => item !== field).join('\n')).length);
  assert.deepEqual(redisIssues(good.join('\n').replace('noeviction', 'allkeys-lru')), ['redis-eviction']);
});

test('staging CLI rejects unsafe settings before connecting and never echoes supplied values', () => {
  const marker = secret();
  const result = require('node:child_process').spawnSync(process.execPath,
    [require.resolve('./checkStagingStartup'), 'worker'], {
      windowsHide: true, encoding: 'utf8', timeout: 5000,
      env: { SystemRoot: process.env.SystemRoot, ...env, RAZORPAY_KEY_ID: 'rzp_live_' + marker },
    });
  assert.equal(result.status, 1);
  assert.equal(result.stderr, '');
  assert.ok(!result.stdout.includes(marker));
  assert.ok(JSON.parse(result.stdout).issues.includes('provider-mode'));
});

test('both service profiles must match the independent staging targets', () => {
  const api = 'https://api.invalid';
  for (const role of ['server', 'worker']) {
    const issues = changes => stagingIssues({ ...env, MONGODB_URI: env.MONGODB_URI + '?tls=true',
      QUEUE_CONCURRENCY_MARKETPLACE: '4', ...changes },
      role, sha, scope, api, 'mongo.invalid/stage', 'redis.invalid:6379');
    assert.deepEqual(issues({}), []);
    assert.deepEqual(issues({ MONGODB_URI: 'mongodb+srv://mongo.invalid/stage' }), []);
    for (const changes of [
      { MONGODB_URI: env.MONGODB_URI }, { REDIS_URL: 'redis://redis.invalid:6379' },
      { MONGODB_URI: 'mongodb+srv://mongo.invalid/stage?tlsAllowInvalidCertificates=true' },
      { BACKEND_PUBLIC_URL: 'https://different.invalid' }, { OFFER_PROVIDER_CHECKS: 'test' },
      { CATALOG_APIE_ENABLED: 'true' }, { MONGODB_URI: 'mongodb://mongo.invalid/modern-blog' },
      { MONGODB_URI: 'mongodb://other.invalid/stage' }, { MONGODB_URI: env.MONGODB_URI + '?tls=false' },
      { REDIS_URL: 'rediss://redis.invalid:6379/2' }, { REDIS_URL: 'rediss://other.invalid:6379' },
      { RATE_LIMIT_REDIS_URL: 'rediss://other.invalid:6379' }, { OFFER_CAMPAIGNS_ENABLED: 'true' },
      { RAZORPAYX_AUTO_PAYOUTS: 'true' }, { RAZORPAY_KEY_ID: 'rzp_live_' + secret() },
      { RENDER_GIT_COMMIT: 'a'.repeat(40) }, { FINANCIAL_MONITOR_SCOPE: 'wrong' },
    ]) assert.ok(issues(changes).length);
    if (role === 'worker') assert.ok(issues({ QUEUE_CONCURRENCY_MARKETPLACE: '2' }).includes('worker-concurrency'));
  }
});

test('staging probes reject stale, partial and mixed releases without disclosing response data', async () => {
  const time = Date.parse('2026-12-30T19:00:00Z');
  const timestamp = new Date(time).toISOString();
  const health = { timestamp, status: 'ok', service: 'lekhon-backend', commit: sha };
  const checks = { orderScheduler: 'ready', searchIndexes: 'ready', messageRetention: 'ready',
    orderCompletion: 'ready', reconciliation: 'ready' };
  const ready = { ...health, status: 'ready', checks: { ...checks, database: 'connected', queue: 'ready',
    realtime: 'redis_ready', recovery: 'ready', fulfillment: 'ready' } };
  const ops = { status: 'ready', checks, lastSuccessAt: {
    orderCompletion: timestamp, messageRetention: timestamp, oldestReconciliation: timestamp,
  } };
  const run = (responses, origin = 'https://stage.invalid') => probe(origin, sha, {
    now: () => time, request: async () => {
      const data = responses.shift();
      if (!data) throw Error(secret());
      return data;
    },
  });
  assert.deepEqual(await run([health, ready, ops, health]), []);
  assert.deepEqual(await run([health, ready, ops, { ...health, commit: 'e'.repeat(40) }]), ['revision-changed']);
  assert.deepEqual(await run([health, ready]), ['probe-unavailable']);
  assert.deepEqual(await run([health, { ...ready, checks: { ...ready.checks, fulfillment: 'pending' } }, ops, health]),
    ['fulfillment']);
  for (const [key, age] of Object.entries({ orderCompletion: 3600001, oldestReconciliation: 600000, messageRetention: 4500001 })) {
    const stale = { ...ops, lastSuccessAt: { ...ops.lastSuccessAt, [key]: new Date(time - age).toISOString() } };
    assert.deepEqual(await run([health, ready, stale, health]), ['checkpoint-' + key]);
  }
  for (const target of ['http://stage.invalid', 'https://name:secret@stage.invalid', 'https://stage.invalid/path']) {
    const calls = [health];
    assert.deepEqual(await run(calls, target), ['target']);
    assert.equal(calls.length, 1);
  }
});
