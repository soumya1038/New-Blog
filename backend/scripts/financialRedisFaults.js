// Called only by the isolated signed-webhook fixture. All Redis state may
// disappear. Only the SMTP boundary and provider payment fetch are simulated.
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const mongoose = require('mongoose');
const Event = require('../models/FinancialEvent');
const Order = require('../models/Order');
const Product = require('../models/Product');
const User = require('../models/User');
const Shipment = require('../models/Shipment');
const Earning = require('../models/SellerEarning');
const { Report } = require('../models/OfferReconciliation');
const { enqueueOrderFulfillment } = require('../services/marketplaceFulfillmentService');

async function until(label, check, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await wait(100);
  }
  throw Error('Timed out waiting for ' + label);
}

module.exports = async function verify({ redis, send, pending, deliveries, queue }) {
  const sellerId = new mongoose.Types.ObjectId(), productId = new mongoose.Types.ObjectId();
  const labels = ['accepted', 'offline', 'slow', 'retry'];
  const orders = labels.map(label => Object.assign(pending(label), {
    settlementVersion: 1, shippingFee: 0, platformFee: 0,
    items: [{ productId, sellerId, type: 'physical', qty: 1, subtotal: 100,
      chargedMinor: 10000, eventDiscountMinor: 0, couponDiscountMinor: 0 }],
    sellerPricing: [{ sellerId: String(sellerId), grossMinor: 10000, platformRate: 500,
      gatewayRate: 200, platformMinor: 500, gatewayMinor: 200 }],
  }));
  await User.init();
  await User.collection.insertMany([sellerId, ...orders.map(o => o.buyerId)].map(_id =>
    ({ _id, username: String(_id), email: _id + '@example.invalid' })));
  await Product.collection.insertOne({ _id: productId, stats: { sales: 0 }, physical: { weight: 750 } });
  await Order.collection.insertMany(orders);
  const event = i => Event.findOne({ lane: 'fulfillment', orderId: orders[i]._id }).lean();
  const jobId = i => 'fulfill-order-' + orders[i]._id;
  const done = i => async () => (await event(i))?.finishedAt;
  const capture = async i => assert.equal(await send(labels[i]), 200);
  const { jobs, client, restart } = redis;

  await jobs.pause();
  await capture(0);
  assert.ok(await jobs.getJob(jobId(0)));
  const accepted = await event(0);
  assert.ok(accepted.dueAt - accepted.createdAt >= 59990);
  require('../jobs/financialRecovery').start();
  await restart(async () => {
    await until('disconnection', () => !queue.getBackgroundQueueStatus().ready);
    await capture(1);
    await until('failed notification while offline', async () => (await event(1))?.issue === 'fulfillment_pending');
    const failed = await event(1);
    assert.equal(failed.attempts, 1);
    assert.equal(deliveries.length, 0);
    assert.equal(await Shipment.countDocuments({ orderId: orders[1]._id }), 1);
    assert.equal((await enqueueOrderFulfillment(orders[1])).durable, true);
    assert.deepEqual(await event(1), failed, 'repeat dispatch must preserve backoff');
  });
  await until('worker reconnect', () => queue.getBackgroundQueueStatus().ready);
  assert.equal(await jobs.getJob(jobId(0)), undefined);
  await until('recovery of rejected dispatch', done(1), 20000);
  const recovered = await event(1);
  console.log('PASS Redis restart and recovery after notification failure', {
    attempts: recovered.attempts, elapsedMs: recovered.finishedAt - recovered.createdAt,
  });

  // Redis remains connected long enough for a late write after producer timeout.
  await client.call('CLIENT', 'PAUSE', 3200, 'ALL');
  await capture(2);
  const slow = await event(2);
  assert.ok(slow.dueAt <= new Date() || slow.attempts > 0 || slow.finishedAt);
  await until('late Redis write', async () => (await jobs.getJob(jobId(2)))?.isCompleted());
  await until('late dispatch recovery', done(2));
  console.log('PASS producer timeout and late delivery', { attempts: (await event(2)).attempts });

  // Reject only this order's first shipment. Let BullMQ retry on its own clock.
  const validate = validator => mongoose.connection.db.command({ collMod: Shipment.collection.name, validator });
  await validate({ orderId: { $ne: orders[3]._id } });
  await capture(3);
  await until('delayed retry', async () => (await jobs.getJob(jobId(3)))?.isDelayed());
  assert.equal(await Shipment.countDocuments({ orderId: orders[3]._id }), 0);
  assert.ok(!(await done(3)()));
  await validate({});
  await until('automatic retry', async () => (await jobs.getJob(jobId(3)))?.isCompleted(), 25000);
  assert.equal((await jobs.getJob(jobId(3))).attemptsMade, 2);
  await until('lost accepted job', done(0), 80000);
  await Promise.all(labels.map((_, i) => capture(i)));
  await until('both notification workers', () => deliveries.length >= orders.length * 2);
  assert.equal(deliveries.length, orders.length * 2);
  for (const order of orders) {
    assert.equal(await Shipment.countDocuments({ orderId: order._id, buyerId: order.buyerId, sellerId }), 1);
    assert.equal(await Earning.countDocuments({ orderId: order._id, sellerId, grossAmount: 100,
      platformFee: 5, gatewayFee: 2, netAmount: 93, currency: 'INR', status: 'pending' }), 1);
    for (const recipient of [sellerId, order.buyerId]) assert.equal(deliveries.filter(([address, subject]) =>
      address === recipient + '@example.invalid' && subject.includes(order.orderNumber)).length, 1);
  }
  assert.equal(await Order.countDocuments({ status: 'paid' }), 4);
  assert.equal((await Product.findById(productId)).stats.sales, 4);
  assert.equal(await Shipment.countDocuments(), 4);
  assert.equal(await Earning.countDocuments(), 4);
  assert.equal(await Event.countDocuments({ finishedAt: null }), 0);
  assert.equal(await Report.countDocuments({ open: true }), 0);
  console.log('PASS retry, accepted job loss, duplicate captures, 4 sales, shipments and earnings, 8 notices',
    { lostJobMs: (await event(0)).finishedAt - accepted.createdAt });
};
