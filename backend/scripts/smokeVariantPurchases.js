const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { randomUUID } = require('node:crypto');
const { resolve } = require('node:path');
const load = createRequire(resolve(__dirname, '../package.json'));
const mongoose = load('mongoose');
const uri = process.env.VARIANT_PURCHASE_TEST_URI || '';
if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/(?:\?.*)?$/.test(uri)) {
  throw new Error('Set VARIANT_PURCHASE_TEST_URI to an isolated local MongoDB replica set URI.');
}
process.env.ENCRYPTION_KEY = 'variant-smoke-test-key-local-only-not-a-secret';
process.env.COMMISSION_RATE = '0';
process.env.RAZORPAY_FEE_RATE = '2.36';
process.env.OFFER_CAMPAIGNS_ENABLED = 'false';
process.env.PLATFORM_TRANSACTION_FEE = '0';
process.env.FREE_SHIPPING_THRESHOLD = '1000';
process.env.RAZORPAY_KEY_SECRET = randomUUID();
process.env.RAZORPAY_WEBHOOK_SECRET = randomUUID();
let refunds = 0;
let captured;
let lookupFails = false;
let lookupPayment;
let providerCalls = 0;
let providerFails = false;
let refundMismatch = false;
let lostRefund;
class FakeRazorpay {
  constructor() {
    this.payments = {
      fetch: async () => ({ ...captured, captured: true }),
      fetchRefund: async (payment_id, id) => ({ id, payment_id, amount: captured.amount - Number(refundMismatch),
        currency: 'INR', status: 'processed' }),
      refund: async (payment_id, data) => ({ id: 'refund_test_' + ++refunds, payment_id,
        amount: data.amount, receipt: data.receipt, currency: 'INR', status: 'pending' }),
      fetchMultipleRefund: async () => ({ items: lostRefund ? [lostRefund] : [] }),
    };
    this.orders = {
      create: async ({ amount }) => {
        providerCalls += 1;
        if (providerFails) throw Error('synthetic provider failure');
        return { id: 'order_variant_test_' + providerCalls, amount };
      },
      fetchPayments: async () => {
        if (lookupFails) throw new Error('synthetic payment lookup failure');
        return { items: lookupPayment ? [lookupPayment] : [] };
      },
    };
  }
}
load('razorpay');
require.cache[load.resolve('razorpay')].exports = FakeRazorpay;
const Product = load('./models/Product');
const Order = load('./models/Order');
const Cart = load('./models/Cart');
load('./models/User');
// Never send real jobs or notifications from this disposable payment fixture.
load('./jobs/queueService').enqueueMarketplaceJob = async () => {};
const cart = load('./controllers/productController');
const coupons = load('./controllers/couponController');
const payments = load('./controllers/paymentController');
const orders = load('./controllers/orderController');
const expiry = load('./services/paymentReservationService');
const { calculateCouponApplication } = load('./utils/couponRules');

function check(name, value) {
  assert.ok(value, name);
  console.log('PASS ' + name);
}
const testAddress = { name: 'Test Buyer', phone: '+91 99999 00000', addressLine1: '1 Sample Lane',
  country: 'India', pin: '110001', city: 'Delhi', state: 'Delhi' };
async function action(controller, req = {}) {
  if ([payments.createPaymentOrder, coupons.quoteCart, coupons.validateCoupon, coupons.holdCoupons].includes(controller)) {
    req = { ...req, body: { shippingAddress: testAddress, ...req.body } };
  }
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await controller({ body: {}, query: {}, params: {}, app: { get: () => null }, get: () => '', ...req }, res);
  return res;
}
async function raceWorker() {
  const { once } = require('node:events');
  assert.match(process.env.COUPON_RACE_DB, /^variant_purchases_[0-9a-f]{32}$/);
  await mongoose.connect(uri, { dbName: process.env.COUPON_RACE_DB, autoIndex: false, autoCreate: false });
  const ready = once(process, 'message');
  process.send('ready');
  const [rows] = await ready;
  const results = await Promise.all(rows.map(async ({ user, items }) => {
    const start = performance.now();
    const response = await action(coupons.holdCoupons, { user, body: { codes: ['CLUSTER'], cartItems: items } });
    return { status: response.statusCode, elapsed: performance.now() - start, user, holdId: response.body?.holdId };
  }));
  process.send(results);
  process.disconnect();
}

async function raceProcesses(candidates) {
  const { fork } = require('node:child_process');
  const workers = Array.from({ length: 4 }, () => fork(__filename, [], { windowsHide: true,
    env: { ...process.env, COUPON_RACE_DB: mongoose.connection.name } }));
  const receive = child => new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('Coupon worker timeout')), 45000);
    const failed = () => { clearTimeout(timeout); reject(Error('Coupon worker exited early')); };
    child.once('exit', failed);
    child.once('message', value => {
      clearTimeout(timeout);
      child.off('exit', failed);
      resolve(value);
    });
  });
  try {
    assert.ok((await Promise.all(workers.map(receive))).every(x => x === 'ready'));
    const completed = workers.map(receive);
    workers.forEach((child, i) => child.send(candidates.filter((_, j) => j % workers.length === i)));
    const results = (await Promise.all(completed)).flat().sort((a, b) => a.elapsed - b.elapsed);
    const winners = results.filter(row => row.status === 200);
    const conflicts = results.filter(row => row.status === 409).length;
    assert.equal(winners.length, 1);
    assert.equal(conflicts, candidates.length - 1);
    const stored = await load('./models/Coupon').findOne({ code: 'CLUSTER' });
    assert.deepEqual([stored.usedCount, stored.reservedCount, stored.allocatedPaise], [9, 1, 10000]);
    assert.equal(await load('./models/CouponHold').countDocuments({ 'claims.code': 'CLUSTER' }), 1);
    const { user, holdId } = winners[0];
    assert.equal((await action(coupons.releaseHold, { user, params: { holdId } })).statusCode, 200);
    assert.equal((await load('./models/Coupon').findById(stored.id)).allocatedPaise, 9000);
    console.log(JSON.stringify({ workers: workers.length, racers: candidates.length, successes: winners.length,
      conflicts, p95Ms: Math.ceil(results[Math.ceil(results.length * 0.95) - 1].elapsed) }));
  } finally {
    for (const worker of workers) if (worker.exitCode === null) worker.kill();
  }
}

