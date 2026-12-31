// A single synthetic purchase and a bounded, authenticated BSON restore.
// Only the local replica helper supplies connections. Never use an application URI.
const assert = require('node:assert/strict');
const { createHmac, randomBytes, randomUUID, timingSafeEqual } = require('node:crypto');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const mongoose = require('mongoose');
const { BSON, ObjectId } = mongoose.mongo;
const { withReplica } = require('./runRazorpayTestReplica');

assert.equal(process.env.NODE_ENV, 'test');
Object.assign(process.env, {
  OFFER_CAMPAIGNS_ENABLED: 'false', RAZORPAYX_AUTO_PAYOUTS: 'false', OFFER_PROVIDER_CHECKS: 'off',
  QUEUE_ENABLED: 'false', REDIS_URL: '', RATE_LIMIT_REDIS_URL: '', SHIPROCKET_EMAIL: '', SHIPROCKET_PASSWORD: '',
  RAZORPAY_KEY_ID: 'rzp_test_rehearsal', RAZORPAY_KEY_SECRET: randomUUID(), ENCRYPTION_KEY: randomUUID(),
  RAZORPAY_WEBHOOK_SECRET: randomUUID(), COMMISSION_RATE: '5', RAZORPAY_FEE_RATE: '2',
  PLATFORM_TRANSACTION_FEE: '0', FREE_SHIPPING_THRESHOLD: '1000',
});
const capture = { id: 'pay_test_combined', order_id: 'order_test_combined', currency: 'INR',
  amount: 9450, status: 'captured', captured: true };
let creations = 0;
require('razorpay');
require.cache[require.resolve('razorpay')].exports = class {
  orders = { create: async ({ amount }) => {
    assert.equal(amount, capture.amount);
    creations++;
    return { id: capture.order_id, amount };
  } };
  payments = { fetch: async () => capture };
};
const queue = require('../jobs/queueService');
queue.enqueueMarketplaceJob = async () => {};
queue.enqueueEmailJob = async () => {};
const { fixture, seed } = require('./smokeAdPreview');
const { setup, transaction, saveCampaign } = require('../services/adCampaignSimulation');
const { credit, reverse, reconcile } = require('../services/adSimulationLedger');
const { simulations, analytics } = require('../services/adClickSimulation');
const { eligibility } = require('../services/moderationEvidence');
const { ModerationEvidence } = require('../models/marketplaceModeration');
const { canonicalHash } = require('../utils/catalogSchemaRules');
const coupons = require('../controllers/couponController');
const payments = require('../controllers/paymentController');
const Order = require('../models/Order');
const Earning = require('../models/SellerEarning');
const Coupon = require('../models/Coupon');
const buyer = new ObjectId(), actorKey = randomBytes(32), backupKey = randomBytes(32);
const signing = bytes => createHmac('sha256', backupKey).update(bytes).digest();

async function isolated(work) {
  await withReplica(async uri => {
    await mongoose.connect(uri, { dbName: 'ad_preview_test', autoCreate: false, autoIndex: false });
    try {
      const db = mongoose.connection.db;
      await setup(db);
      for (const model of [Order, Coupon, Earning, require('../models/CouponHold'), require('../models/Cart'),
        require('../models/FinancialEvent'), require('../models/IdempotencyKey')]) await model.createIndexes();
      await work(db);
    } finally {
      await mongoose.disconnect();
    }
  });
}

async function action(handler, id, body, expected = 200) {
  const res = { code: 200, status(n) { this.code = n; return this; }, json(data) { this.data = data; } };
  await handler({ user: { _id: id }, body, query: {}, params: {}, app: { get: () => null },
    get: key => key.toLowerCase() === 'idempotency-key' ? 'combined-order-request' : '' }, res);
  assert.equal(res.code, expected, res.data?.message);
  return res.data;
}

