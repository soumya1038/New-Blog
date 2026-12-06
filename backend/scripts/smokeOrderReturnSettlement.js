const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
process.env.ENCRYPTION_KEY ||= randomBytes(32).toString('hex');
const mongoose = require('mongoose');
const Order = require('../models/Order');
const OrderReturn = require('../models/OrderReturn');
const Product = require('../models/Product');
const SellerEarning = require('../models/SellerEarning');
const { requestPayout } = require('../controllers/earningsController');
const gateway = require('../services/orderReturnGateway');
const { getRefundQuote, startRefund, reconcileRefundWebhook, createReplacement } = require('../services/orderReturnSettlement');

const id = () => new mongoose.Types.ObjectId();
const buyer = { _id: id(), role: 'user' };
const seller = { _id: id(), role: 'user', isSeller: true };
const admin = { _id: id(), role: 'admin' };
const capturedEvents = new Map();
let result = 'pending';
let outage = false;
let sequence = 0;
gateway.configuredRefundKey = () => 'rzp_test_settlementFixture';
gateway.issueOrCheckRefund = async refund => {
  capturedEvents.set(refund.receipt, { id: 'rfnd_' + refund.receipt.slice(-24), payment_id: refund.paymentId, receipt: refund.receipt });
  if (outage) throw Object.assign(new Error('Provider response was lost.'), { status: 503 });
  return { ...capturedEvents.get(refund.receipt), status: result };
};
gateway.fetchRefund = async (refund, providerId) => {
  const match = capturedEvents.get(refund.receipt);
  assert.equal(match.id, providerId);
  return { ...match, status: result };
};

async function makeOrder(product, resolution, earningStatus = 'available', reason = 'damaged') {
  sequence++;
  const order = await Order.create({
    orderNumber: 'RETURN-FIXTURE-' + sequence, buyerId: buyer._id,
    status: reason === 'not_received' ? 'shipped' : 'delivered',
    total: 245, shippingFee: 10, platformFee: 5, couponDiscount: 20,
    items: [
      { productId: product._id, variantId: 'original', sellerId: seller._id, type: 'physical',
        title: 'Original variant', qty: 2, price: 100, subtotal: 200, couponDiscountMinor: 2000 },
      { productId: product._id, variantId: 'other', sellerId: seller._id, type: 'physical',
        title: 'Other variant', qty: 1, price: 50, subtotal: 50, couponDiscountMinor: 0 },
    ],
    shipping: { addressLine1: '123 Fixture Road', city: 'Kolkata', state: 'West Bengal', pin: '700001' },
    payment: { method: 'razorpay', paidAt: new Date(), razorpayPaymentId: 'pay_fixture' + sequence, razorpayOrderId: 'order_fixture' + sequence },
  });
  const earning = await SellerEarning.create({ orderId: order._id, sellerId: seller._id, grossAmount: 250,
    platformFee: 7.5, gatewayFee: 5, netAmount: 237.5, status: earningStatus });
  const line = order.items[0];
  const status = reason === 'not_received' ? 'approved' : 'ready_for_resolution';
  const record = await OrderReturn.create({
    _id: `${order._id}:${line._id}`, orderId: order._id, buyerId: buyer._id, sellerId: seller._id, itemId: line._id,
    title: line.title, reason, reasonLabel: reason, quantity: 1, resolution, details: 'Settlement fixture details.',
    requestHash: 'fixture', hasPhoto: false, policy: { version: 'physical-returns-v1', profile: 'standard', windowDays: 7 },
    status, events: [{ status, actorId: seller._id, actorRole: 'seller', at: new Date(),
      confirmInspection: reason !== 'not_received' }],
  });
  return { order, earning, record };
}

