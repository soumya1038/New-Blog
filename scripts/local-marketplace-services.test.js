const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validate, ensureWorker } = require('./local-marketplace-services');

const env = {
  NODE_ENV: 'development', LOCAL_MARKETPLACE_SERVICES: 'true', REDIS_URL: 'redis://:example@127.0.0.1:6389',
  MONGODB_URI: 'mongodb://127.0.0.1/modern-blog', RAZORPAY_KEY_ID: 'rzp_test_fixture',
  OFFER_CAMPAIGNS_ENABLED: 'false', RAZORPAYX_AUTO_PAYOUTS: 'false', QUEUE_ENABLED: 'true',
  FINANCIAL_MONITOR_SCOPE: 'market-local-test', FINANCIAL_MONITOR_ENABLED: 'true',
  FINANCIAL_RECOVERY_ENABLED: 'true', OFFER_RECONCILIATION_ENABLED: 'true', QUEUE_START_WORKERS_IN_API: 'false',
};

test('local bootstrap rejects a wrong target, live credentials or billing and an unsplit worker', () => {
  validate(env);
  for (const change of [
    { NODE_ENV: 'production' }, { REDIS_URL: 'redis://:example@other:6389' }, { REDIS_URL: 'redis://127.0.0.1:6389' },
    { MONGODB_URI: 'mongodb://127.0.0.1/other' }, { RAZORPAY_KEY_ID: 'wrong' },
    { OFFER_CAMPAIGNS_ENABLED: 'true' }, { RAZORPAYX_AUTO_PAYOUTS: 'true' },
    { QUEUE_START_WORKERS_IN_API: 'true' }, { FINANCIAL_MONITOR_ENABLED: 'false' },
  ]) assert.throws(() => validate({ ...env, ...change }));
});

test('a surviving process or a live worker heartbeat rules out a second worker', async () => {
  const never = () => assert.fail('started a duplicate');
  let beat = 0;
  await ensureWorker({ live: async () => ++beat, running: () => false, start: never, pause: async () => {} });
  let polls = 0;
  await ensureWorker({ live: async () => ++polls === 3, running: () => true, start: never, pause: async () => {} });
  assert.equal(polls, 3);
  let starts = 0;
  await ensureWorker({ live: async () => starts > 0, running: () => false, start: () => starts++, pause: async () => {} });
  assert.equal(starts, 1);
  await assert.rejects(ensureWorker({ live: async () => false, running: () => true, start: never, pause: async () => {} }), /heartbeat/);
});

test('a restored heartbeat must advance or expire before recovering a missing PID', async () => {
  const beats = [10, 10, null, 20];
  let starts = 0;
  await ensureWorker({
    live: async () => beats.shift(), running: () => false, pause: async () => {},
    start: () => { assert.equal(beats.length, 1); starts++; },
  });
  assert.equal(starts, 1);
});
