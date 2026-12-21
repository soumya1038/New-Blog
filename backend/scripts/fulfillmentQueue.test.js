const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: turn } = require('node:timers/promises');
const { Job } = require('bullmq');
const { randomUUID } = require('node:crypto');
assert.notEqual(process.env.NODE_ENV, 'production');
Object.assign(process.env, { NODE_ENV: 'test', QUEUE_ENABLED: 'false', REDIS_URL: '',
  ENCRYPTION_KEY: randomUUID(), QUEUE_CONCURRENCY_MARKETPLACE: '2',
  OFFER_CAMPAIGNS_ENABLED: 'false', RAZORPAYX_AUTO_PAYOUTS: 'false' });
const queue = require('../jobs/queueService');
const service = require('../services/marketplaceFulfillmentService');
const status = () => queue.getBackgroundQueueStatus().marketplaceFallback;

test('the installed queue library accepts the stable dispatch key', async t => {
  const orderId = '0123456789abcdef01234567';
  const validate = opts => Job.prototype.validateOptions.call({ opts }, { data: '{}' });
  assert.throws(() => validate({ jobId: 'fulfill-order:' + orderId }), /Custom Id/);
  const keys = [];
  t.mock.method(queue, 'enqueueMarketplaceJob', async (name, payload, options) => {
    assert.equal(name, 'fulfill-order');
    assert.equal(payload.orderId, orderId);
    validate(options);
    keys.push(options.jobId);
  });
  for (let i = 0; i < 2; i++) await service.enqueueOrderFulfillment({ _id: orderId });
  assert.deepEqual(keys, Array(2).fill('fulfill-order-' + orderId));
});

test('concurrency, duplicate suppression, backpressure and draining', async t => {
  let release, active = 0, peak = 0;
  const done = new Promise(resolve => { release = resolve; });
  const seen = new Set();
  t.mock.method(service, 'fulfillOrderById', async id => {
    peak = Math.max(peak, ++active);
    await done;
    active--;
    seen.add(id);
  });
  const put = id => queue.enqueueMarketplaceJob('fulfill-order', { orderId: id }, { jobId: 'test-' + id });
  await put(0);
  assert.equal((await put(0)).deduped, true);
  for (let i = 1; i < 258; i++) await put(i);
  await assert.rejects(put(258), /capacity/);
  assert.deepEqual(status(), { pending: 256, active: 2, rejected: 1 });
  await turn();
  assert.equal(active, 2);
  release();
  for (let i = 0; i < 300 && status().active; i++) await turn();
  assert.equal((await put(258)).queued, true);
  await turn();
  assert.equal(peak, 2);
  assert.equal(seen.size, 259);
  assert.deepEqual(status(), { pending: 0, active: 0, rejected: 1 });
});
