// Synthetic data only. Never load application environment files or contact a provider.
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const Coupon = require('../models/Coupon');
const Hold = require('../models/CouponHold');
const Order = require('../models/Order');
const Return = require('../models/OrderReturn');
const Earning = require('../models/SellerEarning');
const Payout = require('../models/Payout');
const { runPage, Report } = require('../services/offerReconciliation');
const User = require('../models/User');
const Notification = require('../models/Notification');
const { deliverAlerts } = require('../services/offerAlerts');

const id = () => new mongoose.Types.ObjectId();
const uri = process.env.OFFER_CHECK_TEST_URI;
if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/(?:\?.*)?$/.test(uri || '')) throw Error('Use a disposable loopback replica set.');

async function run() {
  await mongoose.connect(uri, { dbName: 'offers_check_' + randomUUID().replaceAll('-', '') });
  await Promise.all([Coupon, Hold, Order, Return, Earning, Payout, Report, User, Notification].map(model => model.init()));
  const sellerId = id(), buyerId = id(), couponId = id(), orderId = id(), itemId = id();
  const code = 'PRIVATE10';
  const claim = { code, couponId, amountPaise: 1000 };
  const insert = (model, data) => model.collection.insertOne(data);
  await insert(Coupon, { _id: couponId, code, usedCount: 2, usedBy: [{ userId: id() }], reservedCount: 2,
    allocatedPaise: 3000, budgetCapPaise: 3000, usageLimit: 4 });
  await insert(Hold, { _id: id(), holdId: randomUUID(), expiresAt: new Date(Date.now() + 300000), claims: [claim] });
  await insert(Order, { _id: id(), orderNumber: 'PENDING', status: 'pending_payment', couponClaims: [claim] });
  await insert(Order, { _id: id(), orderNumber: 'CANCELLED', status: 'cancelled', couponReleasedAt: new Date(), couponClaims: [claim] });
  await insert(Order, { _id: orderId, orderNumber: 'PAID', buyerId, status: 'delivered', currency: 'INR',
    payment: { paidAt: new Date(), method: 'razorpay', razorpayPaymentId: 'pay_test' }, couponClaims: [claim],
    couponDiscount: 10, settlementVersion: 1, total: 190, platformFee: 0, shippingFee: 0,
    items: [{ _id: itemId, sellerId, price: 100, qty: 2, subtotal: 200, couponDiscountMinor: 1000,
      appliedCode: code, chargedMinor: 19000, eventDiscountMinor: 0 }],
    sellerPricing: [{ sellerId: String(sellerId), grossMinor: 19000, gatewayMinor: 448, platformMinor: 0,
      platformRate: 0, gatewayRate: 236 }] });
  const page = scope => runPage(scope, { intervalMs: 0 });
  const issues = async scope => (await Report.find({ scope, open: true }).lean()).flatMap(r => r.issues);
  const concurrent = await Promise.all([runPage('coupon'), runPage('coupon')]);
  assert.equal(concurrent.filter(r => !r.skipped).length, 1);
  assert.deepEqual(await issues('coupon'), []);
  await Coupon.updateOne({ _id: couponId }, { $inc: { allocatedPaise: -1 } });
  const check = await page('coupon');
  assert.deepEqual(await issues('coupon'), ['allocation']);
  assert.equal(JSON.stringify(check).includes(code), false);
  assert.equal((await Coupon.findById(couponId)).allocatedPaise, 2999);
  assert.deepEqual(await deliverAlerts(), { cases: 1, recipients: 0 });
  const admin = id();
  await insert(User, { _id: admin, role: 'admin', isActive: true, suspendedUntil: new Date(Date.now() + 3600000) });
  assert.equal((await deliverAlerts()).recipients, 0);
  await User.updateOne({ _id: admin }, { $set: { suspendedUntil: null } });
  // Reject the delivery marker after inbox insertion. Both must roll back.
  await mongoose.connection.db.command({ collMod: Report.collection.name, validator: { alertedAt: { $exists: false } } });
  await assert.rejects(deliverAlerts(), error => error.code === 121);
  assert.equal(await Notification.countDocuments(), 0);
  assert.equal(await Report.countDocuments({ open: true, alertedAt: null }), 1);
  await mongoose.connection.db.command({ collMod: Report.collection.name, validator: {} });
  assert.equal((await deliverAlerts()).recipients, 1);
  await page('coupon');
  assert.equal((await deliverAlerts()).recipients, 0);
  assert.equal(await Notification.countDocuments({ recipient: admin }), 1);
  console.log('PASS inbox rollback, retry, missing or suspended admin and duplicate scan');
  assert.equal(await Report.countDocuments({ open: true }), 1);
  await Coupon.updateOne({ _id: couponId }, { $inc: { allocatedPaise: 1 } });
  await page('coupon');
  assert.deepEqual(await issues('coupon'), []);
  assert.equal(await Report.countDocuments({ open: false }), 1);
  console.log('PASS coupon balances, concurrent workers, repeat detection and recovery');
  await page('order');
  assert.ok((await issues('order')).includes('missing_earning'));
  const earningId = id(), payoutId = id();
  await insert(Earning, { _id: earningId, orderId, sellerId, currency: 'INR', grossAmount: 190,
    platformFee: 0, gatewayFee: 4.48, netAmount: 185.52, status: 'available', returnRefundHolds: 0 });
  await page('order');
  assert.deepEqual(await issues('order'), []);
  await Order.collection.updateOne({ _id: orderId }, { $set: { 'sellerPricing.0.gatewayMinor': 449 } });
  await page('order');
  assert.ok((await issues('order')).includes('receipt'));
  await Order.collection.updateOne({ _id: orderId }, { $set: { 'sellerPricing.0.gatewayMinor': 448,
    returnRefundCount: 1, returnRefundCommittedMinor: 9500 } });
  await insert(Return, { _id: 'test', orderId, sellerId, buyerId, itemId, quantity: 1, status: 'refund_pending',
    refund: { paymentId: 'pay_test', paidMinor: 19000, currency: 'INR', earningId, amountMinor: 9500, grossMinor: 9500,
      feeReversal: { platformMinor: 0, gatewayMinor: 224, eventMinor: 0 } } });
  await page('order');
  assert.ok((await issues('order')).includes('refund_hold'));
  await Earning.updateOne({ _id: earningId }, { $set: { returnRefundHolds: 1 } });
  await page('order');
  assert.deepEqual(await issues('order'), []);
  await Return.collection.updateOne({ _id: 'test' }, { $set: { updatedAt: new Date(0) } });
  await page('order');
  assert.ok((await issues('order')).includes('refund_overdue'));
  await Return.collection.updateOne({ _id: 'test' }, { $set: { status: 'refunded', 'refund.providerId': 'rfnd_test',
    'refund.sellerReversal': { grossMinor: 9500, platformMinor: 0, gatewayMinor: 224, eventMinor: 0, netMinor: 9277 } } });
  await Earning.updateOne({ _id: earningId }, { $set: { grossAmount: 95, gatewayFee: 2.24, netAmount: 92.76,
    returnRefundHolds: 0, payoutId, status: 'processing' } });
  await page('order');
  assert.ok((await issues('order')).includes('refund_reversal'));
  await Return.collection.updateOne({ _id: 'test' }, { $set: { 'refund.sellerReversal.netMinor': 9276 } });
  await page('order');
  assert.deepEqual(await issues('order'), []);
  console.log('PASS order, receipt, refund hold and confirmed reversal checks');
  await Order.collection.updateOne({ _id: orderId }, { $set: { 'couponClaims.0.couponId': id() } });
  await page('order');
  assert.ok((await issues('order')).includes('coupon_missing'));
  await Order.collection.updateOne({ _id: orderId }, { $set: { 'couponClaims.0.couponId': couponId } });
  await Order.collection.updateOne({ _id: orderId }, { $set: { status: 'cancelled', updatedAt: new Date(0),
    'payment.cancellationRefundStatus': 'pending' } });
  await page('order');
  assert.ok((await issues('order')).includes('refund_overdue'));
  await Order.collection.updateOne({ _id: orderId }, { $set: { status: 'delivered' },
    $unset: { 'payment.cancellationRefundStatus': '' } });
  await page('order');
  assert.deepEqual(await issues('order'), []);
  await page('earning');
  assert.ok((await issues('earning')).includes('payout_link'));
  await insert(Payout, { _id: payoutId, sellerId, currency: 'INR', amount: 92.77, status: 'queued',
    earningIds: [earningId] });
  await page('earning');
  assert.deepEqual(await issues('earning'), []);
  await page('payout');
  assert.ok((await issues('payout')).includes('payout_amount'));
  await Payout.updateOne({ _id: payoutId }, { $set: { amount: 92.76, status: 'processed', razorpayPayoutId: 'REF' } });
  await page('payout');
  assert.ok((await issues('payout')).includes('payout_state'));
  await Earning.updateOne({ _id: earningId }, { $set: { status: 'paid_out', razorpayPayoutId: 'REF' } });
  await page('payout');
  assert.deepEqual(await issues('payout'), []);
  const missing = id();
  await insert(Hold, { _id: id(), holdId: randomUUID(), expiresAt: new Date(0), claims: [{ ...claim, couponId: missing }] });
  await page('draft');
  assert.ok((await issues('draft')).includes('coupon_missing'));
  assert.ok((await issues('draft')).includes('overdue'));
  assert.equal(JSON.stringify(await Report.find().lean()).includes(code), false);
  console.log('PASS payout links, totals and settlement state, orphan and overdue holds');
  await Hold.deleteOne({ 'claims.couponId': missing });
  await page('draft');
  assert.deepEqual(await issues('draft'), []);
  const first = await runPage('order', { limit: 1, intervalMs: 0 });
  assert.equal(first.complete, false);
  const checkpoint = await Report.findById('cursor:order').lean();
  assert.ok(checkpoint.after);
  // A database rejection during the checkpoint write must roll back the page.
  const collMod = Report.collection.name;
  await mongoose.connection.db.command({ collMod, validator: { $or: [
    { _id: { $ne: 'cursor:order' } }, { after: checkpoint.after },
  ] }, validationLevel: 'strict' });
  await assert.rejects(runPage('order', { limit: 1, intervalMs: 0 }), err => err.code === 121);
  await mongoose.connection.db.command({ collMod, validator: {} });
  assert.equal((await Report.findById('cursor:order')).after.toString(), String(checkpoint.after));
  const worker = require('../jobs/offerReconciliation');
  process.env.OFFER_RECONCILIATION_ALERTS = 'true';
  const results = await worker.runOnce();
  assert.equal(results.length, 5);
  assert.ok(results.every(r => r.complete && !r.flagged));
  assert.equal(results.find(r => r.scope === 'order').checked, 2);
  assert.deepEqual(await worker.runOnce(), []);
  await Coupon.updateOne({ _id: couponId }, { $inc: { allocatedPaise: -1 } });
  await page('coupon');
  await worker.runOnce();
  assert.equal(await Notification.countDocuments({ recipient: admin }), 2);
  console.log('PASS scheduled alert for a reopened case');
  console.log('PASS checkpoint rollback, worker resume, all scopes and next-run scheduling');
}

run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => mongoose.disconnect());