async function publishFixture(db) {
  // Test data in the regular marketplace document shapes. No QC decision is made here.
  const row = fixture(1), seller = row.users._id;
  delete row.adPreviewCampaigns;
  row.users.isVerified = true;
  row.sellerapplications.payoutMethod = { type: 'upi', upiId: 'fixture' };
  row.adPreviewSellers.availablePaise = 0;
  // Keep checkout evidence bound to a supported physical category on restore.
  row.products.category = ['Handmade and local goods'];
  Object.assign(row.products.physical, { shippingFee: 0, estimatedDeliveryDays: 7, returnWindowDays: 14,
    shippingZones: ['India'], weight: 500 });
  const flag = row.moderationflags;
  flag.evidenceId = new ObjectId();
  flag.snapshot.product = { category: row.products.category, currency: 'INR', physical: { ...row.products.physical } };
  const terms = { returnWindowDays: 14, floorPricePaise: 9000 };
  Object.assign(flag.snapshot.compilation.listing.offers[0], terms);
  Object.assign(row.catalogoffers, terms);
  flag.fingerprint = row.cataloglistings.approval.fingerprint = canonicalHash(flag.snapshot);
  row.cataloglistings.verifiedDelivery = { scope: 'domestic_only', destinationPincodes: ['110001'],
    sellingStates: ['Delhi'] };
  await seed(db, [row]);
  await require('../models/StoreSettings').collection.insertOne({ sellerId: seller, storeName: 'Test shop' });
  const account = await eligibility(seller, null);
  assert.equal(account.ready, true);
  const record = { flagId: flag._id, fingerprint: flag.fingerprint, validUntil: row.products.qcValidUntil,
    eligibility: { verified: true, version: account.version } };
  await ModerationEvidence.collection.insertOne({ _id: flag.evidenceId, ...record,
    evidenceHash: canonicalHash(JSON.parse(JSON.stringify(record))) });
  return row;
}

async function purchase(db) {
  const row = await publishFixture(db);
  const seller = row.users._id, productId = String(row.products._id);
  const ad = simulations(db, actorKey);
  await credit(db, seller, 'combined-funding', 1000);
  const campaign = await saveCampaign(db, seller, { requestId: 'combined-ad', terms: {
    startsAt: new Date(Date.now() - 60000).toISOString(), endsAt: new Date(Date.now() + 3600000).toISOString(),
    placement: 'search', campaignType: 'automatic', pacing: 'even', dailyBudgetPaise: 500, defaultBidPaise: 300,
    scope: [{ productId, offerId: 'offer-1', listingId: 'listing-1' }],
  } });
  await saveCampaign(db, seller, { revision: 1, status: 'active' }, campaign.id);
  const view = await ad.render(buyer, { placement: 'search', query: 'Mug', slots: 1 });
  assert.equal(view.status, 'ok');
  const slot = { impressionId: view.impressionId, slotId: view.sponsored[0].slotId };
  assert.equal((await ad.click(buyer, slot)).outcome, 'charged');
  const shippingAddress = { country: 'India', pin: '110001', city: 'Delhi', state: 'Delhi',
    name: 'Test Buyer', phone: '9999900000', addressLine1: '1 Sample Lane' };
  const terms = { code: 'COMBINED10', usageLimit: 1, applicableProducts: [productId], states: ['Delhi'],
    discountType: 'flat', discountValue: 10, validUntil: new Date(Date.now() + 3600000).toISOString() };
  await action(coupons.createCoupon, seller, terms, 201);
  const items = [{ productId, qty: 1 }];
  const hold = await action(coupons.holdCoupons, buyer, { codes: [terms.code], cartItems: items, shippingAddress });
  const pay = await action(payments.createPaymentOrder, buyer, { items, shippingAddress, couponCodes: [terms.code],
    couponHoldId: hold.holdId, couponQuote: hold.couponQuote, total: 1, commissionRate: 0 });
  assert.equal(pay.amount, 9450);
  assert.equal(pay.breakdown.platformFee, 4.5);
  const orderId = new ObjectId(pay.orderId);
  assert.equal(await ad.attribute(orderId, campaign.id), false);
  const proof = { orderId: String(orderId), razorpay_payment_id: capture.id, razorpay_order_id: capture.order_id,
    razorpay_signature: createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(capture.order_id + '|' + capture.id).digest('hex') };
  await action(payments.verifyPayment, buyer, proof);
  assert.equal(await ad.attribute(orderId, campaign.id), true);
  return { seller, slot, campaignId: campaign.id, proof, orderId };
}

