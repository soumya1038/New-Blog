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
process.env.PLATFORM_TRANSACTION_FEE = '0';
process.env.FREE_SHIPPING_THRESHOLD = '1000';
let providerCalls = 0;
let providerFails = false;
class FakeRazorpay {
  constructor() {
    this.orders = {
      create: async ({ amount }) => {
        providerCalls += 1;
        if (providerFails) throw Error('synthetic provider failure');
        return { id: 'order_variant_test_' + providerCalls, amount };
      },
      fetchPayments: async () => ({ items: [] }),
    };
  }
}
load('razorpay');
require.cache[load.resolve('razorpay')].exports = FakeRazorpay;
const Product = load('./models/Product');
const Order = load('./models/Order');
const Cart = load('./models/Cart');
load('./models/User');
const cart = load('./controllers/productController');
const payments = load('./controllers/paymentController');
const orders = load('./controllers/orderController');
const expiry = load('./services/paymentReservationService');
const { calculateCouponApplication } = load('./utils/couponRules');

function check(name, value) {
  assert.ok(value, name);
  console.log('PASS ' + name);
}
async function action(controller, req = {}) {
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await controller({ body: {}, query: {}, params: {}, app: { get: () => null }, get: () => '', ...req }, res);
  return res;
}
async function run() {
  await mongoose.connect(uri, { dbName: 'variant_purchases_' + randomUUID().replaceAll('-', ''), serverSelectionTimeoutMS: 10000 });
  await Promise.all([Product.init(), Cart.init(), Order.init()]);
  const sellerId = new mongoose.Types.ObjectId();
  const user = { _id: new mongoose.Types.ObjectId() };
  const create = (suffix, opts) => Product.create({ sellerId, status: 'active', type: 'physical', title: 'Demo mug', slug: 'demo-' + suffix + '-' + user._id, price: 999, physical: { stock: 50, shippingFee: 20 }, ...opts });
  const product = await create('variants', { variantListings: [
    { id: 'sand', title: 'Sand mug', price: 125, stock: 4, images: ['/sand.png'] },
    { id: 'blue', title: 'Blue mug', price: 225, stock: 3, images: ['/blue.png'] },
    { id: 'hidden', title: 'Hidden mug', active: false, price: 100, stock: 5 },
  ] });
  const base = await create('base', {});
  const productId = String(product._id);
  const baseId = String(base._id);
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
  const updated = await action(cart.updateCartItem, { user, body: { productId, variantId: 'blue', qty: 2 } });
  check('quantity edit targets one variant', updated.body.cart.items.find(i => i.variantId === 'blue').qty === 2 && updated.body.cart.items.find(i => i.variantId === 'sand').qty === 2);
  const removed = await action(cart.removeFromCart, { user, params: { productId }, query: { variantId: 'blue' } });
  check('remove targets one variant', removed.body.cart.items.length === 2 && removed.body.cart.items.some(i => i.variantId === 'sand'));
  const estimate = await action(cart.getDeliveryEstimate, { query: { pincode: '700019', variantId: 'blue' }, params: { id: productId } });
  check('variant stock and unverified delivery status are distinct', estimate.body.estimate.variantId === 'blue'
    && estimate.body.estimate.stockAvailable && estimate.body.estimate.deliverable === null
    && estimate.body.estimate.serviceability === 'unverified');
  const coupon = calculateCouponApplication({
    coupon: { code: 'TEST', isActive: true, scope: 'product', applicableProducts: [productId], discountType: 'percentage', discountValue: 10 },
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
  console.log('All isolated variant purchase checks passed.');
}
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => mongoose.disconnect());
