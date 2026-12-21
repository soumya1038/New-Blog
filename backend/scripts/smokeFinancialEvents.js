// Use a disposable loopback replica set only. Real HTTP, Mongo and workers.
// Provider calls and outbound mail are simulated. Optional Redis is disposable.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setTimeout: wait } = require('node:timers/promises');
const { monitorEventLoopDelay, performance } = require('node:perf_hooks');
const mongoose = require('mongoose');
const { listen, deliver } = require('./localPaymentWebhook');
assert.notEqual(process.env.NODE_ENV, 'production');
const secret = randomUUID();
Object.assign(process.env, { NODE_ENV: 'test', OFFER_CAMPAIGNS_ENABLED: 'false',
  QUEUE_ENABLED: 'false', SHIPROCKET_EMAIL: '', SHIPROCKET_PASSWORD: '',
  RAZORPAY_WEBHOOK_SECRET: secret, ENCRYPTION_KEY: randomUUID(), REDIS_URL: '', RATE_LIMIT_REDIS_URL: '',
  RAZORPAYX_AUTO_PAYOUTS: 'false', PAYMENT_WEBHOOK_RATE_LIMIT_MAX: '100000' });
const Event = require('../models/FinancialEvent');
const Order = require('../models/Order');
const Product = require('../models/Product');
const Earning = require('../models/SellerEarning');
const { Report } = require('../models/OfferReconciliation');
const id = () => new mongoose.Types.ObjectId();
const entity = suffix => ({ id: 'pay_' + suffix, order_id: 'order_' + suffix, status: 'captured',
  amount: 10000, currency: 'INR', captured: true, notes: { private: 'never-store' } });
const capture = suffix => ({ event: 'payment.captured', payload: { payment: { entity: entity(suffix) } } });
const pending = suffix => ({ _id: id(), orderNumber: 'TEST-' + suffix, buyerId: id(), currency: 'INR',
  total: 100, status: 'pending_payment', payment: { razorpayOrderId: 'order_' + suffix, razorpayPaymentId: '' }, items: [] });
require('razorpay');
require.cache[require.resolve('razorpay')].exports = class Fake {
  payments = { fetch: async key => entity(key.slice(4)),
    fetchRefund: async (payment_id, id) => ({ payment_id, id, amount: 10000, currency: 'INR', status: 'processed' }) };
};
const faults = process.env.FINANCIAL_REDIS_FAULTS === '1';
const deliveries = [];
if (faults) {
  assert.ok(process.env.FINANCIAL_TEST_REDIS_BIN && !process.argv.includes('--failover'));
  assert.ok(!require.cache[require.resolve('../jobs/queueService')]);
  require('../utils/mailService').sendGenericNotificationEmail = async (email, name, message) => {
    deliveries.push([email, message.subject]);
  };
}
const queue = require('../jobs/queueService');
const physical = faults || (process.env.FINANCIAL_PHYSICAL === '1' && !!process.env.FINANCIAL_LOAD_RPS && !process.argv.includes('--failover'));
const localDispatch = queue.enqueueMarketplaceJob;
const useRedis = physical && Boolean(process.env.FINANCIAL_TEST_REDIS_BIN);
const split = process.env.FINANCIAL_SPLIT_WORKER === '1';
if (split) {
  assert.ok(useRedis && !faults, 'Split worker requires a physical Redis load test');
  const slots = process.env.FINANCIAL_TEST_WORKER_SLOTS || '2';
  assert.ok(['1', '2', '3', '4'].includes(slots));
  process.env.QUEUE_CONCURRENCY_MARKETPLACE = slots;
  console.log('Dedicated marketplace concurrency', slots);
}
let redis;
const emails = new Set();
let dispatches = 0, notices = 0, offline = false;
let maxWaiting = 0, maxActive = 0;
queue.enqueueMarketplaceJob = async (...args) => {
  dispatches++;
  if (physical) {
    assert.equal(args[0], 'fulfill-order');
    assert.equal(args[2].jobId, 'fulfill-order-' + args[1].orderId);
    if (offline) throw Error('Synthetic queue outage');
    const result = await localDispatch(...args);
    const { pending, active } = queue.getBackgroundQueueStatus().marketplaceFallback;
    maxWaiting = Math.max(maxWaiting, pending);
    maxActive = Math.max(maxActive, active);
    assert.ok(result.mode === (useRedis ? 'bullmq' : 'fallback') && result.queued);
    return result;
  }
  if (offline) throw Error('Synthetic queue outage');
};
if (!faults) queue.enqueueEmailJob = async (name, payload, options) => {
  assert.ok(!split, 'Unexpected fulfillment on API process');
  notices++;
  if (physical) emails.add(options.jobId);
};
const { runBatch } = require('../jobs/financialRecovery');

