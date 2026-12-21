const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: turn } = require('node:timers/promises');
const { randomUUID } = require('node:crypto');
assert.notEqual(process.env.NODE_ENV, 'production');
Object.assign(process.env, { NODE_ENV: 'test', QUEUE_ENABLED: 'false', REDIS_URL: '',
  ENCRYPTION_KEY: randomUUID(), OFFER_CAMPAIGNS_ENABLED: 'false', RAZORPAYX_AUTO_PAYOUTS: 'false' });

test('workers share a turn for the same product only, even after a failed sale', async t => {
  const operations = require('../services/idempotencyService');
  const Order = require('../models/Order');
  const queue = require('../jobs/queueService');
  t.mock.method(queue, 'enqueueEmailJob', async () => {});
  t.mock.method(operations, 'runOnce', ({ handler }) => handler());
  t.mock.method(Order, 'findById', id => ({ lean: async () => ({
    _id: id, status: 'paid', payment: { paidAt: new Date() }, settlementVersion: 1,
    items: [{ productId: id === 'C' ? 'different' : 'shared', qty: 1, type: 'digital' }],
  }) }));
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  const entries = [];
  t.mock.method(operations, 'runDatabaseOnce', async op => {
    entries.push(op.key);
    if (entries.length === 1 && op.key.startsWith('order:A:')) {
      await blocked;
      throw Error('transaction rolled back');
    }
  });
  const { fulfillOrderById } = require('../services/marketplaceFulfillmentService');
  const results = Promise.allSettled(['A', 'B', 'C', 'D'].map(fulfillOrderById));
  await turn();
  const during = entries.slice();
  release();
  const completed = await results;
  assert.deepEqual(during, ['order:A:product-sales:shared', 'order:C:product-sales:different']);
  assert.deepEqual(entries.slice(2), ['order:B:product-sales:shared', 'order:D:product-sales:shared']);
  assert.deepEqual(completed.map(r => r.status), ['rejected', 'fulfilled', 'fulfilled', 'fulfilled']);
  assert.match(completed[0].reason.message, /rolled back/);
  await fulfillOrderById('A');
  assert.equal(entries.at(-1), 'order:A:product-sales:shared');
});
