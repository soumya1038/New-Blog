// Run from a clean backend install without a .env. No user URL, provider
// credentials, shared storage, external webhook, email or real payout.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomBytes, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const { resolve } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const mongoose = require('mongoose');
const { withReplica } = require('./runRazorpayTestReplica');
const { withRedis } = require('./financialTestRedis');
const { validateEnvironment } = require('../utils/envValidation');
const { probe } = require('./checkMarketplaceStaging');
const { checkMongo, redisIssues } = require('./checkStagingStartup');
const root = resolve(__dirname, '..');
const secret = () => randomBytes(32).toString('hex');
const children = new Set();

async function freePort() {
  const server = require('node:net').createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(done => server.close(done));
  return port;
}

function launch(script, env) {
  const child = spawn(process.execPath, ['--require', './scripts/stageLoopback.js', script], {
    env, cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(child);
  child.done = once(child, 'exit');
  let log = '';
  const collect = data => {
    log = (log + data).slice(-16000);
    if (/\[MONGOOSE\].*option for .* is deprecated/.test(log)) child.deprecatedQuery = true;
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  child.lines = () => log;
  return child;
}

async function stop(child) {
  if (!children.has(child)) return;
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  await child.done;
  children.delete(child);
  assert.ok(!child.deprecatedQuery, 'Mongoose emitted a deprecated query option warning');
}

async function until(label, check, deadline = 40000) {
  const start = performance.now();
  while (performance.now() - start < deadline) {
    if (await check()) return Math.round(performance.now() - start);
    for (const child of children) {
      if (child.exitCode !== null || child.signalCode !== null) {
        const code = child.lines().match(/(?:Cannot find module|Error:|failed:)[^\r\n]{0,120}/i)?.[0];
        throw Error('Child exited during ' + label + ' ' + (code || 'unknown').replace(/\S*:\/\/\S+/g, '[redacted]'));
      }
    }
    await wait(750);
  }
  throw Error('Deadline exceeded during ' + label);
}

function configuration(uri, port) {
  const { SystemRoot, PATH, TEMP, TMP, TMPDIR, REDIS_URL } = process.env;
  assert.ok(/^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=check$/.test(uri), 'Local test replica required');
  assert.ok(/^redis:\/\/:[a-f0-9]{64}@127\.0\.0\.1:\d+$/.test(REDIS_URL), 'Private Redis required');
  const MONGODB_URI = uri.replace('/?', '/offers_stage?');
  return { SystemRoot, PATH, TEMP, TMP, TMPDIR, MONGODB_URI, REDIS_URL,
    NODE_ENV: 'development', BACKEND_BIND_HOST: '127.0.0.1', PORT: String(port),
    RENDER_GIT_COMMIT: randomBytes(20).toString('hex'),
    MONGODB_SCHEMA_MODE: 'provisioned',
    GROQ_API_KEY: secret(), JWT_SECRET: secret(), JWT_EXPIRE: '10m', ENCRYPTION_KEY: secret(), API_KEY_HASH_SECRET: secret(),
    VERIFICATION_CODE_PEPPER: secret(), TWO_FACTOR_SECRET: secret(), TEMPORARY_STATE_SECRET: secret(),
    CONTENT_VIEW_HASH_SECRET: secret(), RAZORPAY_WEBHOOK_SECRET: secret(),
    QUEUE_ENABLED: 'true', QUEUE_START_WORKERS_IN_API: 'false', QUEUE_CONCURRENCY_MARKETPLACE: '4',
    OFFER_CAMPAIGNS_ENABLED: 'false', RAZORPAYX_AUTO_PAYOUTS: 'false', OFFER_PROVIDER_CHECKS: 'off',
    FINANCIAL_MONITOR_ENABLED: 'true', FINANCIAL_MONITOR_SCOPE: randomUUID() };
}

function preflight(env) {
  // Validate both production profiles offline. Reserved .invalid names
  // and generated secrets must never be used to start a service.
  const production = { ...env, NODE_ENV: 'production', FRONTEND_URL: 'https://shop.invalid',
    PUBLIC_SITE_URL: 'https://shop.invalid', BACKEND_PUBLIC_URL: 'https://api.invalid',
    BREVO_API_KEY: secret(), BREVO_FROM_EMAIL: 'alerts@shop.invalid',
    CLOUDINARY_CLOUD_NAME: secret(), CLOUDINARY_API_KEY: secret(), CLOUDINARY_API_SECRET: secret(),
    LIVEKIT_API_KEY: secret(), LIVEKIT_API_SECRET: secret(), LIVEKIT_WS_URL: 'wss://rtc.invalid',
    RAZORPAY_KEY_ID: 'rzp_test_' + secret(), RAZORPAY_KEY_SECRET: secret(),
    MONGODB_URI: 'mongodb://mongo.invalid/stage', REDIS_URL: 'rediss://redis.invalid:6379' };
  for (const profile of ['server', 'worker']) {
    const validate = changes => validateEnvironment({ profile, env: { ...production, ...changes } });
    const result = validate({});
    assert.ok(result.ok, result.errors.join(', '));
    for (const change of [{ REDIS_URL: '' }, { MONGODB_URI: env.MONGODB_URI },
      { QUEUE_START_WORKERS_IN_API: 'true' }, { JWT_SECRET: '' }]) assert.equal(validate(change).ok, false);
  }
  console.log('PASS offline production configuration checks and rejected unsafe profiles');
}

async function rehearse(uri, { jobs, client, restart }) {
  const port = await freePort();
  const env = configuration(uri, port);
  preflight(env);
  const base = 'http://127.0.0.1:' + port;
  const request = async (path, token, method = 'GET', body = {}) => {
    const response = await fetch(base + path, { method, signal: AbortSignal.timeout(3000), redirect: 'error',
      headers: { ...(token && { authorization: 'Bearer ' + token }), 'content-type': 'application/json' },
      ...(method !== 'GET' && { body: JSON.stringify(body) }) });
    return { status: response.status, headers: response.headers, data: await response.json() };
  };
  const check = async (path, status, token, method) => {
    const response = await request(path, token, method);
    assert.equal(response.status, status, path + ' status ' + response.status);
    return response.data;
  };
  await mongoose.connect(env.MONGODB_URI, { autoIndex: false, autoCreate: false, maxPoolSize: 4 });
  try {
    const db = mongoose.connection.db;
    const rejected = launch('jobs/queueWorker.js', env);
    const [exit] = await once(rejected, 'exit', { signal: AbortSignal.timeout(25000) });
    assert.equal(exit, 1);
    assert.match(rejected.lines(), /Failed to start: MongoServerError .*offers_stage\.idempotencykeys code=26/i,
      'Expected missing idempotency collection at index preflight');
    await stop(rejected);
    for (const model of ['IdempotencyKey', 'Shipment', 'SellerEarning', 'FinancialEvent', 'Blog', 'Article', 'Order']) {
      await require('../models/' + model).createIndexes();
    }
    const { Report } = require('../models/OfferReconciliation');
    await Report.createIndexes();
    const messages = db.collection('messages');
    for (const { key, options } of require('../utils/messageRetentionIndexes').messageRetentionIndexes) {
      await messages.createIndex(key, options);
    }
    await messages.createIndex({ createdAt: 1 }, { expireAfterSeconds: 2592000 });
    await assert.rejects(checkMongo(mongoose, 'offers_stage'), { code: 'MESSAGE_TTL_CONFLICT' });
    assert.deepEqual(await checkMongo(mongoose, 'other'), ['mongo-database']);
    assert.deepEqual(redisIssues(await client.info()), ['redis-persistence']);
    console.log('PASS hosted guard rejected wrong database, retention conflict and disposable Redis');
    console.log('PASS unprovisioned worker refused startup before consuming jobs');

    const users = db.collection('users');
    const identity = async role => {
      const { insertedId } = await users.insertOne({ role, username: role, authVersion: 0,
        isActive: true, isGuest: false, isSeller: role === 'seller' });
      return require('jsonwebtoken').sign({ id: String(insertedId), tokenType: 'access', authVersion: 0 },
        env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '5m' });
    };
    const admin = await identity('admin'), seller = await identity('seller');
    const operations = '/api/finance/operations';
    const api = launch('server.js', env);
    await until('API startup', async () => {
      try { return (await request('/health')).data.service === 'lekhon-backend'; }
      catch { return false; }
    });
    const first = await check('/ready', 503);
    assert.equal(first.checks.fulfillment, 'unavailable');
    await until('TTL conflict detected', async () =>
      (await request('/ready/operations')).data.checks.messageRetention === 'ttl-conflict');
    const blocked = await request('/ready/operations');
    assert.equal(blocked.status, 503);
    assert.match(blocked.headers.get('cache-control'), /no-store/);
    await check('/health', 200);
    console.log('PASS cleanup conflict isolated from API health');
    await check(operations, 401);
    await check(operations, 403, seller);
    await check('/api/coupons/hold', 401, null, 'POST');
    await check('/api/payments/create-order', 401, null, 'POST');
    await check('/api/payments/webhook/razorpay', 400, null, 'POST');
    assert.equal((await check('/api/coupons/invitations', 200, seller)).billingEnabled, false);
    const ads = '/api/seller/advertising/';
    await check(ads + 'account', 401);
    await check(ads + 'account', 403, admin);
    assert.equal((await check(ads + 'account', 200, seller)).result.checks.eligible, false);
    const { fixture, seed } = require('./smokeAdPreview');
    const shop = fixture(21);
    delete shop.adPreviewCampaigns;
    const pilotToken = require('jsonwebtoken').sign({ id: String(shop.users._id), tokenType: 'access', authVersion: 0 },
      env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '5m' });
    await seed(db, [shop]);
    const verified = await check(ads + 'account', 200, pilotToken);
    assert.equal(verified.result.checks.eligible, true);
    const [{ productId, listingId, offerId }] = (await check(ads + 'offers', 200, pilotToken)).result.items;
    const draft = await request(ads + 'campaigns', pilotToken, 'POST', { requestId: randomUUID(), terms: {
      name: 'Pilot', campaignType: 'automatic', placement: 'search', defaultBidPaise: 150,
      dailyBudgetPaise: 1000, startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 86400000).toISOString(),
      scope: [{ productId, listingId, offerId }],
    } });
    assert.equal(draft.status, 200);
    assert.equal(draft.data.result.status, 'paused');
    const campaignUrl = ads + 'campaigns/' + draft.data.result.id;
    const activation = await request(campaignUrl, pilotToken, 'PUT', { revision: 1, status: 'active' });
    assert.equal(activation.data.result.status, 'active');
    assert.equal(activation.data.billingEnabled, false);
    assert.equal(activation.data.servingEnabled, false);
    const preview = await request('/api/sponsored/search', null, 'POST', { value: 'mug' });
    assert.equal(preview.status, 200);
    assert.equal(preview.data.billingEnabled, false);
    assert.equal(preview.data.simulation, true);
    assert.equal(preview.data.sponsored[0]?.slug, shop.products.slug);
    assert.equal(preview.data.sponsored[0]?.label, 'Sponsored');
    assert.equal((await request('/api/sponsored/checkout', null, 'POST', { value: 'mug' })).status, 400);
    console.log('PASS development sponsored preview mounted and checkout placement refused');
    assert.equal((await check(campaignUrl + '/analytics', 200, pilotToken)).result.netSpendPaise, 0);
    await check(campaignUrl + '/analytics', 404, seller);
    console.log('PASS seller advertising mounted, pending and verified access, campaign, analytics and disabled billing');
    console.log('PASS live API, cold readiness, seller billing disabled, authorization and unsigned webhook rejection');

    const other = launch('jobs/queueWorker.js', { ...env, FINANCIAL_MONITOR_SCOPE: randomUUID() });
    await until('different worker scope', async () => other.lines().includes('Queue worker is running.'));
    await wait(6000);
    assert.ok((await check(operations, 503, admin)).alerts.includes('worker_missing'));
    await stop(other);
    const firstWorker = launch('jobs/queueWorker.js', env);
    const ready = async () => (await request('/ready')).status === 200;
    const healthy = async () => {
      const state = await request(operations, admin);
      return state.status === 200 && state.data.alerts.length === 0;
    };
    await until('separate worker ready', ready);
    assert.equal((await check('/ready', 200)).checks.recovery, 'ready');
    assert.equal((await check('/ready/operations', 503)).checks.messageRetention, 'ttl-conflict');
    await until('reconciliation ready', healthy);
    const state = await request(operations, admin);
    assert.match(state.headers.get('cache-control'), /no-store/);
    assert.equal(state.data.ready, true);
    const worker = launch('jobs/queueWorker.js', env);
    await until('rolling startup', async () => worker.lines().includes('Queue worker is running.'));
    await stop(firstWorker);
    // Stay ready beyond the previous worker's full lease and a further poll.
    for (let i = 0; i < 21; i++) {
      await wait(1000);
      await check('/ready', 200);
    }
    assert.ok(await healthy());
    console.log('PASS mismatched scope rejected and rolling worker replacement stayed ready');
    await jobs.pause();
    const pauseMs = await until('paused queue', async () =>
      (await request(operations, admin)).data.alerts?.includes('queue_paused'));
    assert.equal((await check('/ready', 503)).checks.fulfillment, 'unavailable');
    await check('/health', 200);
    assert.deepEqual(await probe(base, env.RENDER_GIT_COMMIT, { loopback: true }), ['probe-unavailable']);
    await jobs.resume();
    await until('queue resume', ready);
    console.log('PASS queue pause detected and resumed', { pauseMs });

    await stop(worker);
    const detectedMs = await until('worker loss', async () =>
      (await request(operations, admin)).data.alerts?.includes('worker_missing'));
    await check('/health', 200);
    await check('/ready', 503);
    const marker = randomUUID();
    const events = require('../models/FinancialEvent').collection;
    await events.insertOne({ _id: marker, lane: 'fulfillment', dueAt: new Date(Date.now() - 31000) });
    await Report.collection.insertOne({ _id: marker, open: true, alertedAt: new Date() });
    await until('financial signals', async () => {
      const { data } = await request(operations, admin);
      assert.ok(!JSON.stringify(data).includes(marker));
      return data.alerts?.includes('financial_review') && data.alerts.includes('fulfillment_overdue');
    });
    await events.deleteOne({ _id: marker });
    await Report.collection.deleteOne({ _id: marker });
    launch('jobs/queueWorker.js', env);
    const restoredMs = await until('worker replacement', healthy);
    await check('/ready', 200);
    console.log('PASS worker loss, overdue work, review flag and replacement', { detectedMs, restoredMs });
    assert.ok(!api.lines().includes(marker));
    for (const alert of ['queue_paused', 'worker_missing', 'fulfillment_overdue', 'financial_review']) {
      assert.ok(api.lines().split('\n').some(line => line.includes('[financial-monitor]') && line.includes(alert)),
        'Missing operational log for ' + alert);
    }
    await restart(async () => {
      await until('Redis outage', async () => (await request('/ready')).status === 503);
      await check('/health', 200);
    });
    // Redis has no persistence in this fixture. Require an actual replacement
    // schedule on the new server without restarting the API to register it.
    const { Queue } = require('bullmq');
    assert.equal(client.options.host, '127.0.0.1');
    assert.equal(client.options.port, Number(new URL(env.REDIS_URL).port));
    const orders = new Queue('auto-complete-orders', { connection: client });
    try {
      await until('automatic scheduler recovery', () =>
        require('../jobs/autoCompleteOrders').inspectSchedule(orders), 90000);
      await until('operations probe after Redis replacement', async () =>
        (await request('/ready/operations')).data.checks.orderScheduler === 'ready');
    } finally { await orders.close(); }
    await stop(api);
    // Keep the fixture until shutdown so crossing the hourly cleanup tick
    // cannot accidentally clear the conflict before the assertions above.
    await messages.dropIndex('createdAt_1');
    assert.deepEqual(await checkMongo(mongoose, 'offers_stage'), []);
    launch('server.js', env);
    await until('API restart', async () => {
      try { return await healthy() && await ready(); } catch { return false; }
    });
    console.log('PASS Redis outage, automatic schedule recreation and API restart recovery');
    await until('operations recovery', async () => (await request('/ready/operations')).status === 200);
    assert.deepEqual(await probe(base, env.RENDER_GIT_COMMIT, { loopback: true }), []);
    assert.deepEqual(await probe(base, '0'.repeat(40), { loopback: true }), ['revision-or-health']);
    console.log('PASS staging probe refused paused queue and wrong revision, accepted recovered API');
    const resumed = await check('/ready/operations', 200);
    assert.deepEqual(resumed.checks, { orderScheduler: 'ready', messageRetention: 'ready',
      orderCompletion: 'ready', reconciliation: 'ready', searchIndexes: 'ready' });
    for (const key of ['orderCompletion', 'messageRetention', 'oldestReconciliation']) {
      assert.ok(Number.isFinite(Date.parse(resumed.lastSuccessAt[key])));
    }
    const recovered = await check(ads + 'campaigns', 200, pilotToken);
    assert.equal(recovered.result.items[0].revision, 2);
    assert.equal(await db.collection('adSimHistory').countDocuments(), 2);
    assert.equal(await events.countDocuments(), 0);
    for (const name of ['orders', 'payments', 'sellerearnings', 'shipments', 'adSimLedger', 'payouts']) {
      assert.equal(await db.collection(name).countDocuments(), 0, 'Unexpected writes to ' + name);
    }
    await users.updateOne({ role: 'admin' }, { $inc: { authVersion: 1 } });
    await check(operations, 401, admin);
    console.log('PASS token revocation and zero payments, orders, ad debits or payouts');
  } finally {
    await Promise.all([...children].map(stop));
    await mongoose.disconnect();
  }
}

async function main() {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(!existsSync(resolve(root, '.env')), 'Use a clean backend copy without .env');
  process.env.FINANCIAL_SPLIT_WORKER = '1';
  process.env.QUEUE_START_WORKERS_IN_API = 'false';
  process.env.OFFER_CAMPAIGNS_ENABLED = 'false';
  process.env.RAZORPAYX_AUTO_PAYOUTS = 'false';
  process.env.OFFER_PROVIDER_CHECKS = 'off';
  await withReplica(uri => withRedis(require('../jobs/queueService'),
    instance => rehearse(uri, instance)), { compactCache: true });
  console.log('PASS isolated Offers release rehearsal');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