async function exercise(send, port) {
  assert.equal(await send('late', true), 400);
  assert.equal(await Event.countDocuments(), 0);
  assert.equal(await send('late'), 200);
  const row = await Event.findOne({ issue: 'unmatched_payment' }).lean();
  assert.ok(row && !row.message.includes('never-store'));
  assert.equal(require('../services/financialEvents').captureReference(entity('late')),
    require('node:crypto').createHash('sha256').update('event:' + row._id).digest('hex').slice(0, 12));
  const report = 'event:' + row._id;
  assert.equal((await Report.findById(report)).open, true);
  assert.equal(await send('late'), 200);
  assert.equal((await Event.findById(row._id)).attempts, 1);
  const order = pending('late');
  const productId = id();
  order.items.push({ productId, sellerId: id(), type: 'digital', qty: 1, subtotal: 100 });
  await Product.collection.insertOne({ _id: productId, stats: { sales: 0 } });
  await Order.collection.insertOne(order);
  async function recover(lane, retries) {
    await Event.updateMany({ lane, finishedAt: null }, { $set: { dueAt: new Date(0) } });
    const batches = await Promise.all([runBatch(lane), runBatch(lane)]);
    assert.equal(batches[0].claimed + batches[1].claimed, 1);
    assert.equal(batches[0].retry + batches[1].retry, retries);
  }
  const validator = validator => mongoose.connection.db.command({ collMod: Event.collection.name, validator });
  await validator({ lane: 'provider' });
  await recover('provider', 1);
  assert.equal((await Order.findById(order._id)).status, 'pending_payment');
  assert.equal(dispatches, 0);
  await validator({});
  offline = true;
  await assert.rejects(require('../services/marketplaceFulfillmentService')
    .enqueueOrderFulfillment(pending('legacy')), /Synthetic queue outage/);
  dispatches = 0;
  await recover('provider', 0);
  const due = await Event.findOne({ lane: 'fulfillment', orderId: order._id }).lean();
  assert.ok(due.attempts === 0 && due.dueAt <= new Date());
  offline = false;
  assert.equal((await Order.findById(order._id)).status, 'paid');
  assert.equal((await Report.findById(report)).open, false);
  assert.equal((await Event.findById(row._id)).message, undefined);
  assert.equal(dispatches, 1);
  assert.equal(await send('late'), 200);
  assert.equal(dispatches, 1);
  const { enqueueOrderFulfillment } = require('../services/marketplaceFulfillmentService');
  offline = true;
  const claim = { owner: randomUUID(), attempts: 1, dueAt: new Date(Date.now() + 120000) };
  await Event.updateOne({ _id: due._id }, { $set: claim });
  assert.equal((await enqueueOrderFulfillment(order)).durable, true);
  assert.deepEqual(await Event.findById(due._id).lean(), { ...due, ...claim });
  await Event.updateOne({ _id: due._id }, { $unset: { owner: '' } });
  await recover('fulfillment', 0);
  const finished = await Event.findById(due._id).lean();
  assert.equal((await enqueueOrderFulfillment(order)).durable, true);
  assert.deepEqual(await Event.findById(due._id).lean(), finished);
  offline = false;
  console.log('PASS expedited initial rejection, active lease and completion preserved');
  assert.equal((await Product.findById(productId)).stats.sales, 1);
  assert.equal(await Earning.countDocuments({ orderId: order._id, grossAmount: 100 }), 1);
  assert.equal(notices, 2);
  assert.equal(await Event.countDocuments({ finishedAt: null }), 0);
  console.log('PASS unmatched capture, transaction rollback, report closure, queue loss, one sale and earning');
  const refund = suffix => deliver(port, secret, { event: 'refund.processed', payload: { refund: { entity: {
    id: 'rfnd_' + suffix, payment_id: 'pay_' + suffix, amount: 10000, currency: 'INR', status: 'processed',
  } } } });
  const early = pending('early');
  early.items = order.items;
  await Order.collection.insertOne(early);
  assert.equal(await refund('early'), 200);
  assert.equal(await Report.countDocuments({ open: true, issues: 'unmatched_refund' }), 1);
  assert.equal(await send('early'), 200);
  await recover('provider', 0);
  await recover('fulfillment', 0);
  assert.equal((await Order.findById(early._id)).status, 'refunded');
  assert.equal((await Product.findById(productId)).stats.sales, 1);
  assert.equal(await Earning.countDocuments({ orderId: early._id }), 0);
  assert.equal(await Report.countDocuments({ open: true }), 0);
  assert.equal(await refund('late'), 200);
  assert.equal(await refund('late'), 200);
  assert.equal((await Product.findById(productId)).stats.sales, 0);
  assert.equal(await Earning.countDocuments({ orderId: order._id, status: 'reversed' }), 1);
  console.log('PASS refund before capture, skipped stale fulfillment and duplicate reversal');
  assert.equal(await send('tamper'), 200);
  await Event.updateOne({ finishedAt: null }, { $set: { seal: '0'.repeat(64) } });
  await Order.collection.insertOne(pending('tamper'));
  await recover('provider', 1);
  assert.equal(await Report.countDocuments({ open: true, issues: 'event_integrity' }), 1);
  assert.equal(await Order.countDocuments({ status: 'paid' }), 0);
  console.log('PASS replay integrity check and alert');
  const duplicate = pending('second');
  duplicate.payment.razorpayOrderId = 'order_shared';
  await Order.collection.insertMany([pending('shared'), duplicate]);
  assert.equal(await send('shared'), 200);
  assert.equal(await Report.countDocuments({ open: true, issues: 'unmatched_payment' }), 1);
  assert.equal(await Order.countDocuments({ status: 'paid' }), 0);
  assert.equal(await Earning.countDocuments({ status: 'pending' }), 0);
  console.log('PASS ambiguous linkage stays under review with no financial posting');
  const { runDatabaseOnce } = require('../services/idempotencyService');
  const Marker = require('../models/IdempotencyKey');
  const key = 'fixture:prior-operation';
  let calls = 0;
  const retry = () => runDatabaseOnce({ key, scope: 'fixture', handler: async () => { calls++; } });
  await Marker.create({ key, scope: 'fixture', status: 'processing', lockedUntil: new Date(Date.now() + 60000) });
  await assert.rejects(retry, /still in progress/);
  assert.equal(calls, 0);
  await Marker.updateOne({ key }, { $set: { lockedUntil: new Date(0) } });
  await retry();
  const completed = await Marker.findOne({ key }).lean();
  assert.equal(completed.status, 'completed');
  await retry();
  assert.deepEqual(await Marker.findOne({ key }).lean(), completed);
  assert.equal(calls, 1);
  console.log('PASS active, expired and already completed database operations');
}

