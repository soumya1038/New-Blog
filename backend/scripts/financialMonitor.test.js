const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomBytes } = require('node:crypto');
process.env.NODE_ENV = 'test';
process.env.ENCRYPTION_KEY = randomBytes(32).toString('hex');
const { validateEnvironment } = require('../utils/envValidation');
const { evaluate } = require('../jobs/financialMonitor');

const now = 100000;
const counts = { active: 1, waiting: 2, delayed: 0, failed: 0, paused: 0 };
const overdue = { provider: 0, fulfillment: 0 };
const status = overrides => evaluate({ counts, overdue, workerAt: now, scheduler: true, paused: false, ...overrides }, now);

test('a worker signal is time bounded and critical queue states block readiness', () => {
  assert.equal(status({ workerAt: now - 14999 }).ready, true);
  for (const workerAt of [null, NaN, now - 15000, now + 3000]) {
    assert.deepEqual(status({ workerAt }).alerts, ['worker_missing']);
    assert.equal(status({ workerAt }).ready, false);
  }
  assert.equal(status({ paused: true }).ready, false);
  assert.equal(status({ counts: { ...counts, paused: 2 } }).ready, false);
  assert.throws(() => status({ counts: { ...counts, waiting: undefined } }));
});

test('review, delay and retry alerts are independent from readiness and redact input', () => {
  const result = status({ open: { _id: 'private' }, stalled: true,
    overdue: { provider: 30000, fulfillment: 29999 }, counts: { ...counts, failed: 1, extra: 'private' } });
  assert.deepEqual(result.alerts, ['job_failed', 'provider_overdue', 'financial_review', 'reconciliation_stalled']);
  assert.equal(result.ready, true);
  assert.ok(!JSON.stringify(result).includes('private'));
  assert.deepEqual(status({ overdue: { provider: 0, fulfillment: 30000 } }).alerts, ['fulfillment_overdue']);
  assert.deepEqual(status({ scheduler: false }).alerts, ['order_schedule_unhealthy']);
  assert.deepEqual(status({}).alerts, []);
});

test('opt-in monitoring requires a defined worker scope and split recovery', () => {
  const env = { NODE_ENV: 'test', ENCRYPTION_KEY: process.env.ENCRYPTION_KEY,
    JWT_SECRET: randomBytes(32).toString('hex'), MONGODB_URI: 'mongodb://127.0.0.1/test',
    FINANCIAL_MONITOR_ENABLED: 'true', FINANCIAL_MONITOR_SCOPE: 'local-release',
    QUEUE_START_WORKERS_IN_API: 'false', REDIS_URL: 'redis://127.0.0.1:6379' };
  const validate = changes => validateEnvironment({ profile: 'worker', env: { ...env, ...changes } }).ok;
  assert.equal(validate({}), true);
  for (const change of [{ FINANCIAL_MONITOR_ENABLED: 'yes' }, { FINANCIAL_MONITOR_SCOPE: '' },
    { QUEUE_START_WORKERS_IN_API: 'true' }, { QUEUE_ENABLED: 'false' }, { REDIS_URL: '' },
    { FINANCIAL_RECOVERY_ENABLED: 'false' }, { OFFER_RECONCILIATION_ENABLED: 'false' }]) {
    assert.equal(validate(change), false);
  }
});
