const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
assert.notEqual(process.env.NODE_ENV, 'production');
Object.assign(process.env, {
  NODE_ENV: 'test', MONGODB_URI: 'mongodb://127.0.0.1:1/worker_unit_test',
  ENCRYPTION_KEY: randomUUID(), JWT_SECRET: randomUUID(), QUEUE_ENABLED: 'false',
  QUEUE_START_WORKERS_IN_API: 'false', FINANCIAL_RECOVERY_ENABLED: 'true',
  OFFER_CAMPAIGNS_ENABLED: 'false', RAZORPAYX_AUTO_PAYOUTS: 'false',
  REDIS_URL: '', SENTRY_DSN: '',
});
const recovery = require('../jobs/financialRecovery');
const queues = require('../jobs/queueService');
const { verifyFulfillmentIndexes } = require('../jobs/queueWorker');
const { validateEnvironment } = require('../utils/envValidation');

test('only the selected process starts each recovery lane', async t => {
  t.after(async () => { await recovery.stop(); });
  recovery.start();
  recovery.start();
  assert.deepEqual(recovery.activeLanes(), ['provider']);
  await recovery.stop();
  recovery.start('worker');
  assert.deepEqual(recovery.activeLanes(), ['fulfillment']);
  recovery.wakeFulfillment();
  await recovery.stop();
  assert.deepEqual(recovery.activeLanes(), []);
  process.env.QUEUE_START_WORKERS_IN_API = 'true';
  recovery.start();
  assert.deepEqual(recovery.activeLanes(), ['provider', 'fulfillment']);
  await recovery.stop();
  process.env.QUEUE_START_WORKERS_IN_API = 'false';
  process.env.FINANCIAL_RECOVERY_ENABLED = 'false';
  recovery.start('worker');
  recovery.start();
  assert.deepEqual(recovery.activeLanes(), []);
});

test('a denied recovery query changes readiness until the same lane succeeds', async t => {
  const before = process.env.FINANCIAL_RECOVERY_ENABLED;
  process.env.FINANCIAL_RECOVERY_ENABLED = 'true';
  t.after(async () => { await recovery.stop(); process.env.FINANCIAL_RECOVERY_ENABLED = before; });
  let denied = true;
  const query = { lean() { return this; }, async maxTimeMS() {
    if (denied) throw Object.assign(Error('private details'), { code: 8000 });
    return null;
  } };
  t.mock.method(require('../models/FinancialEvent'), 'findOneAndUpdate', () => query);
  const logs = t.mock.method(console, 'error', () => {});
  const ticks = [];
  t.mock.method(global, 'setTimeout', fn => { ticks.push(fn); return { unref() { return this; } }; });
  recovery.start('worker');
  assert.equal(recovery.status(), 'checking');
  await ticks.shift()();
  assert.equal(recovery.status(), 'unavailable');
  assert.deepEqual(logs.mock.calls[0].arguments[1], { lane: 'fulfillment', code: 8000 });
  denied = false;
  await ticks.shift()();
  assert.equal(recovery.status(), 'ready');
});

test('a producer-only API refuses local fallback without Redis', async () => {
  await assert.rejects(queues.enqueueMarketplaceJob('fulfill-order', { orderId: 'never-run' }), /requires Redis/);
  assert.equal(queues.getBackgroundQueueStatus().ready, false);
  assert.deepEqual(queues.getBackgroundQueueStatus().marketplaceFallback, { pending: 0, active: 0, rejected: 0 });
});

test('worker requires complete and unique operation, earning and shipment keys', async t => {
  const keys = [
    [require('../models/IdempotencyKey'), { key: 1 }],
    [require('../models/Shipment'), { orderId: 1, sellerId: 1, provider: 1 }],
    [require('../models/SellerEarning'), { orderId: 1, sellerId: 1 }],
  ];
  const entries = keys.map(([model, key]) => {
    const entry = { unique: true, key };
    t.mock.method(model.collection, 'indexes', async () => [entry]);
    return entry;
  });
  await verifyFulfillmentIndexes();
  for (const entry of entries) {
    entry.unique = false;
    await assert.rejects(verifyFulfillmentIndexes(), /Missing required unique index/);
    entry.unique = true;
    entry.partialFilterExpression = { open: true };
    await assert.rejects(verifyFulfillmentIndexes(), /Missing required unique index/);
    delete entry.partialFilterExpression;
  }
  delete entries[1].key.provider;
  await assert.rejects(verifyFulfillmentIndexes(), /Shipment/);
});

test('worker pool accepts only bounded positive integers', () => {
  for (const size of ['0', '-1', '0.5', '501', 'abc', '20']) {
    const { errors } = validateEnvironment({ profile: 'worker',
      env: { ...process.env, QUEUE_WORKER_MONGODB_MAX_POOL_SIZE: size } });
    assert.equal(errors.some(message => message.includes('QUEUE_WORKER_MONGODB_MAX_POOL_SIZE')), size !== '20');
  }
});