// Sample only counters. Never collect command payloads or customer data.
function sampleRedisLoad(redis, stats, before, rows, rate, observations) {
  const lag = monitorEventLoopDelay({ resolution: 20 });
  lag.enable();
  const snapshot = db => ({
    at: performance.now(), cpu: process.cpuUsage(), loop: performance.eventLoopUtilization(),
    operations: Object.values(db.opLatencies).reduce((sum, v) => sum + v.ops, 0),
    latencyUs: Object.values(db.opLatencies).reduce((sum, v) => sum + v.latency, 0),
    commits: db.transactions.totalCommitted, aborts: db.transactions.totalAborted,
    journalSyncUs: db.wiredTiger?.log?.['log sync time duration (usecs)'],
    journalSyncs: db.wiredTiger?.log?.['log sync operations'],
  });
  let previous = snapshot(before);
  let active;
  const sample = async () => {
    const start = performance.now();
    const counts = await redis.jobs.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed', 'paused');
    const dbStart = performance.now();
    const redisMs = Math.ceil(dbStart - start);
    const db = await stats();
    const dbStatusMs = Math.ceil(performance.now() - dbStart);
    if (rows.length > 10000) {
      // Exclude the latest interval so out-of-order completions can settle.
      await require('./financialJobTimings').collect(redis, rows, observations,
        Math.min(rows.length, dispatches - rate * 30));
    }
    const now = snapshot(db);
    const elapsed = now.at - previous.at;
    const delta = k => now[k] - previous[k];
    const meanMs = (time, count) => delta(count) > 0 ? Math.round(delta(time) / delta(count)) / 1000 : null;
    console.info(JSON.stringify({ counts, dispatches, observedJobs: observations.length, elapsedMs: Math.round(elapsed), redisMs,
      dbStatusMs, connections: db.connections.current,
      dbMeanMs: meanMs('latencyUs', 'operations'), journalSyncMeanMs: meanMs('journalSyncUs', 'journalSyncs'),
      commits: delta('commits'), aborts: delta('aborts'),
      loopBusyPct: Math.round(performance.eventLoopUtilization(now.loop, previous.loop).utilization * 100),
      loopMaxMs: Math.ceil(lag.max / 1e6),
      cpuMs: Math.round((now.cpu.user + now.cpu.system - previous.cpu.user - previous.cpu.system) / 1000),
      rssMiB: Math.ceil(process.memoryUsage().rss / 1048576) }));
    lag.reset();
    previous = now;
  };
  let samplingError;
  const timer = setInterval(() => {
    if (!active) active = sample().catch(error => {
      samplingError ||= error;
      console.warn('Redis load sampling failed');
    })
      .finally(() => { active = undefined; });
  }, 30000);
  return async () => {
    clearInterval(timer);
    lag.disable();
    await active;
    if (samplingError) throw samplingError;
  };
}

