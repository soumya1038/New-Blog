// Exercise the actual worker startup and graceful stop using isolated test
// credentials. No user environment file, outbound provider or delivery.
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const mongoose = require('mongoose');

async function childMain() {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(process.send);
  assert.match(process.env.MONGODB_URI, /^mongodb:\/\/127\.0\.0\.1:\d+\/financial_test_[a-f0-9]{32}\?replicaSet=check$/);
  assert.match(process.env.REDIS_URL, /^redis:\/\/:[a-f0-9]{64}@127\.0\.0\.1:\d+$/);
  const queue = require('../jobs/queueService');
  queue.enqueueEmailJob = async (name, payload, options) => {
    process.send({ notice: options.jobId });
  };
  const worker = require('../jobs/queueWorker');
  await worker.startWorker({ monitorCommands: true });
  const lanes = require('../jobs/financialRecovery').activeLanes();
  assert.deepEqual(lanes, ['fulfillment']);
  const stop = require('./financialLatency')(mongoose.connection.getClient(), 'worker');
  process.once('disconnect', () => process.exit(1));
  process.on('message', msg => {
    if (msg === 'drain') {
      stop();
      worker.gracefulShutdown('test');
    }
  });
  process.send({ ready: true });
}

async function launch(notice) {
  const env = process.env;
  const database = mongoose.connection.name;
  assert.match(database, /^financial_test_[a-f0-9]{32}$/);
  const child = fork(__filename, [], { windowsHide: true, execArgv: [], env: {
    SystemRoot: env.SystemRoot, PATH: env.PATH, TEMP: env.TEMP, TMP: env.TMP, NODE_ENV: 'test',
    MONGODB_URI: env.FINANCIAL_TEST_URI.replace('/?', '/' + database + '?'),
    REDIS_URL: env.REDIS_URL, JWT_SECRET: randomUUID(), ENCRYPTION_KEY: env.ENCRYPTION_KEY,
    QUEUE_ENABLED: 'true', QUEUE_START_WORKERS_IN_API: 'false',
    QUEUE_WORKER_MONGODB_MAX_POOL_SIZE: '10',
    QUEUE_CONCURRENCY_MARKETPLACE: env.QUEUE_CONCURRENCY_MARKETPLACE,
    OFFER_CAMPAIGNS_ENABLED: 'false', RAZORPAYX_AUTO_PAYOUTS: 'false',
  } });
  const exited = once(child, 'exit');
  let timer;
  const ready = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(Error('Worker startup timeout')), 45000);
    child.once('error', reject);
    child.once('exit', () => reject(Error('Worker exited before ready')));
    child.on('message', msg => {
      if (msg.ready) resolve();
      if (msg.notice) notice(msg.notice);
    });
  });
  try { await ready; } catch (error) { child.kill(); throw error; }
  finally { clearTimeout(timer); }
  return async (crash = false) => {
    assert.ok(child.connected, 'Worker exited unexpectedly');
    if (crash) child.kill('SIGKILL');
    else child.send('drain');
    const limit = setTimeout(() => child.kill('SIGKILL'), 30000);
    try {
      const [code] = await exited;
      if (!crash) assert.equal(code, 0, 'Worker failed to drain');
    } finally { clearTimeout(limit); }
  };
}

async function restartTest({ send, pending, notice, queue, emails, setOffline }) {
  const recovery = require('../jobs/financialRecovery');
  const { setTimeout: wait } = require('node:timers/promises');
  const Order = require('../models/Order');
  const Product = require('../models/Product');
  const Shipment = require('../models/Shipment');
  const Event = require('../models/FinancialEvent');
  const Earning = require('../models/SellerEarning');
  const productId = new mongoose.Types.ObjectId(), sellerId = new mongoose.Types.ObjectId();
  const labels = ['waiting', 'missed'];
  const orders = labels.map(label => Object.assign(pending(label), {
    settlementVersion: 1, platformFee: 0, shippingFee: 0,
    items: [{ productId, sellerId, type: 'physical', qty: 1, subtotal: 100,
      chargedMinor: 10000, eventDiscountMinor: 0, couponDiscountMinor: 0 }],
    sellerPricing: [{ sellerId: String(sellerId), grossMinor: 10000, platformRate: 500,
      gatewayRate: 200, platformMinor: 500, gatewayMinor: 200 }],
  }));
  await Product.collection.insertOne({ _id: productId, stats: { sales: 0 }, physical: { weight: 750 } });
  await Order.collection.insertMany(orders);
  assert.equal(queue.getBackgroundQueueStatus().workersStarted, false);
  recovery.start();
  assert.deepEqual(recovery.activeLanes(), ['provider']);
  let stop = await launch(notice);
  try {
    await stop(true);
    stop = null;
    assert.equal(await send(labels[0]), 200);
    setOffline(true);
    assert.equal(await send(labels[1]), 200);
    setOffline(false);
    await wait(5500);
    assert.equal(await Event.countDocuments({ lane: 'fulfillment', finishedAt: null }), 2);
    assert.equal(await Shipment.countDocuments(), 0);
    assert.equal(await Earning.countDocuments(), 2);
    const now = Date.now();
    stop = await launch(notice);
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline && await Event.exists({ finishedAt: null })) await wait(100);
    const elapsed = Date.now() - now;
    for (const label of labels) assert.equal(await send(label), 200);
    assert.equal(await Event.countDocuments({ finishedAt: null }), 0);
    assert.equal(await Event.countDocuments({ lane: 'fulfillment', attempts: 1, orderId: orders[1]._id }), 1);
    assert.equal(await Shipment.countDocuments(), 2);
    assert.equal(await Earning.countDocuments(), 2);
    assert.equal((await Product.findById(productId)).stats.sales, 2);
    for (const row of orders) {
      assert.equal(await Order.countDocuments({ _id: row._id, status: 'paid', total: 100 }), 1);
      assert.equal(await Shipment.countDocuments({ orderId: row._id, sellerId }), 1);
      assert.equal(await Earning.countDocuments({ orderId: row._id, sellerId, platformFee: 5,
        gatewayFee: 2, grossAmount: 100, netAmount: 93, currency: 'INR', status: 'pending' }), 1);
      assert.ok(emails.has('buyer-order-confirmed-' + row._id));
      assert.ok(emails.has('seller-new-order-' + row._id + '-' + sellerId));
    }
    assert.equal(emails.size, 4);
    console.log('PASS worker termination, API isolation, queued and missed jobs, replays', { elapsed });
  } finally {
    await recovery.stop();
    if (stop) await stop();
  }
}

module.exports = { launch, restartTest };
if (require.main === module) childMain().catch(error => {
  console.error('Worker test failed', error.name, error.code);
  process.exit(1);
});