async function run() {
  const uri = process.env.ORDER_RETURN_TEST_MONGODB_URI;
  if (!/^mongodb:\/\/127\.0\.0\.1:\d+\//.test(uri || '')) throw new Error('Set ORDER_RETURN_TEST_MONGODB_URI to a disposable loopback replica set.');
  const dbName = 'lekhon_return_test_' + id();
  await mongoose.connect(uri, { dbName });
  try {
    await Promise.all([Order.init(), OrderReturn.init(), Product.init(), SellerEarning.init()]);
    const product = await Product.create({ title: 'Fixture', slug: 'fixture', type: 'physical', sellerId: seller._id, price: 100,
      status: 'active', variantListings: [{ id: 'original', price: 100, stock: 1 }, { id: 'other', price: 50, stock: 20 }] });
    const { order, earning, record } = await makeOrder(product, 'refund');
    await assert.rejects(getRefundQuote(record.id, buyer), { status: 404 });
    const quote = await getRefundQuote(record.id, admin);
    assert.equal(quote.amountMinor, 9000);
    await assert.rejects(startRefund(record.id, admin, 8999, quote.revision), { status: 409 });
    outage = true;
    await assert.rejects(startRefund(record.id, admin, quote.amountMinor, quote.revision), { status: 503 });
    assert.equal((await OrderReturn.findById(record.id)).status, 'refund_pending');
    assert.equal((await SellerEarning.findById(earning._id)).returnRefundHolds, 1);
    const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
    await requestPayout({ user: seller }, res);
    assert.equal(res.code, 400);
    assert.match(res.body.message, /No earnings available/);
    const pending = await OrderReturn.findById(record.id);
    const event = capturedEvents.get(pending.refund.receipt);
    await assert.rejects(reconcileRefundWebhook({ ...event, payment_id: 'pay_wrong' }), { status: 503 });
    outage = false;
    result = 'processed';
    await Promise.all([startRefund(record.id, admin, quote.amountMinor, quote.revision), reconcileRefundWebhook(event)]);
    const [fresh, balance, original] = await Promise.all([
      OrderReturn.findById(record.id), SellerEarning.findById(earning._id), Order.findById(order._id).select('+returnRefundCommittedMinor'),
    ]);
    assert.equal(fresh.status, 'refunded');
    assert.equal(fresh.events.filter(entry => entry.action === 'complete_item_refund').length, 1);
    assert.deepEqual(fresh.refund.sellerReversal.toObject(), { grossMinor: 10000, platformMinor: 300, gatewayMinor: 200, netMinor: 9500 });
    assert.equal(balance.netAmount, 142.5);
    assert.equal(balance.returnRefundHolds, 0);
    assert.equal(original.returnRefundCommittedMinor, 9000);
    assert.equal(original.status, 'delivered');
    assert.equal(original.items.length, 2);
    console.log('PASS discounted item refund, lost response, concurrent reconciliation, seller hold and exact reversal');

    const paidOut = await makeOrder(product, 'refund', 'paid_out');
    await assert.rejects(startRefund(paidOut.record.id, admin, 9000, 0), { status: 409 });
    assert.equal((await OrderReturn.findById(paidOut.record.id)).status, 'ready_for_resolution');
    const fullRefund = await makeOrder(product, 'refund');
    await Order.updateOne({ _id: fullRefund.order._id }, { $set: { fullRefundProcessingId: 'rfnd_fullFixture' } });
    await assert.rejects(getRefundQuote(fullRefund.record.id, admin), { status: 409 });
    const missing = await makeOrder(product, 'refund', 'pending', 'not_received');
    assert.equal((await getRefundQuote(missing.record.id, admin)).amountMinor, 9000);
    result = 'failed';
    const failed = await startRefund(missing.record.id, admin, 9000, 0);
    assert.equal(failed.status, 'refund_failed');
    assert.equal((await SellerEarning.findById(missing.earning._id)).returnRefundHolds, 1);
    console.log('PASS paid-out earning review, missing-delivery refund, and definitive gateway failure');

    const one = await makeOrder(product, 'replacement');
    const two = await makeOrder(product, 'replacement');
    const [first, second] = await Promise.all([
      createReplacement(one.record.id, seller, 'seller', 0), createReplacement(two.record.id, seller, 'seller', 0),
    ]);
    assert.deepEqual([first.status, second.status].sort(), ['replacement_customer_care', 'replacement_order_created'].sort());
    const winner = first.replacementOrder ? first : second;
    const attached = await createReplacement(winner._id, seller, 'seller', 0);
    assert.equal(String(attached.replacementOrder.id), String(winner.replacementOrder.id));
    const replacement = await Order.findById(winner.replacementOrder.id);
    assert.equal(replacement.total, 0);
    assert.equal(replacement.items[0].variantId, 'original');
    assert.equal(replacement.shipping.pin, '700001');
    assert.equal(await SellerEarning.countDocuments({ orderId: replacement._id }), 0);
    const stock = await Product.findById(product._id);
    assert.deepEqual(stock.variantListings.map(variant => variant.stock), [0, 20]);
    console.log('PASS atomic replacement reservation, idempotent linked order, and Customer Care on stock loss');
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
}

run().catch(error => { console.error(error.stack); process.exitCode = 1; });