async function load(port, rate) {
  if (physical) {
    assert.equal(process.env.FINANCIAL_RECEIPTS, '1');
    assert.notEqual(process.env.FINANCIAL_DRAIN, '1');
  }
  const seconds = Number(process.env.FINANCIAL_SECONDS || 60);
  assert.ok(Number.isInteger(rate) && rate > 0 && rate <= 200);
  assert.ok(Number.isInteger(seconds) && seconds >= 10 && seconds <= 1800 && rate * seconds <= 60000);
  const rows = Array.from({ length: seconds * rate }, (_, i) => pending(i));
  if (process.env.FINANCIAL_RECEIPTS === '1') {
    const productId = id(), sellerId = id();
    for (const order of rows) Object.assign(order, {
      settlementVersion: 1, shippingFee: 0, platformFee: 0,
      items: [{ productId, sellerId, type: physical ? 'physical' : 'digital', qty: 1, subtotal: 100,
        chargedMinor: 10000, eventDiscountMinor: 0, couponDiscountMinor: 0 }],
      sellerPricing: [{ sellerId: String(sellerId), grossMinor: 10000, platformRate: 500,
        gatewayRate: 200, platformMinor: 500, gatewayMinor: 200 }],
    });
    await Product.collection.insertOne({ _id: productId, physical: { weight: 750 }, stats: { sales: 0 } });
  }
  await Order.collection.insertMany(rows);
  const stats = () => mongoose.connection.db.admin().serverStatus();
  const before = await stats();
  const lag = monitorEventLoopDelay({ resolution: 10 });
  lag.enable();
  const pool = [];
  const onCheckout = e => pool.push(e.durationMS);
  const client = mongoose.connection.getClient();
  client.on('connectionCheckedOut', onCheckout);
  const utilization = performance.eventLoopUtilization();
  const cpu = process.cpuUsage();
  if (physical) {
    const recovery = require('../jobs/financialRecovery');
    recovery.start();
    if (split) assert.deepEqual(recovery.activeLanes(), ['provider']);
  }
  const observations = [];
  const stopSampling = redis && sampleRedisLoad(redis, stats, before, rows, rate, observations);
  const stopLatency = redis && require('./financialLatency')(client, process.env.FINANCIAL_SPLIT_WORKER === '1' ? 'api' : 'shared');
  let traffic;
  try {
    if (process.env.FINANCIAL_ADS_OVERLAP === '1') console.log('[offers] start integrated traffic');
    traffic = await require('./financialTraffic')({ rate, count: rows.length, port, secret, template: entity(0) });
  } finally { stopLatency?.(); await stopSampling?.(); }
  const { samples, elapsedMs, peak, errors, statusCounts, startedAt } = traffic;
  if (physical) {
    // Allow the real one-minute grace plus time to recover rejected dispatches.
    const deadline = Date.now() + 150000;
    while (Date.now() < deadline && await Event.exists({ lane: 'fulfillment', finishedAt: null })) {
      await wait(100);
    }
  }
  const used = process.cpuUsage(cpu);
  const busy = performance.eventLoopUtilization(utilization).utilization;
  lag.disable();
  client.off('connectionCheckedOut', onCheckout);
  pool.sort((a,b) => a - b);
  const windows = [];
  for (let i = 0; i < samples.length; i += rate * 30) {
    const window = samples.slice(i, i + rate * 30).sort((a,b) => a - b);
    windows.push(window[Math.ceil(window.length * .95) - 1]);
  }
  samples.sort((a,b) => a - b);
  const after = await stats();
  const paid = await Order.countDocuments({ status: 'paid' });
  const completed = await Event.countDocuments({ lane: 'provider', finishedAt: { $ne: null } });
  const backlog = await Event.countDocuments({ lane: 'fulfillment', finishedAt: null });
  const percentile = p => samples[Math.ceil(samples.length * p) - 1];
  console.log(JSON.stringify({ rate, seconds, elapsedMs, peak, errors, paid, completed, backlog, dispatches,
    maxWaiting, maxActive, localQueue: queue.getBackgroundQueueStatus().marketplaceFallback,
    statusCounts, p95By30s: windows, loopBusyPct: Math.round(busy * 100),
    loopP99ms: Math.ceil(lag.percentile(99) / 1e6), checkouts: pool.length,
    poolP95ms: pool[Math.ceil(pool.length * .95) - 1],
    p95: percentile(.95), p99: percentile(.99), cpuMs: Math.round((used.user + used.system) / 1000),
    rssMiB: Math.round(process.memoryUsage().rss / 1048576), connections: after.connections.current,
    commits: after.transactions.totalCommitted - before.transactions.totalCommitted,
    aborts: after.transactions.totalAborted - before.transactions.totalAborted,
    bytesIn: after.network.bytesIn - before.network.bytesIn }));
  assert.equal(errors, 0);
  for (const count of [paid, completed, dispatches]) assert.equal(count, rows.length);
  assert.equal(backlog, physical ? 0 : rows.length);
  assert.equal(await require('../models/IdempotencyKey').countDocuments({
    scope: 'razorpay-webhook-payment', status: 'completed' }), rows.length);
  assert.equal(await Report.countDocuments({ open: true }), 0);
  if (process.env.FINANCIAL_RECEIPTS === '1') {
    const remaining = new Map(rows.map(row => [String(row._id), row.orderNumber]));
    const sellerId = rows[0].items[0].sellerId;
    for await (const entry of Earning.collection.find({})) {
      const key = String(entry.orderId);
      assert.ok(remaining.has(key) && remaining.get(key) === entry.orderNumber);
      assert.ok(entry.sellerId.equals(sellerId));
      assert.deepEqual([entry.currency, entry.grossAmount, entry.platformFee, entry.gatewayFee,
        entry.eventCommission, entry.netAmount, entry.status], ['INR', 100, 5, 2, 0, 93, 'pending']);
      remaining.delete(key);
    }
    assert.equal(remaining.size, 0);
    console.log('PASS every receipt matched one earning, seller, fees, currency and net');
  }
  if (process.env.FINANCIAL_DRAIN === '1') {
    const started = performance.now();
    let claimed = 0;
    // Preserve the real one-minute grace and the worker's polling intervals.
    while (claimed < rows.length && performance.now() - started < 180000) {
      const batch = await runBatch('fulfillment');
      assert.equal(batch.retry, 0);
      claimed += batch.claimed;
      if (claimed < rows.length) await wait(batch.claimed ? 250 : 5000);
    }
    const remaining = await Event.countDocuments({ finishedAt: null });
    console.log({ claimed, notices, remaining, drainMs: Math.ceil(performance.now() - started) });
    assert.equal(remaining, 0);
    assert.equal(notices, rows.length * (rows[0].items.length ? 2 : 1));
  }
  if (redis) {
    const deadline = Date.now() + 10000;
    const retained = Math.min(rows.length, 10000);
    while (Date.now() < deadline) {
      const state = await redis.jobs.getJobCounts('active', 'waiting', 'failed', 'delayed', 'completed');
      if (state.completed === retained && !state.active && !state.waiting && !state.delayed) break;
      await wait(100);
    }
    const counts = await redis.jobs.getJobCounts('active', 'waiting', 'failed', 'delayed', 'completed', 'paused');
    const info = await redis.client.info();
    console.log(JSON.stringify({ counts, redis: info.match(/redis_version:([^\r\n]+)/)[1],
      peakBytes: Number(info.match(/used_memory_peak:(\d+)/)[1]) }));
    assert.equal(counts.completed, retained);
    assert.equal(counts.failed + counts.waiting + counts.active + counts.delayed + counts.paused, 0);
  }
  const fulfillment = physical && await verifyPhysical(rows, rate, startedAt);
  const jobs = redis && await require('./financialJobTimings')(redis, rows, rate, startedAt, observations);
  if (physical) assert.ok(fulfillment.every(ms => ms > 0 && ms <= 1000), 'Physical fulfillment exceeded 1s p95');
  if (jobs) assert.ok(jobs.every(w => w.total <= 1000), 'Redis completion exceeded 1s p95');
  assert.ok(percentile(.95) <= 500, 'Exceeded local 500 ms p95 target');
  assert.ok(windows.every(ms => ms <= 500), 'Exceeded 500 ms in a 30-second window');
}

