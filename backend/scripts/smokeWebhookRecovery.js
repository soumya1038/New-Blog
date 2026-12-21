const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const { listen, deliver } = require('./localPaymentWebhook');
const Marker = require('../models/IdempotencyKey');
const { runOnce } = require('../services/idempotencyService');

async function startWorker() {
  const [config] = await once(process, 'message');
  assert.match(config.uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=[\w-]+$/);
  assert.match(config.dbName, /^variant_purchases_[a-f0-9]{32}$/);
  Object.assign(process.env, { NODE_ENV: 'test', OFFER_CAMPAIGNS_ENABLED: 'false',
    RAZORPAY_WEBHOOK_SECRET: config.secret, ENCRYPTION_KEY: randomUUID(), REDIS_URL: '', RATE_LIMIT_REDIS_URL: '' });
  await mongoose.connect(config.uri, { dbName: config.dbName, autoCreate: false, autoIndex: false });
  const pause = phase => {
    process.send(phase);
    return new Promise(() => {});
  };
  require('razorpay');
  require.cache[require.resolve('razorpay')].exports = class Fake {
    payments = { fetch: async () => {
      if (config.mode === 'before') return pause('before');
      return { ...config.entity, captured: true, amount: config.entity.amount + (config.mode === 'wrong' ? 1 : 0) };
    } };
  };
  require('../jobs/queueService').enqueueMarketplaceJob = async (name, payload, options) => {
    if (config.mode === 'after') return pause('after');
    assert.equal(name, 'fulfill-order');
    await mongoose.connection.db.collection('test_dispatch').insertOne({ _id: options.jobId });
  };
  const server = await listen();
  process.on('message', async command => {
    if (command === 'recover') process.send(await require('../jobs/financialRecovery').runBatch('provider'));
  });
  process.send(server.address().port);
}

if (require.main === module && process.send) {
  process.on('disconnect', () => process.exit(1));
  startWorker().catch(error => { console.error(error.name); process.exit(1); });
}

async function staleOwner() {
  const opts = { key: randomUUID(), scope: 'recovery-fixture' };
  let resume;
  const paused = new Promise(resolve => { resume = resolve; });
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const old = runOnce({ ...opts, handler: async () => { entered(); await paused; return { old: true }; } });
  await started;
  await Marker.updateOne({ key: opts.key }, { $set: { lockedUntil: new Date(0) } });
  await runOnce({ ...opts, handler: async () => ({ new: true }) });
  resume();
  await assert.rejects(old, /lease changed/);
  const result = await Marker.findOne({ key: opts.key }).lean();
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.response, { new: true });
}

module.exports = async function verifyRecovery(entity, orderId) {
  const uri = process.env.VARIANT_PURCHASE_TEST_URI;
  const dbName = mongoose.connection.name;
  const secret = randomUUID();
  const event = { event: 'payment.captured', payload: { payment: { entity } } };
  const key = 'razorpay:v2:payment-captured:' + entity.id;
  const children = [];
  const receive = async child => {
    const [message] = await once(child, 'message', { signal: AbortSignal.timeout(25000) });
    return message;
  };
  const launch = async mode => {
    const child = fork(__filename, [], { windowsHide: true,
      env: { NODE_ENV: 'test', SystemRoot: process.env.SystemRoot || '', PATH: process.env.PATH } });
    children.push(child);
    const ready = receive(child);
    child.send({ uri, dbName, secret, mode, entity });
    return { child, port: await ready };
  };
  const stop = async child => {
    if (child.exitCode !== null || child.signalCode) return;
    const exit = once(child, 'exit');
    child.kill('SIGKILL');
    await exit;
  };
  const interrupt = async (worker, phase, peer) => {
    const paused = receive(worker.child);
    const interrupted = deliver(worker.port, secret, event).catch(() => 'disconnected');
    assert.equal(await paused, phase);
    assert.equal(await deliver(peer.port, secret, event), 503);
    await stop(worker.child);
    assert.equal(await interrupted, 'disconnected');
    assert.equal(await deliver(peer.port, secret, event), 503);
    // Advance just the abandoned lease instead of waiting 15 minutes.
    const change = await Marker.updateOne({ key, status: 'processing' }, { $set: { lockedUntil: new Date(0) } });
    assert.equal(change.modifiedCount, 1);
    const events = require('../models/FinancialEvent');
    const expired = await events.updateOne({ owner: { $exists: true }, lane: 'provider' }, { $set: { dueAt: new Date(0) } });
    assert.equal(expired.modifiedCount, 1);
  };

  await Marker.init();
  await staleOwner();
  try {
    const [a, b, peer, wrong] = await Promise.all(['before', 'after', 'normal', 'wrong'].map(launch));
    assert.equal(await deliver(peer.port, secret, event, true), 400);
    assert.equal(await deliver(peer.port, randomUUID(), event), 400);
    const changed = structuredClone(event);
    changed.payload.payment.entity.amount--;
    assert.equal(await deliver(peer.port, secret, changed), 400);
    const earlyRefund = { event: 'refund.processed', payload: { refund: { entity: { id: 'rfnd_early',
      payment_id: entity.id, order_id: entity.order_id, currency: entity.currency,
      amount: entity.amount, status: 'processed' } } } };
    assert.equal(await deliver(peer.port, secret, earlyRefund), 503);
    assert.equal(await Marker.countDocuments({ key: 'razorpay:refund-processed:rfnd_early' }), 0);
    assert.equal(await Marker.countDocuments({ key }), 0);
    await interrupt(a, 'before', peer);
    assert.equal(await deliver(wrong.port, secret, event), 500);
    const Order = require('../models/Order');
    assert.equal((await Order.findById(orderId)).status, 'pending_payment');
    await interrupt(b, 'after', peer);
    const order = await Order.findById(orderId);
    assert.equal(order.status, 'paid');
    assert.equal(order.payment.razorpayPaymentId, entity.id);
    const earnings = require('../models/SellerEarning');
    assert.equal(await earnings.countDocuments({ orderId }), 1);
    // No third delivery. Another process must finish the abandoned work
    // after the two database leases expire, using the stored signed fields.
    const recovered = receive(peer.child);
    peer.child.send('recover');
    const batch = await recovered;
    assert.ok(batch.claimed >= 1);
    assert.equal(await Marker.countDocuments({ key, status: 'completed' }), 1);
    assert.equal(await mongoose.connection.db.collection('test_dispatch').countDocuments({ _id: 'fulfill-order-' + orderId }), 1);
    console.log('PASS independent worker recovered dispatch before the next webhook');
    assert.equal(await deliver(peer.port, secret, event), 200);
    const started = performance.now();
    const responses = await Promise.all(Array.from({ length: 100 }, (_, i) =>
      deliver(i % 2 ? peer.port : wrong.port, secret, event)));
    assert.ok(responses.every(status => status === 200));
    assert.equal(await Marker.countDocuments({ key, status: 'completed' }), 1);
    assert.equal(await earnings.countDocuments({ orderId }), 1);
    assert.equal(await mongoose.connection.db.collection('test_dispatch').countDocuments({ _id: 'fulfill-order-' + orderId }), 1);
    console.log('PASS raw signature, wrong amount, lease fencing, pre/post-commit process death and 100 duplicates in',
      Math.round(performance.now() - started), 'ms');
  } finally {
    await Promise.all(children.map(stop));
  }
};