async function run() {
  await mongoose.connect(uri, { dbName: 'variant_purchases_' + randomUUID().replaceAll('-', ''), serverSelectionTimeoutMS: 10000 });
  await Promise.all([Product.init(), Cart.init(), Order.init(), load('./models/FinancialEvent').init()]);
  const sellerId = new mongoose.Types.ObjectId();
  const user = { _id: new mongoose.Types.ObjectId() };
  const create = (suffix, opts) => Product.create({ sellerId, status: 'active', type: 'physical', title: 'Demo mug', slug: 'demo-' + suffix + '-' + user._id, price: 999, physical: { stock: 50, shippingFee: 20 }, ...opts });
  const product = await create('variants', { variantListings: [
    { id: 'sand', title: 'Sand mug', price: 125, stock: 4, images: ['/sand.png'] },
    { id: 'blue', title: 'Blue mug', price: 225, stock: 3, images: ['/blue.png'] },
    { id: 'hidden', title: 'Hidden mug', active: false, price: 100, stock: 5 },
  ] });
  const base = await create('base', {});
  const browse = query => action(cart.getProducts, { query });
  const goods = { compareAtPrice: 1400, category: ['Handmade and local goods'], stats: { sales: 8 } };
  const deal = await create('deal', goods);
  const popular = await create('popular', { stats: { sales: 10 } });
  await create('paused', { ...goods, status: 'paused' });
  await create('sold-out', { ...goods, physical: { stock: 0 } });
  await create('blocked', { ...goods, qcManaged: true, qcBlocked: true });
  for (const collection of ['local', 'deals', 'bestsellers']) {
    const result = await browse({ collection });
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.body.products.map(row => String(row._id)),
      collection === 'bestsellers' ? [popular.id, deal.id] : [deal.id]);
  }
  assert.equal((await browse({ collection: 'deals', minPrice: '1000' })).body.total, 0);
  assert.equal((await browse({ collection: 'invalid' })).statusCode, 400);
  assert.equal((await browse({ collection: 'deals', search: 'mug' })).statusCode, 400);
  const dealOptions = [
    { id: 'disabled', price: 1, compareAtPrice: 99, stock: 20, active: false },
    { id: 'short', price: 2, compareAtPrice: 99, stock: 1 },
    { id: 'regular', price: 10, stock: 5 },
    { id: 'sand', price: 250, compareAtPrice: 299, stock: 5 },
    { id: 'ocean blue', title: 'Blue mug', price: 125, compareAtPrice: 169, stock: 3,
      images: ['/blue.png'], imagePublicIds: ['private'] },
  ];
  const variantDeal = await create('deal-options', { compareAtPrice: 5000, variantListings: dealOptions,
    physical: { minimumOrderQuantity: 2, stock: 34 } });
  await create('ambiguous', { variantListings: [dealOptions[3], dealOptions[3]] });
  await create('false-discount', { compareAtPrice: 5000, variantListings: [dealOptions[2]] });
  const firstDeal = (await browse({ collection: 'deals', sort: 'price', order: 'asc', limit: '1' })).body;
  assert.equal(firstDeal.total, 2);
  assert.equal(firstDeal.pages, 2);
  const [card] = firstDeal.products;
  assert.equal(String(card._id), variantDeal.id);
  assert.deepEqual([card.dealVariantId, card.title, card.price, card.compareAtPrice, card.thumbnail, card.physical.stock],
    ['ocean blue', 'Blue mug', 125, 169, '/blue.png', 3]);
  assert.equal(card.variantListings.at(-1).imagePublicIds, undefined);
  assert.equal(card.qcDraft, undefined);
  assert.equal((await browse({ collection: 'deals', maxPrice: '124' })).body.total, 0);
  assert.equal((await browse({ collection: 'deals', isFree: 'true' })).body.total, 0);
  const ranged = await browse({ collection: 'deals', minPrice: '200', maxPrice: '300' });
  assert.equal(ranged.body.products[0].dealVariantId, 'sand');
  await Product.updateOne({ _id: variantDeal._id }, { $set: { 'variantListings.4.stock': 0 } });
  assert.equal((await browse({ collection: 'deals', maxPrice: '300' })).body.products[0].dealVariantId, 'sand');
  await Product.updateOne({ _id: variantDeal._id }, { $set: { status: 'paused' } });
  assert.equal((await browse({ collection: 'deals' })).body.total, 1);
  check('discovery respects price, stock, publication, QC holds and actual sales', true);
  const productId = String(product._id);
  const baseId = String(base._id);
  const importer = { _id: new mongoose.Types.ObjectId() };
  const download = await create('guest-download', { type: 'digital', price: 30, digital: { filePublicId: 'fixture' } });
  const saved = [{ productId: baseId, type: 'physical', qty: 2 }, { productId: download.id, type: 'digital', qty: 2 }];
  const merge = (items, extra = {}, buyer = importer) => action(cart.mergeGuestCart, {
    user: buyer, body: { accountId: String(importer._id), items, ...extra },
  });
  assert.equal((await merge(saved, {}, user)).statusCode, 403);
  assert.equal((await merge(saved, {}, { ...importer, role: 'guest' })).statusCode, 403);
  assert.equal((await merge(saved, { couponCode: 'DEVICE' })).statusCode, 400);
  assert.equal((await merge([{ ...saved[0], price: 1 }])).statusCode, 400);
  assert.equal((await merge([{ ...saved[0], qty: [1] }])).statusCode, 400);
  assert.equal((await merge([saved[0], saved[0]])).statusCode, 400);
  assert.equal((await merge([saved[0], { ...saved[1], type: 'physical' }])).statusCode, 409);
  assert.equal((await merge([{ ...saved[0], productId }])).statusCode, 409);
  assert.equal(await Cart.countDocuments({ userId: importer._id }), 0);
  const merged = await Promise.all([merge(saved), merge(saved)]);
  assert.deepEqual(merged.map(row => row.statusCode), [200, 200]);
  const storedCart = () => Cart.findOne({ userId: importer._id }).lean();
  assert.deepEqual((await storedCart()).items.map(i => [i.qty, i.priceSnapshot]), [[2, 999], [1, 30]]);
  await Cart.updateOne({ userId: importer._id }, { $set: { couponCode: 'EXISTING', 'items.0.qty': 4 } });
  await Product.updateOne({ _id: base._id }, { $set: { price: 995 } });
  assert.equal((await merge(saved)).statusCode, 200);
  const afterMerge = await storedCart();
  assert.equal(afterMerge.couponCode, 'EXISTING');
  assert.deepEqual(afterMerge.items.map(i => [i.qty, i.priceSnapshot]), [[4, 995], [1, 30]]);
  await Product.updateOne({ _id: base._id }, { $set: { price: 999 } });
  await Product.updateOne({ _id: download._id }, { $set: { status: 'paused' } });
  assert.equal((await merge([{ ...saved[0], qty: 7 }, saved[1]])).statusCode, 409);
  assert.deepEqual(await storedCart(), afterMerge);
  check('guest import is account-bound, repriced, atomic and replay safe across two tabs', true);
  const add = (id, variantId, qty = 1, buyer = user) => action(cart.addToCart, { user: buyer, body: { productId: id, variantId, qty } });
  const checkout = (lines, key, buyer = user) => action(payments.createPaymentOrder, { user: buyer, body: { items: lines }, get: () => key.padEnd(20, '0') });
  const stock = async () => {
    const row = await Product.findById(productId);
    return [row.physical.stock, ...row.variantListings.map(variant => variant.stock)];
  };
  check('rejects missing, forged, and inactive variants', (await add(productId)).body.code === 'VARIANT_REQUIRED' && (await add(productId, 'fake')).statusCode === 409 && (await add(productId, 'hidden')).statusCode === 409);
  const firstAdds = await Promise.all([add(productId, 'sand'), add(productId, 'sand'), add(productId, 'blue')]);
  check('concurrent cart adds succeed and combine only identical variants', firstAdds.every(result => result.statusCode === 200));
  await Cart.updateOne({ userId: user._id }, { $push: { items: { productId: base._id, qty: 1 } } });
  check('legacy cart line without variant remains editable', (await add(baseId)).statusCode === 200);
  const current = (await action(cart.getCart, { user })).body.cart.items;
  check('variant and legacy cart rows keep separate prices, quantities, and photos', current.length === 3 && current.find(i => i.variantId === 'sand').qty === 2 && current.find(i => i.variantId === 'sand').productId.price === 125 && current.find(i => i.variantId === 'blue').productId.thumbnail === '/blue.png' && current.find(i => !i.variantId).qty === 2);
  check('cart enforces selected stock', (await add(productId, 'sand', 4)).statusCode === 409);
  await Product.updateOne({ _id: baseId }, { $set: { 'physical.stock': 1 } });
  const missingId = new mongoose.Types.ObjectId();
  await Cart.updateOne({ userId: user._id }, { $push: { items: { productId: missingId, qty: 1 } } });
  const stale = (await action(cart.getCart, { user })).body.cart.items;
  check('insufficient base stock and deleted products block checkout', stale.filter(i => i.unavailable).length === 2 &&
    stale.some(i => i.unavailable && String(i.productId._id) === baseId) &&
    stale.some(i => i.unavailable && String(i.productId._id) === String(missingId)));
  await Product.updateOne({ _id: baseId }, { $set: { 'physical.stock': 50 } });
  const restored = await action(cart.removeFromCart, { user, params: { productId: String(missingId) }, query: {} });
  check('only the deleted product is removed', restored.body.cart.items.length === 3 &&
    restored.body.cart.items.every(i => !i.unavailable));
  const past = new mongoose.Types.ObjectId();
  const pastBuyer = { _id: new mongoose.Types.ObjectId() };
  const previous = mongoose.connection.db.collection('orders');
  await previous.insertOne({ _id: past, buyerId: pastBuyer._id, orderNumber: 'REPEAT-TEST', status: 'pending_payment',
    items: [{ productId: base._id, sellerId, qty: 2, type: 'physical', price: 1 },
      { productId: new mongoose.Types.ObjectId(productId), sellerId, qty: 1, type: 'physical', variantId: 'blue' }] });
  await Cart.create({ userId: pastBuyer._id, items: [{ productId: popular._id, qty: 3 }] });
  const restoreOrder = (buyer = pastBuyer) => action(cart.addCartSelection, { user: buyer,
    params: { orderId: String(past) }, body: { items: [{ productId: popular.id, qty: 8 }] } });
  assert.equal((await restoreOrder(user)).statusCode, 404);
  assert.equal((await restoreOrder()).statusCode, 409);
  await previous.updateOne({ _id: past }, { $set: { status: 'cancelled', 'items.1.variantId': 'hidden' } });
  assert.equal((await restoreOrder()).statusCode, 409);
  assert.equal((await Cart.findOne({ userId: pastBuyer._id })).items.length, 1);
  await previous.updateOne({ _id: past }, { $set: { 'items.1.variantId': 'blue' } });
  for (const result of await Promise.all([restoreOrder(), restoreOrder()])) {
    assert.equal(result.statusCode, 200);
    const rows = result.body.cart.items;
    assert.equal(rows.length, 3);
    assert.equal(rows.find(i => String(i.productId._id) === popular.id).qty, 3);
    assert.equal(rows.find(i => String(i.productId._id) === baseId).priceSnapshot, 999);
    assert.equal(rows.find(i => i.variantId === 'blue').qty, 1);
  }
  assert.equal((await previous.findOne({ _id: past })).status, 'cancelled');
  await previous.deleteOne({ _id: past });
  check('buyer-only repeat orders preserve the cart and history, refresh prices and roll back unavailable selections', true);
  const updated = await action(cart.updateCartItem, { user, body: { productId, variantId: 'blue', qty: 2 } });
  check('quantity edit targets one variant', updated.body.cart.items.find(i => i.variantId === 'blue').qty === 2 && updated.body.cart.items.find(i => i.variantId === 'sand').qty === 2);
  const removed = await action(cart.removeFromCart, { user, params: { productId }, query: { variantId: 'blue' } });
  check('remove targets one variant', removed.body.cart.items.length === 2 && removed.body.cart.items.some(i => i.variantId === 'sand'));
  const estimate = await action(cart.getDeliveryEstimate, { query: { pincode: '700019', variantId: 'blue' }, params: { id: productId } });
  check('variant stock and unverified delivery status are distinct', estimate.body.estimate.variantId === 'blue'
    && estimate.body.estimate.stockAvailable && estimate.body.estimate.deliverable === null
    && estimate.body.estimate.serviceability === 'unverified');
  const coupon = calculateCouponApplication({
    coupon: { code: 'TEST', createdBy: sellerId, isActive: true, scope: 'product', applicableProducts: [productId], discountType: 'percentage', discountValue: 10 },
    userId: user._id, cartTotal: 475, cartItems: [{ productId, variantId: 'sand', qty: 2 }, { productId, variantId: 'blue', qty: 1 }], products: [product],
  });
  check('coupon uses selected variant prices', coupon.valid && coupon.discount === 47.5);
  const sand = { productId, variantId: 'sand', qty: 2, price: 0 };
  const blue = { productId, variantId: 'blue', qty: 1 };
  check('duplicate variant lines are rejected', (await checkout([sand, sand], 'duplicate')).statusCode === 400);
  check('missing variant cannot fall back to base price at checkout', (await checkout([{ productId, qty: 1 }], 'missing')).statusCode === 409);
  const placed = await checkout([sand, blue], 'order-one');
  assert.equal(placed.statusCode, 200, JSON.stringify(placed.body));
  const order = await Order.findById(placed.body.orderId);
  check('order snapshots exact variants and server prices with shipping once per product', order.items[0].variantId === 'sand' && order.items[0].price === 125 && order.items[1].variantId === 'blue' && order.items[1].price === 225 && order.shippingFee === 20 && order.total === 495);
  assert.deepEqual(await stock(), [50, 2, 2, 5]);
  check('idempotent retry reuses order and changing variant conflicts', (await checkout([sand, blue], 'order-one')).body.reused && (await checkout([blue], 'order-one')).statusCode === 409 && providerCalls === 1);
  assert.deepEqual(await stock(), [50, 2, 2, 5]);
  const invalid = await checkout([{ ...sand, qty: 1 }, { ...blue, qty: 3 }], 'rollback');
  check('later stock failure rolls back earlier variant reservation', invalid.statusCode === 409 && JSON.stringify(await stock()) === '[50,2,2,5]');
  const cancel = await action(orders.cancelOrder, { user, params: { id: String(order._id) } });
  check('cancellation restores exact variant stock once', cancel.statusCode === 200 && JSON.stringify(await stock()) === '[50,4,3,5]');
  await action(orders.cancelOrder, { user, params: { id: String(order._id) } });
  assert.deepEqual(await stock(), [50, 4, 3, 5]);
  providerFails = true;
  const failed = await checkout([sand], 'provider-failure');
  check('provider failure restores exact variant stock', failed.statusCode === 500 && JSON.stringify(await stock()) === '[50,4,3,5]');
  providerFails = false;
  const expiring = await checkout([blue], 'expiry-test');
  assert.equal(expiring.statusCode, 200);
  await Order.updateOne({ _id: expiring.body.orderId }, { $set: { 'payment.reservationExpiresAt': new Date(0) } });
  const sweep = await expiry.runPaymentReservationExpirySweep();
  check('expiry restores exact variant stock', sweep.expired === 1 && JSON.stringify(await stock()) === '[50,4,3,5]');
  const rival = { _id: new mongoose.Types.ObjectId() };
  const racing = await Promise.all([checkout([{ ...blue, qty: 3 }], 'racing-one'), checkout([{ ...blue, qty: 3 }], 'racing-two', rival)]);
  check('concurrent checkouts cannot oversell or reserve base stock', racing.map(result => result.statusCode).sort().join(',') === '200,409' && JSON.stringify(await stock()) === '[50,4,0,5]');

  // Same merchandise, variant ID and price, separate seller-owned Product records.
  const buyer = { _id: new mongoose.Types.ObjectId() };
  const otherSeller = new mongoose.Types.ObjectId();
  const mug = owner => create('mug-' + owner, {
    sellerId: owner, variantListings: [{ id: 'white', price: 100, stock: 3 }],
  });
  const a = await mug(sellerId);
  const b = await mug(otherSeller);
  const line = item => ({ productId: String(item._id), variantId: 'white', qty: 1 });
  const issue = (owner, code, targets) => action(coupons.createCoupon, {
    user: { _id: owner }, body: {
      code, applicableProducts: targets, discountType: 'percentage', discountValue: 10,
      validUntil: new Date(Date.now() + 3600000).toISOString(),
    },
  });
  assert.equal((await issue(otherSeller, 'OTHER10', [a._id])).statusCode, 403);
  assert.equal((await issue(sellerId, 'MUGA10', [a._id])).statusCode, 201);
  assert.equal((await issue(otherSeller, 'MUGB10', [])).statusCode, 201);
  const callsBeforeAddress = providerCalls;
  const cartItems = [line(a)];
  for (const [field, shippingAddress] of [
    ['name', undefined], ['name', null], ['name', { ...testAddress, name: { bad: true } }],
    ['phone', { ...testAddress, phone: 'not a phone' }],
    ['addressLine1', { ...testAddress, addressLine1: ' ' }],
    ['city', { ...testAddress, city: 'x'.repeat(101) }],
    ['pin', { ...testAddress, pin: '123' }], ['state', { ...testAddress, state: 'Goa' }],
    ['district', { ...testAddress, pin: '244923', state: 'Uttar Pradesh' }],
    ['country', { ...testAddress, country: 'Canada' }],
  ]) {
    for (const [controller, body] of [[coupons.quoteCart, { cartItems }],
      [coupons.holdCoupons, { cartItems, codes: ['MUGA10'] }], [payments.createPaymentOrder, { items: cartItems }]]) {
      const result = await action(controller, { user: buyer, body: { ...body, shippingAddress }, get: () => randomUUID() });
      assert.equal(result.statusCode, 400, controller.name + ' rejected ' + field);
      assert.equal(result.body.code, 'INVALID_DELIVERY_ADDRESS');
      assert.equal(result.body.field, field);
      assert.ok(!JSON.stringify(result.body).includes(testAddress.phone));
    }
  }
  assert.equal(providerCalls, callsBeforeAddress);
  assert.equal(await load('./models/CouponHold').countDocuments({ _id: buyer._id }), 0);
  assert.equal(await Order.countDocuments({ buyerId: buyer._id }), 0);
  assert.equal((await Product.findById(a._id)).variantListings[0].stock, 3);
  assert.equal((await action(coupons.quoteCart, { user: buyer, body: { cartItems,
    shippingAddress: { ...testAddress, pin: '244923', district: 'Rampur', state: 'Uttar Pradesh' } } })).statusCode, 200);
  check('invalid deliveries never open payments, reserve inventory or hold seller coupons', true);
  const preview = (code, cartItems) => action(coupons.validateCoupon, { user: buyer, body: { code, cartItems } });
  assert.equal((await preview('MUGA10', [line(a)])).body.discount, 10);
  assert.equal((await preview('MUGA10', [{ productId: baseId, qty: 1 }])).statusCode, 400);
  assert.equal((await preview('MUGB10', [line(a)])).statusCode, 400);
  check('coupon creation and preview respect both seller ownership and product selection',
    (await preview('MUGB10', [line(b)])).body.discount === 10);
  const place = (items, couponCode, key) => action(payments.createPaymentOrder, {
    user: buyer, body: { items, couponCode }, get: () => key.padEnd(20, '0'),
  });
  const callsBefore = providerCalls;
  assert.equal((await place([line(a)], 'MUGB10', 'wrong-seller')).statusCode, 400);
  assert.equal(providerCalls, callsBefore);
  assert.equal(await Order.countDocuments({ buyerId: buyer._id }), 0);
  check('wrong seller code rolls back stock before contacting payment provider',
    (await Product.findById(a._id)).variantListings[0].stock === 3);
  const mixed = await place([line(b), line(a)], 'MUGA10', 'mixed-sellers');
  assert.equal(mixed.statusCode, 200, JSON.stringify(mixed.body));
  const receipt = await Order.findById(mixed.body.orderId);
  assert.ok(receipt.items.every(row => row.deliveryState === 'Delhi' && row.directoryVersion));
  assert.equal(receipt.couponDiscount, 10);
  assert.deepEqual(receipt.items.map(item => [String(item.sellerId), item.couponDiscountMinor]),
    [[String(otherSeller), 0], [String(sellerId), 1000]]);
  check('mixed cart discounts only eligible items from the selected seller', providerCalls === callsBefore + 1);
  const pennies = await Promise.all([1.13, 1.01, 1].map((price, i) => create('boundary-' + i, { price })));
  const edge = pennies.map(p => ({ productId: String(p._id), qty: 1, price: 5000 }));
  assert.equal((await action(coupons.createCoupon, { user: { _id: sellerId }, body: {
    code: 'EXACT214', discountType: 'flat', discountValue: 1, minOrderValue: 2.14,
    applicableProducts: pennies.map(p => p._id), validUntil: new Date(Date.now() + 3600000).toISOString(),
  } })).statusCode, 201);
  const below = [edge[0], edge[2], line(b)];
  assert.equal((await preview('EXACT214', below)).statusCode, 400);
  assert.equal((await place(below, 'EXACT214', 'below-minimum')).statusCode, 400);
  const exact = edge.slice(0, 2);
  const accepted = await preview('EXACT214', exact);
  assert.equal(accepted.statusCode, 200, JSON.stringify(accepted.body));
  assert.equal(accepted.body.eligibleSubtotal, 2.14);
  assert.equal(accepted.body.discount, 1);
  const exactOrder = await place(exact, 'EXACT214', 'exact-minimum');
  assert.equal(exactOrder.body.amount, 4114);
  assert.equal((await action(orders.cancelOrder, { user: buyer, params: { id: exactOrder.body.orderId } })).statusCode, 200);
  check('minimum is exact to the paise using eligible seller lines and server prices only', true);
  // Independent stock rows. Retry after the order counter write conflict clears.
  const once = await action(coupons.createCoupon, { user: { _id: sellerId }, body: {
    code: 'LAST10', discountType: 'flat', discountValue: 10, usageLimit: 1,
    validUntil: new Date(Date.now() + 3600000).toISOString(),
  } });
  assert.equal(once.statusCode, 201);
  const racers = Number(process.env.COUPON_RACE_BUYERS || 12);
  assert.ok(Number.isInteger(racers) && racers >= 4 && racers <= 200);
  const candidates = await Promise.all(Array.from({ length: racers }, async (_, i) => ({
    user: { _id: new mongoose.Types.ObjectId() },
    items: [{ productId: String((await create('race-' + i, {}))._id), qty: 1 }],
  })));
  const compete = ({ user, items }, key) => action(payments.createPaymentOrder, {
    user, body: { items, couponCode: 'LAST10' }, get: () => key.padEnd(20, 'x'),
  });
  const beforeRace = providerCalls;
  const shortage = { user: candidates[0].user, items: [{ ...candidates[0].items[0], qty: 51 }] };
  assert.equal((await compete(shortage, 'not-enough-stock')).statusCode, 409);
  for (const c of candidates.slice(0, 2)) {
    const attempt = await action(coupons.validateCoupon, { user: c.user, body: { code: 'LAST10', cartItems: c.items } });
    assert.equal(attempt.statusCode, 200, 'preview must leave the last use free');
  }
  const Coupon = load('./models/Coupon');
  if (process.env.COUPON_MULTI_PROCESS === '1') {
    await Coupon.create({ code: 'CLUSTER', createdBy: sellerId, discountType: 'flat', discountValue: 10,
      usageLimit: 10, usedCount: 9, allocatedPaise: 9000, budgetCapPaise: 10000,
      validUntil: new Date(Date.now() + 600000) });
    await raceProcesses(candidates);
  }
  const monitor = async () => {
    const db = () => mongoose.connection.db.admin().serverStatus();
    const before = await db();
    const cpu = process.cpuUsage();
    return async () => {
      const used = process.cpuUsage(cpu);
      const after = await db();
      return {
        cpuMs: Math.round((used.system + used.user) / 1000),
        dbBytesIn: after.network.bytesIn - before.network.bytesIn,
        dbTransactions: after.transactions.totalStarted - before.transactions.totalStarted,
        dbAborts: after.transactions.totalAborted - before.transactions.totalAborted,
        connections: after.connections.current,
      };
    };
  };
  const applyMetrics = await monitor();
  const holdTimes = [];
  const holdStart = performance.now();
  const holds = await Promise.all(candidates.map(async c => {
    const start = performance.now();
    const response = await action(coupons.holdCoupons, {
      user: c.user, body: { codes: ['LAST10'], cartItems: c.items },
    });
    holdTimes.push(performance.now() - start);
    return response;
  }));
  const holdElapsed = performance.now() - holdStart;
  holdTimes.sort((a, b) => a - b);
  const holder = holds.findIndex(r => r.statusCode === 200);
  const applyStats = await applyMetrics();
  console.log(JSON.stringify({ phase: 'apply', racers, elapsedMs: Math.round(holdElapsed), ...applyStats,
    p95Ms: Math.round(holdTimes[Math.ceil(racers * 0.95) - 1]), requestsPerSecond: Math.round(1000 * racers / holdElapsed),
    successes: holds.filter(r => r.statusCode === 200).length, conflicts: holds.filter(r => r.statusCode === 409).length,
    rssMiB: Math.round(process.memoryUsage().rss / 1048576) }));
  assert.equal(holds.filter(r => r.statusCode === 200).length, 1);
  assert.equal(holds.filter(r => r.statusCode === 409).length, racers - 1);
  const draftRetries = await Promise.all([candidates[(holder + 1) % racers], candidates[holder]].map(c =>
    action(coupons.holdCoupons, { user: c.user, body: { codes: ['LAST10'], cartItems: c.items } })));
  assert.equal(draftRetries[0].statusCode, 409);
  assert.equal(draftRetries[1].body.holdId, holds[holder].body.holdId);
  assert.equal(+new Date(draftRetries[1].body.expiresAt), +new Date(holds[holder].body.expiresAt));
  const params = { holdId: holds[holder].body.holdId };
  await action(coupons.releaseHold, { user: candidates[(holder + 1) % racers].user, params });
  assert.equal((await Coupon.findOne({ code: 'LAST10' })).reservedCount, 1);
  assert.equal(providerCalls, beforeRace);
  assert.equal((await action(coupons.releaseHold, { user: candidates[holder].user, params })).statusCode, 200);
  assert.equal((await Coupon.findOne({ code: 'LAST10' })).reservedCount, 0);
  const durations = [];
  const checkoutMetrics = await monitor();
  const started = performance.now();
  const bids = await Promise.all(candidates.map(async c => {
    const start = performance.now();
    const response = await compete(c, 'last-use');
    durations.push(performance.now() - start);
    return response;
  }));
  durations.sort((a, b) => a - b);
  const elapsed = performance.now() - started;
  const checkoutStats = await checkoutMetrics();
  console.log(JSON.stringify({ phase: 'checkout', racers, elapsedMs: Math.round(elapsed), ...checkoutStats,
    p95Ms: Math.round(durations[Math.ceil(racers * 0.95) - 1]), requestsPerSecond: Math.round(1000 * racers / elapsed),
    successes: bids.filter(r => r.statusCode === 200).length, conflicts: bids.filter(r => r.statusCode === 409).length,
    rssMiB: Math.round(process.memoryUsage().rss / 1048576) }));
  const winner = bids.findIndex(r => r.statusCode === 200);
  assert.equal(bids.filter(r => r.statusCode === 200).length, 1, 'one committed checkout gets the last use');
  assert.equal(bids.filter(r => r.statusCode === 409).length, candidates.length - 1);
  assert.equal((await compete(candidates[winner], 'last-use')).body.reused, true);
  const won = bids[winner].body.orderId;
  await Order.updateOne({ _id: won }, { $set: { 'payment.reservationExpiresAt': new Date(Date.now() + 900000) } });
  const retry = await compete(candidates[winner], 'last-use');
  assert.equal(+new Date(retry.body.couponExpiresAt), +new Date(bids[winner].body.couponExpiresAt));
  const next = candidates[(winner + 1) % candidates.length];
  const orderRetries = await Promise.all([compete(next, 'lost-race'), compete(candidates[winner], 'last-use')]);
  assert.equal(orderRetries[0].statusCode, 409);
  assert.equal(String(orderRetries[1].body.orderId), String(won));
  assert.equal(orderRetries[1].body.reused, true);
  assert.ok(applyStats.dbTransactions < racers && checkoutStats.dbTransactions < racers,
    'simultaneous final-use contenders should avoid redundant transactions');
  assert.equal((await compete(next, 'second-try')).statusCode, 409);
  assert.equal(providerCalls, beforeRace + 1);
  assert.equal(await Order.countDocuments({ couponCode: 'LAST10' }), 1);
  assert.equal(await Product.countDocuments({ _id: { $in: candidates.map(c => c.items[0].productId) }, 'physical.stock': 50 }), racers - 1);
  assert.equal((await Product.findById(next.items[0].productId)).physical.stock, 50);
  check('last coupon has one winner across independent stock rows and repeated requests', winner >= 0);
  const cancelWinner = { user: candidates[winner].user, params: { id: String(bids[winner].body.orderId) } };
  assert.equal((await action(orders.cancelOrder, cancelWinner)).statusCode, 200);
  const replacement = await compete(next, 'released');
  assert.equal(replacement.statusCode, 200);
  await action(orders.cancelOrder, cancelWinner);
  assert.equal((await compete(candidates[winner], 'repeat-cancel')).statusCode, 409);
  await Order.updateOne({ _id: replacement.body.orderId }, { $set: { 'payment.reservationExpiresAt': new Date(0) } });
  lookupFails = true;
  assert.equal((await expiry.runPaymentReservationExpirySweep()).failed, 1);
  assert.equal((await compete(candidates[winner], 'unconfirmed')).statusCode, 409);
  lookupFails = false;
  assert.equal((await expiry.runPaymentReservationExpirySweep()).expired, 1);
  providerFails = true;
  assert.equal((await compete(next, 'provider-down')).statusCode, 500);
  providerFails = false;
  const held = await compete(next, 'retry-after-down');
  assert.equal(held.statusCode, 200);
  check('cancel, repeated cancel, expiry and failed provider creation release only the owned reservation',
    (await action(orders.deleteUnpaidOrder, { user: next.user, params: { id: String(held.body.orderId) } })).statusCode === 200);

  const both = [line(a), line(b)];
  const mixedBuyer = { _id: new mongoose.Types.ObjectId() };
  const quote = codes => action(coupons.validateCoupon, {
    user: mixedBuyer, body: { codes, cartItems: both },
  });
  const codes = ['muga10', 'MUGB10'];
  const priced = await quote(codes);
  assert.equal(priced.statusCode, 200, JSON.stringify(priced.body));
  assert.equal(priced.body.discount, 20);
  assert.deepEqual(priced.body.lines.map(row => [row.code, row.discountPaise]), [['MUGA10', 1000], ['MUGB10', 1000]]);
  const payBoth = (couponQuote, key, extra = {}) => action(payments.createPaymentOrder, {
    user: mixedBuyer, body: { items: both, couponCodes: codes, couponQuote, ...extra },
    get: () => key.padEnd(20, '0'),
  });
  const quoteId = priced.body.couponQuote;
  assert.equal((await payBoth(quoteId, 'changed', { shippingAddress: { ...testAddress, city: 'New town' } })).statusCode, 409);
  assert.equal((await payBoth(quoteId, 'changed', { couponCodes: ['MUGA10'] })).statusCode, 409);
  const change = (codes, holdId) => action(coupons.holdCoupons, {
    user: mixedBuyer, body: { cartItems: both, codes, holdId },
  });
  const firstHold = (await change([codes[0]])).body;
  const secondHold = (await change(codes, firstHold.holdId)).body;
  assert.equal(+secondHold.expiresAt, +firstHold.expiresAt);
  assert.notEqual(secondHold.holdId, firstHold.holdId);
  const replay = await change(codes, firstHold.holdId);
  assert.equal(replay.body.holdId, secondHold.holdId);
  assert.equal(+replay.body.expiresAt, +firstHold.expiresAt);
  assert.equal((await change([codes[0]], firstHold.holdId)).statusCode, 409);
  const checkoutHold = { couponHoldId: secondHold.holdId };
  const pair = await payBoth(quoteId, 'mixed-paid', checkoutHold);
  assert.equal(pair.statusCode, 200, JSON.stringify(pair.body));
  assert.equal(pair.body.amount, 22000);
  assert.equal((await payBoth(quoteId, 'mixed-paid', { ...checkoutHold, couponCodes: [...codes].reverse() })).body.reused, true);
  const pairOrder = await Order.findById(pair.body.orderId);
  check('server quote binds address and allocations, retry preserves both discounts',
    pairOrder.items.map(x => x.appliedCode).join(',') === 'MUGA10,MUGB10');
  captured = { id: 'pay_test_mixed', order_id: pair.body.razorpayOrderId, amount: pair.body.amount, currency: 'INR', status: 'captured' };
  const signed = require('node:crypto').createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(captured.order_id + '|' + captured.id).digest('hex');
  const verify = () => action(payments.verifyPayment, { user: mixedBuyer, body: {
    orderId: pair.body.orderId, razorpay_order_id: captured.order_id, razorpay_payment_id: captured.id,
    razorpay_signature: signed,
  } });
  captured.amount -= 1;
  assert.equal((await verify()).statusCode, 400);
  captured.amount += 1;
  // Simulate one damaged fee in a stored receipt, then repair it and replay.
  await Order.collection.updateOne({ _id: pairOrder._id }, { $set: { 'sellerPricing.0.gatewayMinor': 213 } });
  assert.equal((await verify()).statusCode, 500);
  assert.equal((await Order.findById(pairOrder.id)).status, 'pending_payment');
  assert.equal(await load('./models/SellerEarning').countDocuments({ orderId: pairOrder._id }), 0);
  assert.equal((await Coupon.findOne({ code: 'MUGB10' })).reservedCount, 1);
  await Order.collection.updateOne({ _id: pairOrder._id }, { $set: { 'sellerPricing.0.gatewayMinor': 212 } });
  // A fee configuration change after the quote cannot change the seller's settlement.
  process.env.RAZORPAY_FEE_RATE = '4';
  const confirmations = await Promise.all([verify(), verify()]);
  process.env.RAZORPAY_FEE_RATE = '2.36';
  assert.deepEqual(confirmations.map(r => r.statusCode), [200, 200]);
  const booked = await load('./models/SellerEarning').find({ orderId: pair.body.orderId });
  assert.equal(booked.length, 2, 'both earnings must commit with payment before fulfillment');
  assert.deepEqual(booked.map(r => [r.grossAmount, r.gatewayFee, r.platformFee, r.eventCommission, r.netAmount]),
    [[90, 2.12, 0, 0, 87.88], [90, 2.12, 0, 0, 87.88]]);
  const paidCoupon = await Coupon.findOne({ code: 'MUGB10' });
  check('duplicate payment confirmations convert both reservations to uses exactly once',
    paidCoupon.usedCount === 1 && paidCoupon.reservedCount === 0 && paidCoupon.allocatedPaise === 1000 &&
    (await Coupon.findOne({ code: 'MUGA10' })).usedCount === 1);
  await load('./controllers/earningsController').createEarningsForOrder(await Order.findById(pair.body.orderId));
  const earnings = await load('./models/SellerEarning').find({ orderId: pair.body.orderId });
  assert.deepEqual(earnings.map(row => row.grossAmount), [90, 90]);
  const webhook = event => {
    const body = Buffer.from(JSON.stringify(event));
    const signature = require('node:crypto').createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(body).digest('hex');
    return action(payments.razorpayWebhook, { body, headers: { 'x-razorpay-signature': signature } });
  };
  const refundEvent = { event: 'refund.processed', payload: { refund: { entity: {
    id: 'refund_test_' + (refunds + 1), payment_id: captured.id, order_id: captured.order_id, amount: captured.amount, currency: 'INR', status: 'processed',
  } } } };
  assert.equal((await action(orders.cancelOrder, { user: mixedBuyer, params: { id: String(pair.body.orderId) } })).statusCode, 200);
  assert.equal(await load('./models/SellerEarning').countDocuments({ orderId: pair.body.orderId, status: 'reversed' }), 2);
  const wrongReference = structuredClone(refundEvent);
  wrongReference.payload.refund.entity.id = 'refund_unrelated';
  await webhook(wrongReference);
  refundMismatch = true;
  assert.equal((await webhook(refundEvent)).statusCode, 503);
  refundMismatch = false;
  assert.equal((await Order.findById(pair.body.orderId)).payment.cancellationRefundStatus, 'pending');
  assert.equal((await Coupon.findOne({ code: 'MUGB10' })).usedCount, 1);
  assert.equal((await webhook(refundEvent)).statusCode, 200);
  assert.equal((await webhook(refundEvent)).statusCode, 200);
  assert.equal((await Order.findById(pair.body.orderId)).payment.cancellationRefundStatus, 'confirmed');
  check('paid cancellation keeps the use until a confirmed full refund, including duplicate delivery',
    (await Coupon.findOne({ code: 'MUGB10' })).usedCount === 0 && (await Coupon.findOne({ code: 'MUGA10' })).reservedCount === 1);
  const oneSeller = async (code, terms) => {
    const response = await action(coupons.createCoupon, { user: { _id: sellerId }, body: {
      code, validUntil: new Date(Date.now() + 3600000).toISOString(), ...terms,
    } });
    assert.equal(response.statusCode, 201, JSON.stringify(response.body));
  };
  await oneSeller('SHIPONLY', { discountType: 'free_shipping' });
  await oneSeller('SHARED', { discountType: 'flat', discountValue: 10, perUserLimit: 1 });
  const shared = Array.from({ length: 32 }, (_, i) => ({
    user: { _id: new mongoose.Types.ObjectId() }, body: { codes: ['SHARED'],
      cartItems: i === 10 ? [line(b)] : candidates[i % racers].items },
  }));
  const beforeShared = await monitor();
  const applied = await Promise.all(shared.map(req => action(coupons.holdCoupons, req)));
  assert.equal(applied[10].statusCode, 400);
  assert.equal(applied.filter(r => r.statusCode === 200).length, 31);
  const sharedBalance = await Coupon.findOne({ code: 'SHARED' });
  assert.deepEqual([sharedBalance.reservedCount, sharedBalance.allocatedPaise], [31, 31000]);
  assert.equal((await action(coupons.holdCoupons, shared[0])).body.holdId, applied[0].body.holdId);
  const dropped = await Promise.all(applied.map((r, i) => r.body.holdId && action(coupons.releaseHold,
    { user: shared[i].user, params: { holdId: r.body.holdId } })));
  assert.equal(dropped.filter(r => r?.statusCode === 200).length, 31);
  assert.equal((await Coupon.findById(sharedBalance.id)).allocatedPaise, 0);
  const sharedStats = await beforeShared();
  assert.ok(sharedStats.dbTransactions < 31, 'overlapping requests should share transactions');
  console.log(JSON.stringify({ shared: 32, ...sharedStats }));
  await oneSeller('LIMITEDBATCH', { discountType: 'flat', discountValue: 10, usageLimit: 10, budgetCapPaise: 4000 });
  const applyLimited = c => action(coupons.holdCoupons, { user: { _id: String(c.user._id) },
    body: { codes: ['LIMITEDBATCH'], cartItems: c.items } });
  const firstLimited = await action(payments.createPaymentOrder, { user: candidates[0].user,
    body: { items: candidates[0].items, couponCode: 'LIMITEDBATCH' }, get: () => randomUUID() });
  assert.equal(firstLimited.statusCode, 200);
  const grouped = await Promise.all(candidates.slice(0, 12).map(applyLimited));
  assert.equal(grouped[0].statusCode, 409);
  assert.equal(grouped.filter(r => r.statusCode === 200).length, 3);
  const capped = await Coupon.findOne({ code: 'LIMITEDBATCH' });
  assert.deepEqual([capped.reservedCount, capped.allocatedPaise], [4, 4000]);
  for (const [i, result] of grouped.entries()) {
    if (result.statusCode !== 200) continue;
    const req = { user: candidates[i].user, params: { holdId: result.body.holdId } };
    const duplicates = await Promise.all([1, 2].map(() => action(coupons.releaseHold, req)));
    assert.ok(duplicates.every(r => r.statusCode === 200));
  }
  assert.equal((await Coupon.findById(capped.id)).allocatedPaise, 1000);
  await action(orders.cancelOrder, { user: candidates[0].user, params: { id: firstLimited.body.orderId } });
  check('batch enforces buyer history and remaining budget and releases duplicates once',
    (await Coupon.findById(capped.id)).reservedCount === 0);
  const ship = await place(both, 'SHIPONLY', 'seller-shipping');
  assert.equal(ship.statusCode, 200, JSON.stringify(ship.body));
  check('a shipping coupon waives only the eligible seller charge', ship.body.breakdown.shippingFee === 20);
  await oneSeller('BUDGET', { discountType: 'flat', discountValue: 10, budgetCapPaise: 1500 });
  const limited = (c, key, code) => action(payments.createPaymentOrder, {
    user: c.user, body: { items: c.items, couponCode: code }, get: () => key.padEnd(20, 'x'),
  });
  assert.equal((await limited(candidates[0], 'budget1', 'BUDGET')).statusCode, 200);
  assert.equal((await limited(candidates[1], 'budget2', 'BUDGET')).statusCode, 409);
  await oneSeller('PERSON', { discountType: 'flat', discountValue: 10 });
  assert.equal((await limited(candidates[2], 'person1', 'PERSON')).statusCode, 200);
  assert.equal((await limited(candidates[2], 'person2', 'PERSON')).statusCode, 409);
  assert.equal((await limited(candidates[3], 'person3', 'PERSON')).statusCode, 200);
  check('budget and per-buyer limits include unpaid reservations',
    (await Coupon.findOne({ code: 'PERSON' })).reservedCount === 2);
  const lastPayment = await compete(next, 'last-paid');
  assert.equal(lastPayment.statusCode, 200);
  captured = { id: 'pay_last', amount: lastPayment.body.amount, order_id: lastPayment.body.razorpayOrderId,
    status: 'captured', currency: 'INR' };
  const lateCapture = { event: 'payment.captured', payload: { payment: { entity: {
    ...captured, order_id: replacement.body.razorpayOrderId, id: 'pay_expired', amount: replacement.body.amount,
  } } } };
  const currentCapture = captured;
  captured = lateCapture.payload.payment.entity;
  assert.equal((await webhook(lateCapture)).statusCode, 200);
  assert.equal((await webhook(lateCapture)).statusCode, 200);
  captured = currentCapture;
  check('late capture is refunded once and cannot take the replacement hold',
    refunds === 2 && (await Coupon.findOne({ code: 'LAST10' })).reservedCount === 1);
  const interrupted = new Order({ orderNumber: 'INTERRUPTED', currency: 'INR', total: 100,
    inventoryReleased: true, status: 'failed', payment: { expiredAt: new Date(),
      lateRefundInitiatedAt: new Date(), razorpayOrderId: 'order_lost', razorpayPaymentId: 'pay_lost' } });
  await Order.collection.insertOne(interrupted.toObject());
  const resume = () => expiry.refundExpiredCapturedPayment(interrupted, { id: 'pay_lost',
    order_id: 'order_lost', amount: 10000, currency: 'INR', status: 'captured' });
  await assert.rejects(resume, /provider reconciliation/);
  lostRefund = { id: 'rfnd_lost', payment_id: 'pay_lost', amount: 9999, currency: 'INR',
    receipt: 'expired_' + interrupted._id, status: 'processed' };
  await assert.rejects(resume, /provider reconciliation/);
  lostRefund.amount++;
  await resume();
  check('ambiguous refund retries only read and require an exact match',
    refunds === 2 && (await Order.findById(interrupted._id)).payment.lateRefundId === 'rfnd_lost');
  const captureEvent = { event: 'payment.captured', payload: { payment: { entity: captured } } };
  if (process.env.WEBHOOK_RECOVERY === '1') {
    await require('./smokeWebhookRecovery')(captured, lastPayment.body.orderId);
  }
  assert.equal((await webhook(captureEvent)).statusCode, 200);
  assert.equal((await webhook(captureEvent)).statusCode, 200);
  const last = await Coupon.findOne({ code: 'LAST10' });
  check('webhook capture alone consumes the final use once', last.usedCount === 1 && last.reservedCount === 0);
  assert.equal((await compete(candidates[winner], 'after-paid')).statusCode, 409);
  await oneSeller('TOOLATE', { discountType: 'flat', discountValue: 10, usageLimit: 1 });
  const overdue = await limited(candidates[0], 'too-late', 'TOOLATE');
  assert.equal(overdue.statusCode, 200);
  // Simulate gateway reconciliation extending the worker's retry time past the buyer cutoff.
  await Order.collection.updateOne({ _id: new mongoose.Types.ObjectId(overdue.body.orderId) },
    { $set: { 'payment.couponExpiresAt': new Date(Date.now() - 2000) } });
  assert.equal((await limited(candidates[0], 'too-late', 'TOOLATE')).statusCode, 409);
  captured = { id: 'pay_toolate', order_id: overdue.body.razorpayOrderId, amount: overdue.body.amount,
    created_at: Math.floor(Date.now() / 1000), status: 'captured', currency: 'INR' };
  const afterDeadline = { event: 'payment.captured', payload: { payment: { entity: captured } } };
  assert.equal((await webhook(afterDeadline)).statusCode, 200);
  assert.equal((await webhook(afterDeadline)).statusCode, 200);
  assert.equal(refunds, 3);
  assert.equal((await Order.findById(overdue.body.orderId)).status, 'failed');
  assert.equal((await limited(candidates[1], 'after-expiry', 'TOOLATE')).statusCode, 200);
  await oneSeller('INFLIGHT', { discountType: 'flat', discountValue: 10, usageLimit: 1 });
  const pending = await limited(candidates[0], 'in-flight', 'INFLIGHT');
  const pendingId = new mongoose.Types.ObjectId(pending.body.orderId);
  const cutoff = new Date(Date.now() - 2000);
  await Order.collection.updateOne({ _id: pendingId }, { $set: {
    'payment.couponExpiresAt': cutoff, 'payment.reservationExpiresAt': cutoff,
  } });
  lookupPayment = { id: 'pay_inflight', order_id: pending.body.razorpayOrderId, amount: pending.body.amount,
    created_at: Math.floor(cutoff.getTime() / 1000) - 1, status: 'authorized', currency: 'INR' };
  assert.equal((await expiry.runPaymentReservationExpirySweep()).deferred, 1);
  const deferred = await Order.findById(pendingId);
  assert.ok(deferred.payment.reservationExpiresAt > new Date());
  assert.equal(+deferred.payment.couponExpiresAt, +cutoff);
  assert.equal((await limited(candidates[0], 'in-flight', 'INFLIGHT')).statusCode, 409);
  assert.equal((await limited(candidates[1], 'in-flight-two', 'INFLIGHT')).statusCode, 409);
  await Order.updateOne({ _id: pendingId }, { $set: { 'payment.reservationExpiresAt': cutoff } });
  lookupPayment.status = 'captured';
  assert.equal((await expiry.runPaymentReservationExpirySweep()).reconciled, 1);
  lookupPayment = undefined;
  const settled = await Coupon.findOne({ code: 'INFLIGHT' });
  check('an in-time authorization settles once without reopening the buyer timer',
    settled.usedCount === 1 && settled.reservedCount === 0 && refunds === 3);
  await oneSeller('DELHIONLY', { discountType: 'percentage', discountValue: 10, states: ['Delhi'] });
  const local = (pin, state) => action(coupons.validateCoupon, {
    user: buyer, body: { codes: ['DELHIONLY'], cartItems: candidates[0].items, shippingAddress: { pin, state } },
  });
  assert.equal((await local('700001', 'Delhi')).statusCode, 409);
  assert.equal((await local('110001', 'Delhi')).body.discount, 99.9);
  await oneSeller('FREEITEM', { discountType: 'percentage', discountValue: 100, usageLimit: 1 });
  const freeItem = await create('no-shipping', { price: 50, physical: { stock: 2, shippingFee: 0 } });
  const freeBuyer = { user: { _id: new mongoose.Types.ObjectId() }, items: [{ productId: freeItem.id, qty: 1 }] };
  const previousCalls = providerCalls;
  assert.equal((await limited(freeBuyer, 'freeorder', 'FREEITEM')).body.free, true);
  assert.equal((await limited({ ...freeBuyer, user: buyer }, 'secondfree', 'FREEITEM')).statusCode, 409);
  const zero = await Coupon.findOne({ code: 'FREEITEM' });
  check('zero-total checkout consumes directly and cannot be reused',
    zero.usedCount === 1 && zero.reservedCount === 0 && previousCalls === providerCalls);
  if (process.env.COUPON_EXPIRY_LOAD === '1') {
    const Hold = load('./models/CouponHold');
    const sweep = load('./services/couponHolds').sweepHolds;
    await oneSeller('ABANDONED', { discountType: 'flat', discountValue: 1 });
    const coupon = await Coupon.findOneAndUpdate({ code: 'ABANDONED' },
      { $set: { reservedCount: 401, allocatedPaise: 40100 } }, { returnDocument: 'after' });
    const draft = (expiresAt, couponId = coupon._id) => ({
      _id: new mongoose.Types.ObjectId(), holdId: randomUUID(), quote: 'test', expiresAt,
      claims: [{ couponId, code: 'ABANDONED', amountPaise: 100 }],
    });
    const broken = draft(new Date(0), new mongoose.Types.ObjectId());
    const active = draft(new Date(Date.now() + 300000));
    await Hold.insertMany([broken, active, ...Array.from({ length: 400 }, () => draft(new Date(1000)))]);
    const metrics = await monitor();
    const start = performance.now();
    const report = await sweep();
    console.log(JSON.stringify({ expiry: report, elapsedMs: Math.ceil(performance.now() - start), ...await metrics() }));
    assert.equal(report.released, 400);
    assert.equal(report.failed, 1);
    assert.equal((await Hold.findById(active._id)).holdId, active.holdId);
    assert.equal((await Hold.findById(broken._id)).holdId, broken.holdId);
    const balance = await Coupon.findById(coupon._id);
    assert.deepEqual([balance.reservedCount, balance.allocatedPaise], [1, 100]);
    await Hold.deleteOne({ _id: broken._id });
    await Hold.updateOne({ _id: active._id }, { $set: { expiresAt: new Date(0) } });
    const overlapping = await Promise.all([sweep(), sweep()]);
    assert.equal(overlapping[0].released + overlapping[1].released, 1);
    assert.equal((await Coupon.findById(coupon._id)).allocatedPaise, 0);
  }
  // Optional paced, open-loop load, on the same disposable replica as the race.
  if (process.env.COUPON_PACED_LOAD === '1') {
    await oneSeller('PACED', { discountType: 'flat', discountValue: 10 });
    const status = () => mongoose.connection.db.admin().serverStatus();
    const sustained = Number(process.env.COUPON_SUSTAINED_RPS || 0);
    assert.ok(Number.isInteger(sustained) && sustained >= 0 && sustained <= 400);
    const seconds = sustained ? 60 : 12;
    const { runPage, scopes, Report } = load('./services/offerReconciliation');
    await Promise.all([Report, load('./models/OrderReturn'), load('./models/Payout')].map(model => model.init()));
    const audit = async () => {
      const checked = [];
      for (const scope of scopes) checked.push(await runPage(scope, { intervalMs: 0 }));
      return checked;
    };
    const tiers = sustained ? [seconds * sustained] : process.env.COUPON_STRESS_LOAD === '1' ? [800, 1200] : [4, 40, 400];
    for (const count of tiers) {
      const before = await status();
      const cpu = process.cpuUsage();
      const start = performance.now();
      const scans = sustained && !process.env.COUPON_MULTI_PROCESS ? Promise.all(Array.from({ length: 6 }, async (_, slot) => {
        await new Promise(resolve => setTimeout(resolve, (slot * 10 + 5) * 1000));
        return audit();
      })) : Promise.resolve([]);
      const work = Promise.all(Array.from({ length: count }, async (_, index) => {
        const due = index * seconds * 1000 / count;
        await new Promise(resolve => setTimeout(resolve, due));
        const user = { _id: new mongoose.Types.ObjectId() };
        const result = await action(coupons.holdCoupons, {
          user, body: { codes: ['PACED'], cartItems: candidates[0].items },
        });
        const latency = performance.now() - start - due;
        const released = result.statusCode === 200 && await action(coupons.releaseHold, {
          user, params: { holdId: result.body.holdId },
        });
        return { latency, applied: result.statusCode, released: released?.statusCode };
      }));
      const [samples, pages] = await Promise.all([work, scans]);
      if (pages.length) {
        const flagged = pages.flat().filter(r => r.flagged);
        console.log(JSON.stringify({ pages: pages.flat().length, flagged, maxScanMs: Math.max(...pages.flat().map(r => r.durationMs)) }));
        assert.deepEqual(flagged, []);
      }
      const elapsed = performance.now() - start;
      const used = process.cpuUsage(cpu);
      const after = await status();
      const errors = samples.filter(s => s.released !== 200).length;
      const conflicts = samples.filter(s => s.applied === 409).length;
      const releaseFailures = samples.filter(s => s.applied === 200 && s.released !== 200).length;
      const balance = await Coupon.findOne({ code: 'PACED' });
      const remaining = await load('./models/CouponHold').countDocuments({ 'claims.code': 'PACED' });
      const p95 = samples.map(s => s.latency).sort((a,b) => a-b)[Math.ceil(0.95 * count) - 1];
      const windows = [];
      if (sustained) for (let i = 0; i < seconds; i += 10) {
        const slice = samples.slice(i * sustained, (i + 10) * sustained);
        windows.push({ p95: Math.ceil(slice.map(s => s.latency).sort((a,b) => a-b)[Math.ceil(slice.length * .95) - 1]),
          completed: slice.filter(s => s.released === 200).length });
      }
      console.log(JSON.stringify({ paced: count, offeredPerSecond: count / seconds, elapsedMs: Math.round(elapsed), windows,
        p95Ms: Math.ceil(p95), errors, conflicts, releaseFailures, remaining,
        cpuMs: Math.round((used.system + used.user) / 1000),
        rssMiB: Math.round(process.memoryUsage().rss / 1048576),
        dbBytesIn: after.network.bytesIn - before.network.bytesIn,
        dbCommits: after.transactions.totalCommitted - before.transactions.totalCommitted,
        dbAborts: after.transactions.totalAborted - before.transactions.totalAborted,
        connections: after.connections.current }));
      assert.deepEqual([releaseFailures, remaining, balance.reservedCount, balance.allocatedPaise], [0, 0, 0, 0]);
      // Stress probes report admission conflicts above the planning envelope.
      // No other failure or missing release is acceptable even at overload.
      assert.equal(errors, count / seconds > 34 ? conflicts : 0);
    }
  }
  const deliveryCheckout = (item, key, shippingAddress) => action(payments.createPaymentOrder, {
    user: { _id: new mongoose.Types.ObjectId() }, body: { items: [{ productId: item.id, qty: 1 }], shippingAddress },
    get: () => key.padEnd(20, 'x'),
  });
  const digitalOnly = await create('delivery-digital', { type: 'digital', price: 10 });
  assert.equal((await deliveryCheckout(digitalOnly, 'missing-download', undefined)).statusCode, 400);
  await Product.updateOne({ _id: digitalOnly._id }, { $set: { 'digital.filePublicId': 'fixture' } });
  assert.equal((await deliveryCheckout(digitalOnly, 'digital-only', undefined)).statusCode, 200);
  const worldwide = await create('delivery-export', { physical: { stock: 2, shippingZones: ['Worldwide'] } });
  const overseas = { ...testAddress, city: 'Toronto', state: 'Ontario', country: 'Canada', phone: '+1 416 555 0123', pin: 'M5V 1A1' };
  assert.equal((await deliveryCheckout(worldwide, 'international', overseas)).statusCode, 200);
  const mixedDelivery = await action(coupons.quoteCart, { user: buyer,
    body: { cartItems: [...cartItems, { productId: worldwide.id, qty: 1 }], shippingAddress: overseas } });
  assert.equal(mixedDelivery.body.field, 'country');
  check('digital checkout needs no address and every physical item must support international shipping', true);
  console.log('All isolated variant purchase checks passed.');
}
const main = process.send && process.env.COUPON_RACE_DB ? raceWorker : run;
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => mongoose.disconnect());