async function verifyPhysical(rows, rate, startedAt) {
  const times = [];
  const indices = new Map(rows.map((row, i) => [String(row._id), i]));
  const { productId, sellerId } = rows[0].items[0];
  assert.equal((await Product.findById(productId).lean()).stats.sales, rows.length);
  assert.equal(notices, rows.length * 2);
  for await (const event of Event.collection.find({ lane: 'fulfillment' })) {
    const i = indices.get(String(event.orderId));
    assert.ok(Number.isInteger(i) && !times[i] && event.finishedAt instanceof Date);
    times[i] = Math.ceil(event.finishedAt.getTime() - startedAt - i * 1000 / rate);
  }
  assert.equal(times.filter(Number.isFinite).length, rows.length);
  for await (const shipment of require('../models/Shipment').collection.find({})) {
    const i = indices.get(String(shipment.orderId));
    assert.ok(Number.isInteger(i) && shipment.sellerId.equals(sellerId));
    assert.ok(shipment.buyerId.equals(rows[i].buyerId));
    assert.equal(shipment.status, 'credentials_required');
    assert.equal(shipment.items.length, 1);
    assert.ok(shipment.items[0].productId.equals(productId));
    assert.equal(shipment.items[0].subtotal, 100);
    assert.equal(shipment.packageSnapshot.totalWeightGrams, 750);
    assert.ok(emails.has('buyer-order-confirmed-' + shipment.orderId));
    assert.ok(emails.has('seller-new-order-' + shipment.orderId + '-' + sellerId));
    indices.delete(String(shipment.orderId));
  }
  assert.equal(indices.size, 0);
  const p95By30s = [];
  const percentile = (values, p) => values.sort((a,b) => a-b)[Math.ceil(values.length*p)-1];
  for (let i = 0; i < times.length; i += 30 * rate) {
    p95By30s.push(percentile(times.slice(i, i + 30 * rate), .95));
  }
  console.log(JSON.stringify({ shipments: rows.length, notices, p95By30s,
    fulfillmentP95: percentile(times, .95), fulfillmentP99: percentile(times, .99) }));
  return p95By30s;
}

