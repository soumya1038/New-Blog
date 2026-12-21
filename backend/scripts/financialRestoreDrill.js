// Bounded synthetic snapshot only. No external URI, archive or signing key input.
const assert = require('node:assert/strict');
const { createHmac, randomBytes, randomUUID, timingSafeEqual } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const mongoose = require('mongoose');
const { BSON } = mongoose.mongo;
const { withReplica } = require('./runRazorpayTestReplica');

assert.notEqual(process.env.NODE_ENV, 'production');
Object.assign(process.env, { NODE_ENV: 'test', OFFER_CAMPAIGNS_ENABLED: 'false', RAZORPAYX_AUTO_PAYOUTS: 'false',
  QUEUE_ENABLED: 'false', REDIS_URL: '', RATE_LIMIT_REDIS_URL: '', SHIPROCKET_EMAIL: '', SHIPROCKET_PASSWORD: '',
  RAZORPAY_WEBHOOK_SECRET: randomUUID(), ENCRYPTION_KEY: randomUUID() });

const Order = require('../models/Order');
const Event = require('../models/FinancialEvent');
const Shipment = require('../models/Shipment');
const Product = require('../models/Product');
const Coupon = require('../models/Coupon');
const Marker = require('../models/IdempotencyKey');
const Earning = require('../models/SellerEarning');
const { Report, Review } = require('../models/OfferReconciliation');
const models = [Order, Product, Coupon, Earning, Shipment, Event, Marker, Report, Review];
const dbName = 'restore_test_' + randomUUID().replaceAll('-', '');
const signingKey = randomBytes(32);
const seal = bytes => createHmac('sha256', signingKey).update(bytes).digest();
function unpack(bytes, signature) {
  assert.ok(timingSafeEqual(seal(bytes), signature), 'Snapshot integrity failure');
  const image = BSON.deserialize(bytes);
  assert.equal(image.dbName, dbName);
  assert.deepEqual(Object.keys(image.data), models.map(m => m.collection.name));
  return image.data;
}

async function isolated(work) {
  await withReplica(async uri => {
    await mongoose.connect(uri, { dbName, autoIndex: false, autoCreate: false });
    try {
      for (const model of models) {
        await model.createCollection();
        await model.createIndexes();
        assert.equal(await model.countDocuments(), 0);
      }
      await work();
    } finally { await mongoose.disconnect(); }
  });
}
const atomic = work => mongoose.connection.transaction(work, {
  readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' },
});
async function snapshot() {
  return atomic(async session => {
    const data = {};
    for (const model of models) data[model.collection.name] = await model.collection.find({}, { session }).toArray();
    return BSON.serialize({ dbName, data });
  });
}
async function restore(data, interrupt = false) {
  await atomic(async session => {
    for (const model of models) {
      const docs = data[model.collection.name];
      if (docs.length) await model.collection.insertMany(docs, { session });
      if (interrupt && model === Earning) throw Error('Injected restore interruption');
    }
  });
}

const id = () => new mongoose.Types.ObjectId();
const sellers = [id(), id()], products = [id(), id()];
const couponId = id();
const order = label => ({
  _id: id(), orderNumber: 'DR-' + label, status: 'pending_payment', currency: 'INR', buyerId: id(),
  settlementVersion: 1, platformFee: 0, shippingFee: 0, total: 200, couponDiscount: 10,
  payment: { razorpayOrderId: 'order_' + label, razorpayPaymentId: '', couponExpiresAt: new Date(Date.now() + 300000) },
  couponClaims: [{ code: 'ONLYA', amountPaise: 1000, couponId }],
  items: sellers.map((sellerId, i) => ({ sellerId, productId: products[i], type: 'physical', qty: 1,
    subtotal: i ? 100 : 110, chargedMinor: 10000, couponDiscountMinor: i ? 0 : 1000,
    appliedCode: i ? '' : 'ONLYA', eventDiscountMinor: 0 })),
  sellerPricing: sellers.map(sellerId => ({ sellerId: String(sellerId), grossMinor: 10000,
    platformRate: 500, gatewayRate: 200, platformMinor: 500, gatewayMinor: 200 })),
});
const complete = order('complete'), interrupted = order('interrupted');
const payment = label => ({ id: 'pay_' + label, order_id: 'order_' + label, amount: 20000,
  currency: 'INR', status: 'captured', captured: true });