async function verify(db, { seller, slot, campaignId, orderId, proof }) {
  const ad = simulations(db, actorKey);
  await action(payments.verifyPayment, buyer, proof);
  assert.equal((await ad.click(buyer, slot)).replay, true);
  assert.equal(await ad.attribute(orderId, campaignId), false);
  assert.equal(await credit(db, seller, 'combined-funding', 1000), 'replay');
  const order = await Order.findById(orderId);
  assert.deepEqual([order.status, order.total, order.couponDiscount, order.items[0].qcOfferId,
    order.items[0].couponDiscountMinor, order.items[0].chargedMinor], ['paid', 94.5, 10, 'offer-1', 1000, 9000]);
  const coupon = await Coupon.findOne({ code: 'COMBINED10' });
  assert.deepEqual([coupon.usedCount, coupon.reservedCount, coupon.allocatedPaise], [1, 0, 1000]);
  assert.equal((await db.collection('catalogoffers').findOne({ _id: 'offer-1' })).stock, 4);
  assert.equal((await db.collection('products').findOne({ sellerId: seller })).physical.stock, 4);
  const earnings = await Earning.find({ orderId, sellerId: seller });
  assert.deepEqual(earnings.map(r => [r.grossAmount, r.platformFee, r.gatewayFee, r.eventCommission, r.netAmount]),
    [[90, 4.5, 1.8, 0, 83.7]]);
  const report = await analytics(db, seller, campaignId);
  assert.deepEqual([report.impressions, report.clicks.charged, report.netSpendPaise, report.paidOrders], [1, 1, 100, 1]);
  assert.deepEqual(await transaction(db, (session, now) => reconcile(db, session, seller, now)),
    { ok: true, paused: false, availablePaise: 900 });
  assert.equal(creations, 1);
}

async function snapshot(db) {
  const collections = (await db.listCollections({}, { nameOnly: true }).toArray())
    .map(c => c.name).filter(name => !name.startsWith('system.')).sort();
  return transaction(db, async (session, savedAt) => {
    const data = [];
    for (const name of collections) {
      const documents = await db.collection(name).find({}, { session }).limit(101).toArray();
      assert.ok(documents.length <= 100);
      if (documents.length) data.push({ name, documents });
    }
    const bytes = BSON.serialize({ dbName: db.databaseName, savedAt, data });
    assert.ok(bytes.length < 1024 * 1024);
    return bytes;
  });
}

async function restore(db, bytes, signature, interrupt = false) {
  assert.ok(timingSafeEqual(signing(bytes), signature), 'Invalid snapshot');
  const { dbName, data } = BSON.deserialize(bytes);
  assert.equal(dbName, db.databaseName);
  assert.ok(data.some(row => row.name === 'adSimLedger') && data.some(row => row.name === 'orders'));
  for (const { name } of data) {
    assert.equal(await db.collection(name).countDocuments({}), 0, 'Nonempty restore target');
  }
  await transaction(db, async session => {
    for (const { name, documents } of data) {
      await db.collection(name).insertMany(documents, { session });
      if (interrupt && name === 'orders') throw Error('Interrupted restore');
    }
  });
}

async function drill(file) {
  let refs, signature;
  await isolated(async db => {
    refs = await purchase(db);
    await verify(db, refs);
    const bytes = await snapshot(db);
    signature = signing(bytes);
    fs.writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 });
    console.log('PASS sponsored click, coupon, payment, settlement and attribution');
  });
  const start = Date.now();
  // A second, empty replica is created only after the source is removed.
  await isolated(async db => {
    const bytes = fs.readFileSync(file);
    const corrupted = Buffer.from(bytes);
    corrupted[80] ^= 1;
    await assert.rejects(restore(db, corrupted, signature), /Invalid snapshot/);
    await assert.rejects(restore(db, bytes, signature, true), /Interrupted restore/);
    for (const name of ['orders', 'adSimLedger', 'adSimClicks', 'coupons']) {
      assert.equal(await db.collection(name).countDocuments({}), 0);
    }
    await restore(db, bytes, signature);
    const restoredMs = Date.now() - start;
    await assert.rejects(restore(db, bytes, signature), /Nonempty restore target/);
    await verify(db, refs);
    assert.equal(await reverse(db, refs.slot.slotId), 'reversed');
    assert.equal(await reverse(db, refs.slot.slotId), 'replay');
    assert.equal((await analytics(db, refs.seller, refs.campaignId)).netSpendPaise, 0);
    assert.equal((await Earning.findOne({ orderId: refs.orderId })).netAmount, 83.7);
    assert.equal((await Coupon.findOne({ code: 'COMBINED10' })).usedCount, 1);
    assert.deepEqual(await transaction(db, (session, now) => reconcile(db, session, refs.seller, now)),
      { ok: true, paused: false, availablePaise: 1000 });
    console.log('PASS combined restore, corruption, rollback, replay and independent reversal',
      { restoredMs, verifiedMs: Date.now() - start, bytes: bytes.length });
  });
}

async function main() {
  const root = fs.mkdtempSync(join(tmpdir(), 'lekhon-combined-'));
  const file = join(root, 'snapshot.bson');
  try {
    await drill(file);
  } finally {
    fs.rmSync(file, { force: true });
    fs.rmdirSync(root);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