async function failover(send, cluster) {
  const Coupon = require('../models/Coupon');
  const service = require('../services/financialEvents');
  const original = service.recordFulfillment;
  const order = pending('election');
  const couponId = id(), sellerId = id(), productId = id();
  await Coupon.init();
  await Coupon.collection.insertOne({ _id: couponId, code: 'ONLY', createdBy: sellerId,
    reservedCount: 1, usedCount: 0, usageLimit: 1, allocatedPaise: 1000 });
  await Product.collection.insertOne({ _id: productId, stats: { sales: 0 } });
  Object.assign(order, { settlementVersion: 1, shippingFee: 0, platformFee: 0, couponDiscount: 10,
    couponClaims: [{ code: 'ONLY', couponId, amountPaise: 1000 }],
    items: [{ productId, sellerId, type: 'digital', qty: 1, subtotal: 110, appliedCode: 'ONLY',
      chargedMinor: 10000, couponDiscountMinor: 1000, eventDiscountMinor: 0 }],
    sellerPricing: [{ sellerId: String(sellerId), grossMinor: 10000, platformRate: 500,
      gatewayRate: 200, platformMinor: 500, gatewayMinor: 200 }],
  });
  order.payment.couponExpiresAt = new Date(Date.now() + 300000);
  await Order.collection.insertOne(order, { writeConcern: { w: 'majority' } });
  const afterCommit = process.argv.includes('--after-commit');
  const duringElection = process.argv.includes('--during-election');
  assert.ok(!(afterCommit && duringElection));
  const dispatch = queue.enqueueMarketplaceJob;
  let attempts = 0, electedMs, interruptedAt, election, verified = false;
  if (afterCommit) queue.enqueueMarketplaceJob = async () => {
    // Lose both the current primary and the first dispatch. The durable
    // consumer must still find this fully committed order on its own.
    if (interruptedAt !== undefined) throw Error('Queue remains offline');
    interruptedAt = performance.now();
    electedMs = await cluster.interrupt();
    const coupon = await Coupon.findById(couponId).readConcern('majority');
    assert.deepEqual([coupon.reservedCount, coupon.usedCount], [0, 1]);
    assert.equal((await Order.findById(order._id).readConcern('majority')).status, 'paid');
    assert.equal(await Earning.countDocuments({ netAmount: 93 }).readConcern('majority'), 1);
    assert.equal(await Event.countDocuments({ lane: 'fulfillment', finishedAt: null }).readConcern('majority'), 1);
    verified = true;
    throw Error('Synthetic queue outage');
  };
  service.recordFulfillment = async (paid, session) => {
    if (++attempts === 1 && !afterCommit) {
      // Interrupt after the three writes and before dispatch insertion.
      assert.ok(session.inTransaction());
      assert.equal(await Earning.countDocuments({ orderId: order._id }).session(session), 1);
      assert.equal((await Coupon.findById(couponId).session(session)).usedCount, 1);
      interruptedAt = performance.now();
      if (duringElection) {
        // Resume as soon as the process exits, while the replica still has
        // no primary. Do not mask a driver timeout by waiting for election.
        let resume;
        const stopped = new Promise(resolve => { resume = resolve; });
        election = cluster.interrupt(resume);
        await Promise.race([stopped, election]);
        return original(paid, session);
      }
      electedMs = await cluster.interrupt();
      const stored = await Order.findById(order._id).readConcern('majority');
      const coupon = await Coupon.findById(couponId).readConcern('majority');
      assert.equal(stored.status, 'pending_payment');
      assert.deepEqual([coupon.reservedCount, coupon.usedCount], [1, 0]);
      assert.equal(await Earning.countDocuments({}).readConcern('majority'), 0);
      assert.equal(await Event.countDocuments({ lane: 'fulfillment' }).readConcern('majority'), 0);
      assert.equal(await Event.countDocuments({ lane: 'provider', finishedAt: null }).readConcern('majority'), 1);
      verified = true;
    }
    return original(paid, session);
  };
  let status;
  try {
    status = await send('election');
    if (duringElection) {
      electedMs = await election;
      verified = Number.isFinite(electedMs);
    }
    if (status !== 200) {
      // Exercise the real due date if the driver surfaced the interruption.
      const deadline = Date.now() + (duringElection ? 150000 : 35000);
      while (Date.now() < deadline && !await Event.exists({ lane: 'provider', finishedAt: { $ne: null } })) {
        await wait(1000);
        await runBatch('provider');
      }
    }
  } finally {
    service.recordFulfillment = original;
    queue.enqueueMarketplaceJob = dispatch;
  }
  assert.ok(verified && (afterCommit ? attempts === 1 : attempts > 1), 'Expected verified primary replacement');
  assert.equal(await Event.countDocuments({ lane: 'provider', finishedAt: { $ne: null } }), 1);
  const settledMs = Math.ceil(performance.now() - interruptedAt);
  const rejoinedMs = await cluster.rejoin(mongoose.connection.name, order._id);
  if (afterCommit) {
    const deadline = Date.now() + 75000;
    while (Date.now() < deadline && !await Event.exists({ lane: 'fulfillment', finishedAt: { $ne: null } })) {
      await wait(1000);
      await runBatch('fulfillment');
    }
    assert.equal(await Event.countDocuments({ finishedAt: null }), 0);
    assert.equal((await Product.findById(productId)).stats.sales, 1);
    assert.equal(notices, 2);
    console.log('PASS missed dispatch recovered on real deadline', { fulfillmentMs: Math.ceil(performance.now() - interruptedAt) });
  }
  const replay = await Promise.all(Array.from({ length: 20 }, () => send('election')));
  assert.ok(replay.every(code => code === 200));
  const coupon = await Coupon.findById(couponId);
  assert.deepEqual([coupon.reservedCount, coupon.usedCount, coupon.allocatedPaise], [0, 1, 1000]);
  assert.equal(await Earning.countDocuments(), 1);
  assert.equal(await Earning.countDocuments({ orderId: order._id, sellerId, netAmount: 93, grossAmount: 100,
    platformFee: 5, gatewayFee: 2, status: 'pending' }), 1);
  assert.equal(await Event.countDocuments({ lane: 'fulfillment', orderId: order._id }), 1);
  assert.equal(dispatches, afterCommit ? 0 : 1);
  console.log('PASS primary loss, majority state, settlement, rejoin and 20 replays',
    { afterCommit, duringElection, status, attempts, electedMs, settledMs, rejoinedMs });
}