require('razorpay');
require.cache[require.resolve('razorpay')].exports = class Fake {
  payments = { fetch: async key => payment(key.slice(4)) };
};
const queue = require('../jobs/queueService');
const notices = [];
queue.enqueueMarketplaceJob = async () => {}; // accepted, then lost
queue.enqueueEmailJob = async (_, payload, opts) => { notices.push(opts.jobId); };
const { listen, deliver } = require('./localPaymentWebhook');
const { fulfillOrderById } = require('../services/marketplaceFulfillmentService');
const { runBatch } = require('../jobs/financialRecovery');
async function captures(labels) {
  const server = await listen();
  try {
    for (const label of labels) {
      const status = await deliver(server.address().port, process.env.RAZORPAY_WEBHOOK_SECRET,
        { event: 'payment.captured', payload: { payment: { entity: payment(label) } } });
      assert.equal(status, 200);
    }
  } finally { server.close(); }
}
async function verifyMoney() {
  assert.equal(await Order.countDocuments({ status: 'paid', total: 200 }), 2);
  assert.equal(await Earning.countDocuments(), 4);
  for (const row of [complete, interrupted]) {
    for (const sellerId of sellers) {
      assert.equal(await Earning.countDocuments({ orderId: row._id, sellerId, currency: 'INR', status: 'pending',
        grossAmount: 100, gatewayFee: 2, platformFee: 5, netAmount: 93, eventCommission: 0 }), 1);
    }
  }
  assert.equal(await Coupon.countDocuments({ _id: couponId, usedCount: 2, reservedCount: 0, allocatedPaise: 2000 }), 1);
  assert.equal(await Product.countDocuments({ 'stats.sales': 2 }), 2);
}

async function drill(file) {
  let signature, saved;
  await isolated(async () => {
    await Product.collection.insertMany(products.map((_id, i) => ({
      _id, slug: 'dr-' + i, sellerId: sellers[i], stats: { sales: 0 }, physical: { weight: 700 },
    })));
    await Coupon.collection.insertOne({ _id: couponId, createdBy: sellers[0], code: 'ONLYA', usageLimit: 2,
      reservedCount: 2, usedCount: 0, allocatedPaise: 2000 });
    await Order.collection.insertMany([complete, interrupted]);
    await captures(['complete', 'interrupted', 'unknown']);
    await fulfillOrderById(complete._id);
    // Reject only the second seller's shipment and verify all shipment inserts roll back.
    await mongoose.connection.db.command({ collMod: Shipment.collection.name, validator: { sellerId: sellers[0] } });
    await assert.rejects(fulfillOrderById(interrupted._id), err => err.code === 121);
    assert.equal(await Shipment.countDocuments({ orderId: interrupted._id }), 0);
    assert.equal(await Marker.countDocuments({ key: 'order:' + interrupted._id + ':shipment-preparation' }), 0);
    assert.equal(await Event.countDocuments({ lane: 'fulfillment', finishedAt: null }), 1);
    assert.equal(notices.length, 3);
    await verifyMoney();
    // Advance due dates only in this fixture. The restore must preserve them.
    await Event.updateMany({ finishedAt: null }, { $set: { dueAt: new Date(0) } });
    const bytes = await snapshot();
    signature = seal(bytes);
    fs.writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 });
    saved = Date.now();
    console.log('PASS rollback on second seller shipment failure and consistent snapshot', { bytes: bytes.length });
  });
  // Source process and data directory have been removed by withReplica.
  const started = performance.now();
  await isolated(async () => {
    const bytes = fs.readFileSync(file);
    const corrupt = Buffer.from(bytes);
    corrupt[corrupt.length - 1] ^= 1;
    assert.throws(() => unpack(corrupt, signature), /integrity/);
    const data = unpack(bytes, signature);
    await assert.rejects(restore(data, true), /Injected restore/);
    for (const model of models) assert.equal(await model.countDocuments(), 0);
    await restore(data);
    const restoredMs = Math.round(performance.now() - started);
    await verifyMoney();
    assert.equal(await Shipment.countDocuments(), 2);
    const batches = await Promise.all([runBatch('fulfillment'), runBatch('fulfillment')]);
    assert.equal(batches[0].claimed + batches[1].claimed, 1);
    assert.equal(batches[0].retry + batches[1].retry, 0);
    const unmatched = await runBatch('provider');
    assert.equal(unmatched.retry, 1);
    assert.equal(await Report.countDocuments({ open: true, issues: 'unmatched_payment' }), 1);
    await captures(['complete', 'interrupted', 'unknown']);
    await Promise.all([fulfillOrderById(complete._id), fulfillOrderById(interrupted._id)]);
    await verifyMoney();
    assert.equal(await Event.countDocuments({ lane: 'fulfillment', finishedAt: null }), 0);
    assert.equal(await Shipment.countDocuments(), 4);
    assert.equal(await Shipment.countDocuments({ 'items.0.subtotal': 100 }), 4);
    // A late queue delivery must not create shipment records for a cancelled
    // order, even if it still has a historical payment timestamp.
    const cancelled = order('cancelled');
    cancelled.status = 'cancelled';
    cancelled.payment.paidAt = new Date();
    await Order.collection.insertOne(cancelled);
    await assert.rejects(require('../services/shipmentWorkflowService')
      .prepareShipmentsForOrder(cancelled._id), /no longer available/);
    assert.equal(await Shipment.countDocuments({ orderId: cancelled._id }), 0);
    assert.equal(notices.length, 6);
    assert.equal(new Set(notices).size, 6);
    console.log('PASS fresh replica, corrupt image rejection, rollback, replay, recovery and cancellation guard',
      { restoredMs, snapshotAgeMs: Date.now() - saved, verifiedMs: Math.round(performance.now() - started) });
  });
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lekhon-restore-'));
const file = path.join(dir, 'synthetic.bson');
drill(file).catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (fs.existsSync(file)) fs.unlinkSync(file);
  fs.rmdirSync(dir);
});