async function main(uri, cluster) {
  if (!cluster) assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=[\w-]+$/);
  // The disposable replica parent owns cleanup even if the driver stalls
  // during index creation before this script has generated any requests.
  const setupTimer = setTimeout(() => {
    console.error('Timed out preparing financial test database before traffic');
    process.exit(1);
  }, 180000).unref();
  await mongoose.connect(uri, { dbName: 'financial_test_' + randomUUID().replaceAll('-', ''), maxPoolSize: split ? 20 : 30,
    monitorCommands: useRedis,
    ...((cluster || useRedis) && { serverSelectionTimeoutMS: 10000, waitQueueTimeoutMS: 10000, socketTimeoutMS: 45000 }) });
  let server;
  try {
    const models = [Event, Order, Product, Earning, Report, require('../models/IdempotencyKey')];
    if (physical) models.push(require('../models/Shipment'));
    await Promise.all(models.map(m => m.init()));
    server = await listen();
    clearTimeout(setupTimer);
    const send = (suffix, tamper) => deliver(server.address().port, secret, capture(suffix), tamper,
      cluster ? 60000 : 15000);
    if (cluster) await failover(send, cluster);
    else if (useRedis) await require('./financialTestRedis').withRedis(queue, async instance => {
      redis = instance;
      if (faults) return require('./financialRedisFaults')({ redis, send, pending, deliveries, queue });
      const notice = key => {
        notices++;
        emails.add(key);
      };
      if (split && process.env.FINANCIAL_WORKER_RESTART === '1') {
        return require('./financialSplitWorker').restartTest({
          send, pending, notice, queue, emails, setOffline: value => { offline = value; },
        });
      }
      const stop = split && await require('./financialSplitWorker').launch(notice);
      try { await load(server.address().port, Number(process.env.FINANCIAL_LOAD_RPS)); }
      finally {
        await require('../jobs/financialRecovery').stop();
        if (stop) await stop();
      }
    });
    else if (process.env.FINANCIAL_LOAD_RPS) await load(server.address().port, Number(process.env.FINANCIAL_LOAD_RPS));
    else await exercise(send, server.address().port);
  } finally {
    server?.close();
    await mongoose.disconnect();
  }
}
const run = process.argv[2] === '--failover' ? require('./financialTestCluster').withCluster(main)
  : main(process.env.FINANCIAL_TEST_URI);
run.catch(error => { console.error(error); process.exitCode = 1; });
