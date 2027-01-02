// Local HTTP journey. All identities, goods, payments and carrier references are synthetic.
const assert = require('node:assert/strict');
const { randomUUID, createHmac } = require('node:crypto');
const { once } = require('node:events');
const mongoose = require('mongoose');
const express = require('express');
const jwt = require('jsonwebtoken');
const { withReplica } = require('./runRazorpayTestReplica');

assert.equal(process.env.NODE_ENV, 'test');
assert.ok(!process.env.MONGODB_URI && !process.env.RAZORPAY_KEY_ID && !process.env.RAZORPAY_KEY_SECRET);
Object.assign(process.env, { OFFER_CAMPAIGNS_ENABLED: 'false', RAZORPAYX_AUTO_PAYOUTS: 'false',
  JWT_SECRET: randomUUID(), RAZORPAY_KEY_SECRET: randomUUID(), RAZORPAY_WEBHOOK_SECRET: randomUUID(),
  ENCRYPTION_KEY: randomUUID().replaceAll('-', ''), COMMISSION_RATE: '0', PLATFORM_TRANSACTION_FEE: '0',
  RAZORPAY_FEE_RATE: '2.36', FREE_SHIPPING_THRESHOLD: '1000' });
const id = () => new mongoose.Types.ObjectId();
const sign = (key, text) => createHmac('sha256', key).update(text).digest('hex');
const captures = new Map(), refunds = new Map();
let requests = 0, loseReply = false;
require('razorpay');
require.cache[require.resolve('razorpay')].exports = class {
  orders = { create: async ({ amount, currency }) => ({ id: 'order_' + id(), amount, currency }) };
  payments = {
    fetch: async key => captures.get(key),
    refund: async (payment_id, { amount, receipt }) => {
      requests++;
      const row = { id: 'rfnd_' + id(), payment_id, amount, receipt, currency: 'INR', status: 'pending' };
      refunds.set(payment_id, row);
      if (loseReply) throw Error('synthetic response lost');
      return row;
    },
    fetchRefund: async key => refunds.get(key),
  };
};
const queue = require('../jobs/queueService');
queue.enqueueEmailJob = async () => {};
queue.enqueueMarketplaceJob = async () => {};
const Order = require('../models/Order');
const Product = require('../models/Product');
const Cart = require('../models/Cart');
const Shipment = require('../models/Shipment');
const Earning = require('../models/SellerEarning');
const { fulfillOrderById } = require('../services/marketplaceFulfillmentService');
const buyer = id(), a = id(), b = id(), stranger = id(), admin = id();
const address = { name: 'Test Recipient', addressLine1: '1 Sample Street', city: 'Delhi',
  state: 'Delhi', country: 'India', pin: '110001', phone: '9999900000' };
async function exercise(base) {
  const db = mongoose.connection.db;
  await db.collection('users').insertMany([buyer, a, b, stranger, admin].map((_id, n) => ({
    _id, username: 'fixture' + n, email: 'fixture' + n + '@example.invalid', name: 'Sample ' + n, isSeller: [a, b].includes(_id),
    role: _id === admin ? 'admin' : 'user', authVersion: 0, isActive: true, isVerified: true,
  })));
  for (const model of [require('../models/BackInStockAlert'), require('../models/Review'), require('../models/SupportRequest'), Product, Order, Cart, Shipment, Earning, require('../models/IdempotencyKey')]) await model.init();
  async function call(user, path, body, expected = 200, method = body ? 'POST' : 'GET', extra = {}) {
    const headers = { 'content-type': 'application/json', ...extra };
    if (user) headers.authorization = 'Bearer ' + jwt.sign({ id: String(user), authVersion: 0, tokenType: 'access' },
      process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '5m' });
    const res = await fetch(base + path, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    const value = await res.json();
    assert.ok([expected].flat().includes(res.status), method + ' ' + path + ' ' + res.status + ' ' + value.message);
    return value;
  }
  const create = (sellerId, slug, price) => Product.create({ sellerId, slug, title: 'Journey ' + slug, price,
    status: 'active', type: 'physical', physical: { stock: 20, shippingFee: 0, returnWindowDays: 7 } });
  const first = await create(a, 'journey-paper', 100), second = await create(b, 'journey-pencil', 50);
  const line = p => ({ productId: p.id, qty: 1 });
  const both = [line(first), line(second)];
  const patch = (user, path, data = {}, expected) => call(user, path, data, expected, 'PATCH');
  const stock = async p => (await Product.findById(p.id)).physical.stock;
  const sales = async p => (await Product.findById(p.id)).stats.sales;
  const webhook = data => call(null, '/payments/webhook/razorpay', data, 200, 'POST',
    { 'x-razorpay-signature': sign(process.env.RAZORPAY_WEBHOOK_SECRET, JSON.stringify(data)) });
  async function reserve(items) {
    const quote = await call(buyer, '/coupons/quote', { cartItems: items, shippingAddress: address });
    const request = { items, shippingAddress: address, couponQuote: quote.couponQuote };
    const headers = { 'idempotency-key': randomUUID() };
    const checkout = () => call(buyer, '/payments/create-order', request, 200, 'POST', headers);
    const purchase = await checkout();
    assert.equal((await checkout()).orderId, purchase.orderId);
    assert.equal(purchase.amount, Math.round(quote.breakdown.total * 100));
    return purchase;
  }
  async function pay(purchase, byWebhook = false) {
    const payment = { id: 'pay_' + id(), order_id: purchase.razorpayOrderId, amount: purchase.amount,
      currency: 'INR', status: 'captured', captured: true };
    captures.set(payment.id, payment);
    const confirm = () => byWebhook ? webhook({ event: 'payment.captured', payload: { payment: { entity: payment } } })
      : call(buyer, '/payments/verify', { orderId: purchase.orderId, razorpay_order_id: payment.order_id,
        razorpay_payment_id: payment.id, razorpay_signature: sign(process.env.RAZORPAY_KEY_SECRET, payment.order_id + '|' + payment.id) });
    await confirm();
    await confirm();
    assert.equal((await Order.findById(purchase.orderId)).status, 'paid');
    return payment;
  }
  const cancel = (orderId, expected) => patch(buyer, '/orders/' + orderId + '/cancel', { reason: 'Fixture cancellation' }, expected);
  const ship = (user, orderId, trackingNumber, expected) =>
    patch(user, '/orders/seller/orders/' + orderId + '/ship', { courier: 'Fixture', trackingNumber }, expected);
  const complete = (orderId, expected) => patch(buyer, '/orders/' + orderId + '/complete', {}, expected);
  const detail = async (user, orderId) => (await call(user, '/orders/' + orderId)).order;
  const hide = orderId => call(buyer, '/orders/' + orderId, null, 200, 'DELETE');
  const confirmRefund = async payment => {
    const entity = refunds.get(payment.id);
    assert.equal(entity.amount, payment.amount);
    entity.status = 'processed';
    const event = { event: 'refund.processed', payload: { refund: { entity } } };
    await webhook(event);
    await webhook(event);
  };

  await call(null, '/orders', null, 401);
  await Product.updateMany({ _id: { $in: [first._id, second._id] } }, { $set: { category: ['Writing'] } });
  const home = await call(null, '/marketplace?includeCategories=true&limit=1');
  const writing = home.navigation.categories.find(row => row.label === 'Writing');
  assert.equal(writing.count, 2);
  const results = await call(null, '/marketplace?' + new URLSearchParams({
    search: 'journey', category: writing.label, minPrice: '50', maxPrice: '100', sort: 'price', order: 'desc',
  }));
  assert.equal(results.products.length, 2);
  assert.deepEqual(results.products.map(p => p._id), [first.id, second.id]);
  for (const card of results.products) {
    const previewed = await call(null, '/marketplace/catalogue/preview/' + card._id);
    const option = previewed.product.options[0];
    assert.equal(option.available, true);
    assert.equal(option.price, card.price);
    const { product } = await call(null, '/marketplace/' + card.slug);
    assert.equal(product.price, card.price);
    await call(buyer, '/marketplace/cart/add', { productId: product._id, qty: 1, price: 0,
      expectedUnitPricePaise: Math.round(option.price * 100) });
  }
  const chosen = (await call(buyer, '/marketplace/cart')).cart.items;
  assert.equal(chosen.length, 2);
  const service = await Product.create({ sellerId: a, slug: 'setup', title: 'Setup service', price: 50,
    status: 'active', type: 'service' });
  const mixed = await call(buyer, '/coupons/quote', { cartItems: [line(first), line(service)], shippingAddress: address }, 400);
  assert.match(mixed.message, /services separately/);
  assert.equal(await Order.countDocuments(), 0);
  const purchase = await reserve(chosen.map(({ productId, qty }) => ({
    productId: productId._id, qty, expectedUnitPricePaise: Math.round(productId.price * 100),
  })));
  assert.equal(purchase.amount, 15000);
  const third = await create(a, 'other-item', 60);
  await call(buyer, '/marketplace/cart/add', line(third));
  const placed = purchase.orderId;
  const pending = async seller => (await call(seller, '/seller/dashboard/stats?summary=pending')).stats.pendingOrders;
  assert.equal(await pending(a), 0);
  assert.deepEqual((await detail(a, placed)).shipping, {});
  await ship(a, placed, 'UNPAID', 409);
  await pay(purchase);
  assert.deepEqual((await Cart.findOne({ userId: buyer })).items.map(i => String(i.productId)), [third.id]);
  await fulfillOrderById(placed);
  await fulfillOrderById(placed);
  assert.equal(await Earning.countDocuments({ orderId: placed }), 2);
  assert.equal(await Shipment.countDocuments({ orderId: placed }), 2);
  assert.equal(await sales(first), 1);
  await call(stranger, '/orders/' + placed, null, 404);
  await ship(stranger, placed, 'UNRELATED', 403);
  const queueFor = async (user, queue) => (await call(user, '/orders/seller/orders?queue=' + queue)).orders;
  assert.equal((await queueFor(a, 'to_dispatch')).length, 1);
  await ship(a, placed, 'LEFT');
  assert.equal(await pending(a), 0);
  assert.equal(await pending(b), 1);
  assert.equal((await queueFor(a, 'to_dispatch')).length, 0);
  assert.equal((await queueFor(b, 'to_dispatch')).length, 1);
  assert.equal((await queueFor(a, 'in_transit'))[0].status, 'shipped');
  await ship(a, placed, 'LEFT');
  await ship(a, placed, 'CHANGED', 409);
  assert.equal((await detail(buyer, placed)).status, 'processing');
  assert.equal((await detail(a, placed)).status, 'shipped');
  assert.ok(!JSON.stringify(await detail(b, placed)).includes('LEFT'));
  await complete(placed, [400, 409]);
  await cancel(placed, 409);
  await ship(b, placed, 'RIGHT');
  const sent = await detail(buyer, placed);
  assert.equal(sent.status, 'shipped');
  assert.deepEqual(sent.shipping.parcels.map(p => p.trackingNumber).sort(), ['LEFT', 'RIGHT']);
  await complete(placed);
  await complete(placed);
  assert.equal(await Shipment.countDocuments({ orderId: placed, status: 'delivered' }), 2);
  await cancel(placed, [400, 409]);
  assert.equal((await detail(buyer, placed)).status, 'completed');
  console.log('PASS discovery, detail, cart, server price, capture replay, two seller shipments and delivery');

  const feedback = '/marketplace/' + first.id + '/reviews';
  const posted = { orderId: placed, rating: 4, title: 'As described' };
  await call(stranger, feedback, posted, 403);
  await call(buyer, feedback, { ...posted, variantId: 'other' }, 400);
  const rating = (await call(buyer, feedback, posted, 201)).review;
  assert.equal(rating.orderId, undefined);
  assert.equal(rating.isVerifiedPurchase, true);
  assert.equal((await call(buyer, feedback, posted, 400)).code, 'ALREADY_REVIEWED');
  assert.deepEqual((await detail(buyer, placed)).reviewedProductIds, [first.id]);
  assert.equal((await detail(a, placed)).reviewedProductIds, undefined);
  const reviews = await call(null, feedback + '?rating=4');
  assert.equal(reviews.reviews[0].orderId, undefined);
  assert.equal(reviews.reviews.length, 1);
  await call(null, feedback + '?page=0', null, 400);
  const ratingPage = await call(null, '/marketplace/' + first.slug);
  assert.equal(ratingPage.ratingSummary.average, 4);
  assert.equal(ratingPage.ratingSummary.distribution['4'], 1);

  const gateway = require('../services/orderReturnGateway');
  gateway.configuredRefundKey = () => 'rzp_test_synthetic';
  let providerReturn;
  gateway.issueOrCheckRefund = async refund => {
    assert.equal(providerReturn, undefined);
    providerReturn = { id: 'rfnd_' + id(), payment_id: refund.paymentId, receipt: refund.receipt,
      amount: refund.amountMinor, currency: refund.currency, status: 'pending' };
    return providerReturn;
  };
  gateway.fetchRefund = async (refund, providerId) => {
    assert.equal(providerId, providerReturn.id);
    assert.equal(refund.amountMinor, providerReturn.amount);
    return providerReturn;
  };
  const returnsPath = '/returns/order/' + placed;
  const available = await call(buyer, returnsPath);
  assert.equal(available.items.length, 2);
  const requestPath = returnsPath + '/item/' + sent.items.find(item => item.productId._id === first.id)._id;
  const request = { reason: 'damaged', resolution: 'refund', quantity: 1, details: 'Damaged in transit.',
    photoUnavailable: 'Packaging discarded before inspection.' };
  await call(stranger, requestPath, request, 404);
  let record = (await call(buyer, requestPath, request, 201)).return;
  const casePath = '/returns/' + record.id;
  assert.equal((await call(buyer, requestPath, request)).return.id, record.id);
  const step = async (action, input = {}) => {
    record = (await patch(a, casePath, { revision: record.revision, action, note: 'Synthetic inspection record', ...input })).return;
  };
  await patch(b, casePath, { action: 'approve', note: 'Wrong seller' }, [403, 404]);
  assert.equal(record.status, 'under_review');
  await patch(a, casePath, { action: 'approve', note: 'Needs independent review' }, 409);
  record = (await patch(admin, casePath, { action: 'approve', note: 'Synthetic case reviewed' })).return;
  await step('schedule_pickup', { reference: 'LOCAL-123', pickupAt: new Date(Date.now() + 86400000).toISOString() });
  await step('record_pickup', { reference: 'LOCAL-123' });
  await step('record_receipt', { receivedQuantity: 1 });
  await step('accept_inspection', { confirmInspection: true });
  await call(buyer, casePath + '/refund-quote', null, 403);
  const quote = await call(admin, casePath + '/refund-quote');
  assert.equal(quote.amountMinor, 10000);
  const issue = amountMinor => call(admin, casePath + '/refund', { amountMinor, revision: quote.revision }, 403);
  await issue(quote.amountMinor);
  const approve = async (amountMinor, status) => {
    const { token } = await require('../utils/twoFactor').createVerifiedActionToken({
      userId: admin, action: 'admin_issue_item_return_refund',
    });
    return call(admin, casePath + '/refund', { amountMinor, revision: quote.revision }, status, 'POST',
      { 'x-sensitive-action-token': token });
  };
  await approve(quote.amountMinor + 1, 409);
  assert.equal((await approve(quote.amountMinor, 200)).return.status, 'refund_pending');
  providerReturn.status = 'processed';
  for (let i = 0; i < 2; i++) await webhook({ event: 'refund.processed', payload: { refund: { entity: providerReturn } } });
  assert.equal((await call(buyer, returnsPath)).returns[0].status, 'refunded');
  assert.equal((await Earning.findOne({ orderId: placed, sellerId: a })).netAmount, 0);
  assert.equal((await Earning.findOne({ orderId: placed, sellerId: b })).netAmount, 48.82);
  assert.equal((await Order.findById(placed).select('+returnRefundCommittedMinor')).returnRefundCommittedMinor, 10000);
  console.log('PASS return request, pickup, inspection, protected refund quote, duplicate events and independent seller totals');

  const otherItem = sent.items.find(item => item.productId._id === second.id);
  const rep = await call(buyer, returnsPath + '/item/' + otherItem._id, { ...request, resolution: 'replacement' }, 201);
  const repPath = '/returns/' + rep.return.id;
  let state = rep.return;
  for (const [actor, action, input] of [
    [admin, 'approve'], [b, 'schedule_pickup', { reference: 'RET-2', pickupAt: new Date(Date.now() + 86400000) }],
    [b, 'record_pickup', { reference: 'RET-2' }], [b, 'record_receipt', { receivedQuantity: 1 }],
    [b, 'accept_inspection', { confirmInspection: true }],
  ]) {
    state = (await patch(actor, repPath, { action, revision: state.revision, note: 'Synthetic return', ...input })).return;
  }
  const createReplacement = user => call(user, repPath + '/replacement', { revision: state.revision }, user === b ? 200 : 404);
  await createReplacement(a);
  const originalStock = await stock(second);
  const replacement = (await createReplacement(b)).return.replacementOrder.id;
  assert.equal((await createReplacement(b)).return.replacementOrder.id, replacement);
  assert.equal(await stock(second), originalStock - 1);
  const cases = '/returns/seller/cases';
  await call(buyer, cases, null, 403);
  await call(a, cases + '?after=invalid', null, 400);
  const mine = (await call(b, cases)).returns;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].replacementId, replacement);
  assert.ok(!JSON.stringify(mine).includes('Synthetic return'));
  assert.equal((await call(a, cases)).returns[0].status, 'refunded');
  assert.equal((await queueFor(b, 'to_dispatch'))[0].replacementForOrderId, placed);
  assert.equal(await pending(b), 1);
  assert.equal((await call(b, '/seller/dashboard/stats')).stats.totalOrders, 1);
  await cancel(replacement, 409);
  await ship(a, replacement, 'OTHER', 404);
  await ship(b, replacement, 'REPLACEMENT');
  await ship(b, replacement, 'REPLACEMENT');
  await complete(replacement);
  const received = await detail(buyer, replacement);
  assert.equal(received.status, 'completed');
  assert.equal(received.payment.paidAt, null);
  assert.equal(received.total, 0);
  assert.equal(await Earning.countDocuments({ orderId: replacement }), 0);
  assert.equal(await Shipment.countDocuments({ orderId: replacement, status: 'delivered' }), 1);
  assert.equal(await sales(second), 1);
  console.log('PASS replacement reservation, owner-only dispatch, receipt and no second sale');

  const help = '/support/orders/' + placed;
  await call(null, help, null, 401);
  await call(stranger, help, null, 404);
  const opening = { revision: -1, message: 'Please help me track the second shipment.', orderId: replacement };
  const [opened, duplicate] = await Promise.all([call(buyer, help, opening), call(buyer, help, opening)]);
  assert.equal(opened.thread.referenceNumber, duplicate.thread.referenceNumber);
  assert.equal((await call(a, help)).thread, null);
  const sellerThread = await call(a, help, { ...opening, message: 'I need to check a courier handover.' });
  assert.notEqual(sellerThread.thread.referenceNumber, opened.thread.referenceNumber);
  assert.equal((await call(b, help)).thread, null);
  const ticket = await require('../models/SupportRequest').findOne({ referenceNumber: opened.thread.referenceNumber });
  assert.equal(String(ticket.orderId), placed);
  const adminTicket = '/support/admin/requests/' + ticket.id;
  await patch(admin, adminTicket, { revision: 0, status: 'closed' }, 403);
  const staff = async (data, expected = 200) => {
    const { token } = await require('../utils/twoFactor').createVerifiedActionToken({
      userId: admin, action: 'admin_update_support_request',
    });
    return call(admin, adminTicket, data, expected, 'PATCH', { 'x-sensitive-action-token': token });
  };
  await staff({ revision: 0, status: 'waiting_for_user' }, 400);
  await staff({ revision: 0, status: 'waiting_for_user', reply: 'Which parcel needs help?', adminNotes: 'Staff only' });
  const waiting = await call(buyer, help);
  assert.equal((await call(buyer, '/orders')).orders.find(o => o._id === placed).supportStatus, 'waiting_for_user');
  assert.equal((await queueFor(a, 'all')).find(o => o._id === placed).supportStatus, 'open');
  assert.equal((await queueFor(b, 'all')).find(o => o._id === placed).supportStatus, undefined);
  assert.equal(waiting.thread.messages[0].text, 'Which parcel needs help?');
  assert.ok(!JSON.stringify(waiting).includes('Staff only'));
  const supportModel = require('../models/SupportRequest');
  const findSupport = supportModel.find;
  try {
    supportModel.find = () => { throw Error('Simulated support outage'); };
    assert.equal((await queueFor(b, 'delivered')).some(o => o._id === placed), true);
  } finally { supportModel.find = findSupport; }
  const answer = { revision: 1, message: 'The second parcel.' };
  await call(buyer, help, answer);
  assert.equal((await call(buyer, help, answer)).thread.messages.length, 2);
  await staff({ revision: 1, reply: 'Stale decision', status: 'closed' }, 409);
  await staff({ revision: 2, reply: 'Carrier delivery was confirmed.', status: 'resolved' });
  const resolved = (await call(buyer, help)).thread;
  assert.equal(resolved.status, 'resolved');
  assert.equal(resolved.messages.length, 3);
  assert.equal((await call(buyer, help, { revision: 3, message: 'Still need help' })).thread.status, 'open');
  assert.equal((await detail(buyer, placed)).status, 'completed');
  console.log('PASS private order support, concurrent intake, admin step-up, reply privacy, retries and stale decisions');

  const beforeStock = await stock(first);
  const beforeSales = await sales(first);
  for (const fulfilled of [false, true]) {
    await call(buyer, '/marketplace/cart/add', line(first));
    const next = await reserve([line(first)]);
    if (fulfilled) await patch(buyer, '/marketplace/cart/update', { productId: first.id, qty: 2 });
    const payment = await pay(next, true);
    const cart = await Cart.findOne({ userId: buyer });
    assert.ok(cart.items.some(i => String(i.productId) === third.id));
    assert.equal(cart.items.find(i => String(i.productId) === first.id)?.qty, fulfilled ? 2 : undefined);
    const key = next.orderId;
    if (fulfilled) await fulfillOrderById(key);
    loseReply = !fulfilled;
    const prior = requests;
    await Promise.all([cancel(key, [200, 400, 409]), cancel(key, [200, 400, 409])]);
    loseReply = false;
    assert.equal(requests, prior + 1);
    assert.equal((await detail(buyer, key)).payment.cancellationRefundStatus, 'pending');
    assert.equal(await sales(first), beforeSales);
    assert.equal(await stock(first), beforeStock);
    if (fulfilled) {
      assert.equal(await Earning.countDocuments({ orderId: key, status: 'reversed' }), 1);
      assert.equal(await Shipment.countDocuments({ orderId: key, status: 'cancelled' }), 1);
    }
    await call(buyer, '/orders/' + key, null, 409, 'DELETE');
    await confirmRefund(payment);
    assert.equal((await detail(buyer, key)).payment.cancellationRefundStatus, 'confirmed');
    await hide(key);
    await call(buyer, '/orders/' + key, null, 404);
    assert.equal((await Order.findById(key)).payment.cancellationRefundStatus, 'confirmed');
    assert.equal(await sales(first), beforeSales);
  }
  const unpaid = await reserve([line(first)]);
  await cancel(unpaid.orderId);
  await hide(unpaid.orderId);
  await call(buyer, '/orders/' + unpaid.orderId, null, 404);
  const late = { id: 'pay_' + id(), order_id: unpaid.razorpayOrderId, currency: 'INR',
    amount: unpaid.amount, status: 'captured', captured: true };
  captures.set(late.id, late);
  const before = requests;
  for (let i = 0; i < 2; i++) await webhook({ event: 'payment.captured', payload: { payment: { entity: late } } });
  assert.equal(requests, before + 1);
  assert.equal((await detail(buyer, unpaid.orderId)).payment.cancellationRefundStatus, 'pending');
  await confirmRefund(late);
  const cancelled = await detail(buyer, unpaid.orderId);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.payment.cancellationRefundStatus, 'confirmed');
  assert.equal(await stock(first), beforeStock);
  assert.equal(await Earning.countDocuments({ orderId: unpaid.orderId }), 0);
  console.log('PASS cart updates during payment, late capture after cancellation and single refund');
  console.log('PASS cancellation before and after fulfillment, duplicate refund confirmation, lost response and history retention');

  const race = await reserve([line(first)]);
  const racedPayment = await pay(race);
  await fulfillOrderById(race.orderId);
  const countBeforeRace = requests;
  const [dispatch, cancellation] = await Promise.all([
    ship(a, race.orderId, 'RACE', [200, 409]), cancel(race.orderId, [200, 400, 409]),
  ]);
  const result = await detail(buyer, race.orderId);
  const sentFirst = result.status === 'shipped';
  assert.equal(Boolean(dispatch.success), sentFirst);
  assert.equal(Boolean(cancellation.success), !sentFirst);
  assert.equal(requests, countBeforeRace + (sentFirst ? 0 : 1));
  assert.equal(await stock(first), beforeStock - Number(sentFirst));
  assert.equal(await sales(first), beforeSales + Number(sentFirst));
  assert.equal((await Shipment.findOne({ orderId: race.orderId })).status, sentFirst ? 'in_transit' : 'cancelled');
  if (sentFirst) await complete(race.orderId);
  else await confirmRefund(racedPayment);
  console.log('PASS dispatch and cancellation race', result.status);

  const servicePurchase = await reserve([line(service)]);
  const serviceRoute = '/orders/seller/orders/' + servicePurchase.orderId + '/deliver';
  await patch(a, serviceRoute, {}, 409);
  await pay(servicePurchase);
  await patch(b, serviceRoute, {}, 404);
  assert.equal(await pending(a), 1);
  const delivered = await patch(a, serviceRoute);
  assert.equal(delivered.order.status, 'delivered');
  await patch(a, serviceRoute);
  assert.equal(await pending(a), 0);
  assert.equal((await detail(buyer, servicePurchase.orderId)).status, 'delivered');
  const closed = '/orders/seller/orders?queue=delivered&limit=1&page=';
  const page1 = await call(a, closed + 1);
  const page2 = await call(a, closed + 2);
  assert.notEqual(page1.orders[0]._id, page2.orders[0]._id);
  await call(a, '/orders/seller/orders?queue=unknown', null, 400);
  console.log('PASS seller counters, private address, service delivery, queue filters and pagination');

  // Discovery and checkout must agree on the seller, option, price and minimum.
  const fixture = { title: 'Quartz probe', type: 'physical', status: 'active', price: 999,
    category: ['Instruments'], physical: { stock: 10, minimumOrderQuantity: 2 } };
  const options = [
    { id: 'short', price: 1, stock: 1 }, { id: 'off', price: 2, stock: 4, active: false },
    { id: 'blue', price: 75, stock: 3 }, { id: 'green', price: 45, compareAtPrice: 60, stock: 2, images: ['/green'] },
  ];
  const probe = await Product.create({ ...fixture, sellerId: a, slug: 'probe-a', variantListings: options });
  await Product.create({ ...fixture, sellerId: b, slug: 'probe-b', price: 60 });
  await Product.create({ ...fixture, sellerId: b, slug: 'probe-out', physical: { stock: 0 } });
  await Product.create({ ...fixture, sellerId: a, slug: 'probe-unrelated', title: 'Different tool' });
  await Product.create({ ...fixture, sellerId: a, slug: 'probe-hidden', qcManaged: true, qcBlocked: true });
  await Product.create({ ...fixture, sellerId: a, slug: 'probe-duplicate', variantListings: [options[2], options[2]] });
  const sectionsUrl = '/marketplace/catalogue/sections';
  await call(buyer, sectionsUrl + '?sellerId=' + a, null, 400);
  const [publicPlan, buyerPlan] = await Promise.all([call(null, sectionsUrl), call(buyer, sectionsUrl)]);
  assert.deepEqual(publicPlan, buyerPlan);
  assert.equal(publicPlan.products.find(p => p._id === probe.id).selectedVariantId, 'green');
  assert.ok(!publicPlan.products.some(p => p.sellerId || ['probe-out', 'probe-hidden', 'probe-duplicate'].includes(p.slug)));
  const search = '/marketplace?search=quartz&sort=price&order=asc';
  const [all, none] = await Promise.all([search, search.replace('quartz', 'not-a-probe')].map(url => call(null, url)));
  assert.equal(none.total, 0);
  assert.equal(all.total, 2);
  assert.deepEqual(all.products.map(p => [p.slug, p.price, p.selectedVariantId, p.physical.stock]),
    [['probe-a', 45, 'green', 2], ['probe-b', 60, undefined, 10]]);
  assert.equal((await call(null, search + '&limit=1&page=2')).products[0].slug, 'probe-b');
  const filtered = await call(null, search + '&minPrice=70&maxPrice=80');
  assert.equal(filtered.total, 1);
  assert.equal(filtered.products[0].selectedVariantId, 'blue');
  const facets = '&includeCategories=true&limit=1';
  const firstMatch = await call(null, search + facets);
  assert.deepEqual(firstMatch.navigation, { trail: [], categories: [{ label: 'Instruments', count: 2 }] });
  assert.equal(firstMatch.products.length, 1);
  assert.equal(firstMatch.products[0].selectedVariantId, 'green');
  const narrowed = await call(buyer, search + facets + '&category=Instruments&minPrice=70');
  assert.deepEqual(narrowed.navigation, { trail: ['Instruments'], categories: [] });
  assert.equal(narrowed.products[0].selectedVariantId, 'blue');
  assert.equal(narrowed.total, 1);
  assert.equal((await call(null, search + '&page=2&limit=1')).products[0].slug, 'probe-b');
  assert.equal(all.navigation, undefined);
  for (const invalid of ['minPrice=1.999', 'rating=6', 'minPrice=2&maxPrice=1', 'page=1x',
    'sort=unknown', 'order=up', 'isFree=yes', 'minPrice=1&minPrice=2', 'category=' + 'x'.repeat(81)]) {
    await call(null, '/marketplace?' + invalid, null, 400);
  }
  const categoryBrowse = '/marketplace?category=Instruments&includeCategories=true';
  await Product.updateOne({ _id: probe._id }, { $set: { averageRating: 4.7, 'stats.sales': 4 } });
  await Product.updateOne({ slug: 'probe-b' }, { $set: { averageRating: 3, 'stats.sales': 6 } });
  assert.equal((await call(null, categoryBrowse + '&rating=4.5')).total, 1);
  assert.equal((await call(null, categoryBrowse + '&sort=rating')).products[0].slug, 'probe-a');
  assert.equal((await call(null, categoryBrowse + '&collection=bestsellers')).products[0].slug, 'probe-b');
  assert.equal((await call(null, categoryBrowse + '&collection=bestsellers&sort=price&order=asc')).products[0].slug, 'probe-a');
  assert.equal((await call(null, categoryBrowse + '&collection=deals')).total, 1);
  assert.equal((await call(null, categoryBrowse + '&collection=local')).total, 0);
  assert.equal((await call(null, categoryBrowse + '&isFree=true')).total, 0);
  await Product.updateOne({ _id: probe._id }, { $set: { title: 'Quartz', createdAt: new Date(1) } },
    { timestamps: false, overwriteImmutable: true });
  assert.equal((await call(null, '/marketplace?search=quartz&sort=relevance')).products[0].slug, 'probe-a');
  assert.equal((await call(null, '/marketplace?search=quartz&sort=newest')).products[0].slug, 'probe-b');
  await Product.updateOne({ _id: probe._id }, { $set: { title: fixture.title } });
  console.log('PASS full-result category counts, collection membership, price, rating, sorting and paging');
  const suggestions = (await call(null, '/marketplace/suggestions?q=quartz')).suggestions.filter(i => i.type === 'product');
  assert.equal(suggestions.length, 2);
  assert.equal(suggestions.find(i => i.slug === probe.slug).price, 45);
  const page = await call(null, '/marketplace/probe-b');
  assert.deepEqual(page.related.map(i => i.price).sort((x,y) => x-y), [45, 999]);
  const estimate = '/marketplace/' + probe.id + '/delivery-estimate?variantId=green&pincode=';
  await call(null, estimate + '999999', null, 400);
  assert.equal((await call(null, estimate + '110001')).estimate.stockAvailable, true);
  const sharedPin = Object.keys(require('../data/catalog-postal-directory.json').districts)[0];
  assert.equal((await call(null, estimate + sharedPin)).estimate.serviceability, 'district_required');
  const store = await call(null, '/seller/store/fixture1');
  const card = store.products.find(p => p.slug === 'probe-a');
  assert.equal(card.price, 45);
  assert.equal(card.selectedVariantId, 'green');
  assert.equal(card.variantListings, undefined);
  const selectedDetail = (await call(null, '/marketplace/' + card.slug)).product;
  assert.equal(selectedDetail.variantListings.find(v => v.id === card.selectedVariantId).price, card.price);
  const recent = await call(null, '/marketplace/personalization/recent', { ids: [probe.id] });
  assert.equal(recent.recentProducts[0].selectedVariantId, 'green');
  await call(buyer, '/marketplace/personalization/view', { productId: probe.id });
  const [ownHistory, otherHistory, guestEmpty] = await Promise.all([
    call(buyer, '/marketplace/personalization'),
    call(stranger, '/marketplace/personalization'),
    call(null, '/marketplace/personalization/recent', { ids: [] }),
  ]);
  assert.equal(ownHistory.personalization.recentProducts[0].selectedVariantId, 'green');
  const picks = ownHistory.personalization.recommendedProducts;
  assert.ok(picks.some(p => p.slug === 'probe-b' && String(p.sellerId?._id) === String(b)));
  assert.ok(!picks.some(p => ['probe-a', 'probe-out', 'probe-hidden', 'probe-duplicate'].includes(p.slug)));
  assert.deepEqual(otherHistory.personalization.recommendedProducts, []);
  assert.deepEqual(otherHistory.personalization.recentProducts, []);
  assert.deepEqual(guestEmpty.recentProducts, []);
  const wishPath = '/marketplace/wishlist/' + probe.id;
  const beforeSave = await call(null, sectionsUrl);
  await call(stranger, wishPath, {}, 200, 'PUT');
  const forShopper = (await call(stranger, '/marketplace/personalization')).personalization;
  assert.ok(forShopper.recommendedProducts.some(p => p.slug === 'probe-b'));
  assert.ok(forShopper.recommendedProducts.every(p => p.category.includes('Instruments') && p._id !== probe.id));
  assert.equal(forShopper.wishlist, undefined);
  assert.deepEqual(await call(null, sectionsUrl), beforeSave);
  const older = await Product.findOne({ slug: 'probe-b' }).select('_id').lean();
  const savedList = [older._id, ...Array.from({ length: 19 }, id), probe._id];
  await db.collection('users').updateOne({ _id: stranger }, { $set: { wishlist: savedList } });
  const afterMany = (await call(stranger, '/marketplace/personalization')).personalization;
  assert.ok(!afterMany.recommendedProducts.some(p => p.slug === 'probe-b'));
  await db.collection('users').updateOne({ _id: stranger }, { $set: { wishlist: [probe._id] } });
  await call(stranger, wishPath, null, 200, 'DELETE');
  assert.deepEqual((await call(stranger, '/marketplace/personalization')).personalization.recommendedProducts, []);
  const selection = { productId: probe.id, variantId: 'green', qty: 2 };
  const preview = '/marketplace/catalogue/preview/';
  const readOptions = async () => (await call(null, preview + probe.id)).product;
  await call(null, preview + 'bad', null, 400);
  await call(null, preview + probe.id + '?price=1', null, 400);
  const hidden = await Product.findOne({ slug: 'probe-hidden' });
  await call(null, preview + hidden.id, null, 404);
  const download = await Product.create({ title: 'Preview digital', slug: 'preview-digital',
    sellerId: a, status: 'active', type: 'digital', price: 23.50 });
  const checkDownload = async () => (await call(null, preview + download.id)).product;
  assert.equal((await checkDownload()).options[0].available, false);
  const searchDownload = () => call(null, '/marketplace?search=preview-digital&includeCategories=true');
  assert.equal((await searchDownload()).total, 0);
  assert.ok(!(await call(null, sectionsUrl)).products.some(p => p._id === download.id));
  await call(buyer, '/marketplace/cart/add', { productId: download.id }, 404);
  await Product.updateOne({ _id: download._id }, { $set: { 'digital.filePublicId': 'private-fixture' } });
  const digital = await checkDownload();
  assert.equal((await searchDownload()).total, 1);
  assert.ok(digital.options[0].available && !JSON.stringify(digital).includes('private-fixture'));
  await Product.updateOne({ _id: download._id }, { $set: { status: 'paused' } });
  const views = (await Product.findById(probe.id)).stats.views;
  const originalFind = Product.findOne;
  try {
    Product.findOne = () => { throw new Error('simulated database timeout'); };
    const failure = await call(null, preview + probe.id, null, 503);
    assert.ok(!failure.product && !failure.message.includes('database'));
  } finally { Product.findOne = originalFind; }
  const display = await readOptions();
  assert.equal(display.minimumOrderQuantity, 2);
  assert.equal(display.sellerId, undefined);
  assert.deepEqual(display.options.map(v => [v.variantId, v.price, v.available, v.maximumQuantity]),
    [['short', 1, false, 1], ['blue', 75, true, 3], ['green', 45, true, 2]]);
  assert.equal(display.options[2].compareAtPrice, 60);
  assert.deepEqual(display.options[2].images, ['/green']);
  assert.equal((await Product.findById(probe.id)).stats.views, views);
  const staleLine = { ...selection, expectedUnitPricePaise: 4400 };
  const exact = { ...selection, expectedUnitPricePaise: 4500 };
  const quoted = await call(buyer, '/coupons/quote', { cartItems: [exact], shippingAddress: address });
  assert.equal(quoted.breakdown.subtotal, 90);
  await Product.updateOne({ _id: probe._id }, { $set: { 'variantListings.3.price': 45.01 } });
  const changed = await call(buyer, '/payments/create-order', { items: [exact], shippingAddress: address,
    couponQuote: quoted.couponQuote }, 409, 'POST', { 'idempotency-key': randomUUID() });
  assert.equal(changed.code, 'QUOTE_CHANGED');
  await Product.updateOne({ _id: probe._id }, { $set: { 'variantListings.3.price': 45 } });
  for (const [path, payload] of [
    ['/marketplace/cart/add', staleLine],
    ['/marketplace/cart/selection', { items: [staleLine] }],
    ['/coupons/quote', { cartItems: [staleLine], shippingAddress: address }],
    ['/payments/create-order', { items: [staleLine], shippingAddress: address }],
  ]) {
    const response = await call(buyer, path, payload, 409, 'POST', { 'idempotency-key': randomUUID() });
    assert.equal(response.code, 'QUOTE_CHANGED');
  }
  await call(buyer, '/marketplace/cart/add', { ...exact, expectedUnitPricePaise: '4500' }, 400);
  assert.ok(!(await call(buyer, '/marketplace/cart')).cart.items.some(l => l.variantId === 'green'));
  assert.equal((await readOptions()).options[2].maximumQuantity, 2);
  for (let i = 0; i < 2; i++) {
    const { cart } = await call(buyer, '/marketplace/cart/selection', { items: [exact] });
    const line = cart.items.find(l => l.variantId === 'green');
    assert.equal(line.qty, 2);
    assert.equal(line.productId.price, 45);
    assert.equal(line.productId.compareAtPrice, 60);
    assert.ok(!line.productId.variantListings);
  }
  await call(buyer, '/marketplace/cart/' + probe.id + '?variantId=green', null, 200, 'DELETE');
  console.log('PASS live option read, stale unit price guards, exact variant MRP and retry-safe selection');
  await call(buyer, '/marketplace/cart/add', { ...selection, qty: 1 }, 400);
  await Product.updateOne({ _id: probe._id }, { $set: { 'variantListings.3.stock': 1 } });
  assert.equal((await readOptions()).options[2].available, false);
  await call(buyer, '/marketplace/cart/selection', { items: [exact] }, 409);
  await call(buyer, '/marketplace/cart/add', selection, 409);
  assert.equal((await call(null, estimate + '110001')).estimate.stockAvailable, false);
  assert.equal((await call(null, search)).products[1].price, 75);
  assert.equal((await call(null, '/marketplace/probe-out')).product.physical.stock, 0);
  await call(null, '/marketplace/probe-hidden', null, 404);

  await Order.collection.insertMany([id(), id()].map((buyerId, i) => ({
    orderNumber: 'PAIR-' + i, buyerId, status: 'completed', createdAt: new Date(),
    items: [{ productId: first._id }, { productId: probe._id }],
  })));
  const together = await call(null, '/marketplace/' + first.id + '/frequently-bought-together');
  assert.equal(together.products[0].selectedVariantId, 'blue');
  assert.equal(together.products[0].price, 75);
  console.log('PASS seller-bound discovery, stock, price, store, delivery, recommendations and stale cart');

  const wish = '/marketplace/wishlist/' + probe.id;
  const save = () => call(buyer, wish, {}, 200, 'PUT');
  await call(null, wish, {}, 401, 'PUT');
  assert.ok((await Promise.all([save(), save()])).every(row => row.added));
  assert.equal((await call(stranger, '/marketplace/wishlist')).total, 0);
  const membership = await call(buyer, '/marketplace/wishlist?summary=ids');
  assert.deepEqual(membership.ids, [probe.id]);
  assert.equal(membership.products, undefined);
  const saved = (await call(buyer, '/marketplace/wishlist')).products;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].selectedVariantId, 'blue');
  assert.equal(saved[0].price, 75);
  await Product.updateOne({ _id: probe._id }, { $set: { 'variantListings.2.stock': 0 } });
  const soldOut = (await call(buyer, '/marketplace/wishlist')).products[0];
  assert.equal(soldOut.soldOut, true);
  assert.equal(soldOut.price, undefined);
  await Product.updateOne({ _id: probe._id }, { $set: { 'variantListings.2.stock': 3 } });
  const alerts = '/marketplace/' + probe.id + '/stock-alert';
  await call(buyer, alerts, { variantId: 'blue' }, 409, 'PUT');
  const subscribe = () => call(buyer, alerts, { variantId: 'green' }, 200, 'PUT');
  await Promise.all([subscribe(), subscribe()]);
  assert.equal((await call(buyer, '/orders/buyer/activity/alerts')).items.length, 1);
  assert.equal((await call(stranger, alerts + '?variantId=green')).subscribed, false);
  const notify = require('../services/backInStockAlerts').processStockAlerts;
  await Product.updateOne({ _id: probe._id }, { $set: { status: 'paused', 'variantListings.3.stock': 2, 'variantListings.3.active': false } });
  await call(null, preview + probe.id, null, 404);
  assert.equal((await notify()).sent, 0);
  assert.equal((await call(buyer, '/marketplace/wishlist')).products.length, 0);
  await call(buyer, wish, null, 200, 'DELETE');
  await call(buyer, wish, null, 200, 'DELETE');
  await Product.updateOne({ _id: probe._id }, { $set: { status: 'active' } });
  assert.ok(!(await readOptions()).options.some(v => v.variantId === 'green'));
  assert.equal((await call(buyer, '/marketplace/wishlist')).total, 0);
  const after = new Date(Date.now() + 61000);
  assert.equal((await notify(null, after)).sent, 0);
  assert.equal((await call(buyer, alerts + '?variantId=green')).subscribed, true);
  await Product.updateOne({ _id: probe._id }, { $set: { 'variantListings.3.active': true } });
  const active = new Date(after.getTime() + 61000);
  const sweeps = await Promise.all([notify(null, active), notify(null, active)]);
  assert.equal(sweeps.reduce((n,r) => n + r.sent, 0), 1);
  assert.equal(await db.collection('notifications').countDocuments({ recipient: buyer,
    type: 'back_in_stock', productSlug: probe.slug, productVariantId: 'green' }), 1);
  assert.equal((await call(buyer, '/orders/buyer/activity/alerts')).items.length, 0);
  console.log('PASS verified purchase ratings, retry-safe wishlist and variant stock inbox');

  const report = '/support/products/' + probe.id + '/report';
  const productIssue = { requestId: randomUUID(), reason: 'misleading', variantId: 'blue',
    description: 'This option has an incorrect picture in the gallery.', sellerId: b, sourcePath: '/wrong' };
  await call(null, report, productIssue, 401);
  await call(stranger, report, { ...productIssue, variantId: 'missing' }, 404);
  const reports = await Promise.all([call(stranger, report, productIssue, [200,201]), call(stranger, report, productIssue, [200,201])]);
  assert.equal(reports[0].referenceNumber, reports[1].referenceNumber);
  await call(stranger, report, { ...productIssue, reason: 'unsafe' }, 409);
  const inbox = (await call(admin, '/support/admin/requests?type=report&status=open')).requests;
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].referenceNumber, reports[0].referenceNumber);
  assert.equal(inbox[0].productId, probe.id);
  assert.equal(inbox[0].sourcePath, '/marketplace/probe-a?variant=blue');
  assert.equal(inbox[0].reportedSellerId, String(a));
  assert.equal((await call(buyer, '/support/requests/me')).requests.some(r => r.productId === probe.id), false);
  const ownReport = (await call(stranger, '/support/requests/me')).requests[0];
  assert.equal(ownReport.productId, probe.id);
  assert.equal(ownReport.adminNotes, undefined);
  assert.equal(ownReport.reportedSellerId, undefined);
  const reportPath = '/support/admin/requests/' + inbox[0]._id;
  await patch(admin, reportPath, { status: 'resolved' }, 403);
  const proof = await require('../utils/twoFactor').createVerifiedActionToken({
    userId: admin, action: 'admin_update_support_request',
  });
  assert.equal(inbox[0].revision, 0);
  await call(admin, reportPath, { revision: inbox[0].revision, status: 'resolved', adminNotes: 'Checked on the sample listing.' }, 200,
    'PATCH', { 'x-sensitive-action-token': proof.token });
  assert.equal((await call(stranger, '/support/requests/me')).requests[0].status, 'resolved');
  const stale = await require('../utils/twoFactor').createVerifiedActionToken({
    userId: admin, action: 'admin_update_support_request',
  });
  await call(admin, reportPath, { status: 'open', revision: 0 }, 409, 'PATCH', { 'x-sensitive-action-token': stale.token });
  const history = (await call(stranger, report)).reports;
  assert.equal(history[0].status, 'resolved');
  assert.equal(history[0].adminNotes, undefined);
  assert.equal(history[0].description, undefined);
  assert.equal((await call(buyer, report)).reports.length, 0);
  console.log('PASS private product reports, replay, listing identity and protected admin resolution');

  const Review = require('../models/Review');
  const findReviews = Review.find;
  try {
    Review.find = () => ({ select() { return this; }, lean() { return this; },
      maxTimeMS() { return Promise.reject(Error('test timeout')); } });
    assert.equal((await detail(buyer, placed)).reviewStatusUnavailable, true);
  } finally { Review.find = findReviews; }
  const seeds = Array.from({ length: 12 }, (_, i) => ({
    productId: probe._id, buyerId: id(), orderId: id(), rating: 5, variantId: 'blue',
    isVerifiedPurchase: i !== 0, createdAt: new Date(1000 + i),
  }));
  await Review.collection.insertMany(seeds);
  const browse = '/marketplace/' + probe.id + '/reviews?variantId=blue';
  const startReviews = await call(null, browse);
  const nextReviews = await call(null, browse + '&page=2');
  assert.equal(startReviews.moreReviews, true);
  assert.equal(nextReviews.moreReviews, false);
  const pages = [...startReviews.reviews, ...nextReviews.reviews];
  assert.equal(new Set(pages.map(row => row._id)).size, 11);
  assert.ok(pages.every(row => row.isVerifiedPurchase && !row.orderId));
  assert.equal((await call(null, '/marketplace/' + probe.slug)).ratingSummary.total, 11);
  const mixedRoles = process.env.MARKETPLACE_RELEASE_LOAD === '1';
  if (mixedRoles || process.env.TRUST_LOAD === '1') {
    await save();
    const tasks = [
      async () => assert.equal((await call(null, browse)).reviews.length, 10),
      async () => assert.equal((await call(buyer, '/marketplace/wishlist')).products[0].price, 45),
      async () => assert.equal((await call(stranger, report)).reports.length, 1),
      async () => assert.equal((await call(buyer, alerts + '?variantId=green')).subscribed, false),
    ];
    if (mixedRoles) {
      const resolved = '/support/admin/requests?type=report&status=resolved';
      await call(a, resolved, null, 403);
      await call(buyer, resolved, null, 403);
      tasks.push(
        async () => assert.equal((await call(a, closed + 1)).orders[0]._id, page1.orders[0]._id),
        async () => assert.equal(await pending(a), 0),
        async () => assert.equal((await call(buyer, report)).reports.length, 0),
        async () => {
          const row = (await call(admin, resolved)).requests.find(r => r._id === inbox[0]._id);
          assert.equal(row?.reportedSellerId, String(a));
          assert.equal(row.status, 'resolved');
        },
      );
    }
    const stats = () => db.admin().serverStatus();
    for (const clients of [1, 8, 32]) {
      const before = await stats(), cpu = process.cpuUsage(), start = performance.now(), times = [], failures = [];
      await Promise.all(Array.from({ length: clients }, async (_, lane) => {
        for (let i = 0; i < 16; i++) {
          const prior = performance.now();
          try { await tasks[(lane + i) % tasks.length](); } catch (error) { failures.push(error); }
          times.push(performance.now() - prior);
        }
      }));
      const elapsed = performance.now() - start, usage = process.cpuUsage(cpu), end = await stats();
      times.sort((a,b) => a-b);
      console.log(mixedRoles ? 'MARKETPLACE' : 'TRUST', JSON.stringify({ clients, requests: times.length, errors: failures.length,
        rps: Math.round(times.length * 1000 / elapsed), p95: Math.ceil(times[Math.ceil(times.length * .95)-1]),
        p99: Math.ceil(times[Math.ceil(times.length * .99)-1]), cpuMs: Math.round((usage.user + usage.system) / 1000),
        rssMiB: Math.round(process.memoryUsage().rss / 1048576), connections: end.connections.current,
        examined: end.metrics.queryExecutor.scannedObjects - before.metrics.queryExecutor.scannedObjects }));
      if (failures.length) throw failures[0];
    }
    await call(buyer, wish, null, 200, 'DELETE');
  }

  if (process.env.SELLER_QUEUE_LOAD === '1') {
    const casesModel = require('../models/OrderReturn');
    await casesModel.init();
    const fixture = Array.from({ length: 1000 }, (_, i) => ({
      _id: id(), orderNumber: 'FIXTURE-' + i, buyerId: buyer, currency: 'INR',
      status: i === 0 ? 'paid' : 'completed', total: 100, createdAt: new Date(Date.now() - (1000 - i) * 1000),
      payment: { paidAt: new Date(), razorpayPaymentId: 'pay_fixture_' + i },
      items: [{ _id: id(), sellerId: a, productId: first._id, title: 'Paper', type: 'physical', qty: 1, subtotal: 100 }],
    }));
    await Order.collection.insertMany(fixture);
    await casesModel.collection.insertMany(fixture.slice(1).map(row => ({
      _id: row._id + ':' + row.items[0]._id, sellerId: a, orderId: row._id, orderNumber: row.orderNumber,
      quantity: 1, title: 'Paper', resolution: 'refund', status: 'requested', reason: 'damaged', events: [],
    })));
    assert.equal((await queueFor(a, 'to_dispatch'))[0].orderNumber, 'FIXTURE-0');
    assert.equal(await pending(a), 1);
    assert.equal(await pending(b), 0);
    assert.equal((await call(a, '/orders/seller/orders?queue=all&page=51&limit=20')).orders.some(row => row.orderNumber === 'FIXTURE-0'), true);
    const page = await call(a, cases);
    const tail = await call(a, cases + '?after=' + encodeURIComponent(page.next));
    assert.equal(new Set([...page.returns, ...tail.returns].map(row => row.id)).size, 60);
    assert.equal((await call(b, cases)).returns.length, 1);
    const explain = await Order.collection.find({ 'items.sellerId': a }).sort({ createdAt: -1, _id: -1 }).limit(20).explain('executionStats');
    console.log('QUEUE documents examined', explain.executionStats.totalDocsExamined, 'for', explain.executionStats.nReturned);
    const client = mongoose.connection.getClient();
    let busy = 0, peak = 0;
    client.on('connectionCheckedOut', () => { peak = Math.max(++busy, peak); });
    client.on('connectionCheckedIn', () => { busy--; });
    for (const concurrency of [1, 8, 32]) {
      const durations = [];
      peak = 0;
      const cpu = process.cpuUsage();
      const start = performance.now();
      const tasks = [
        async () => assert.equal((await queueFor(a, 'to_dispatch')).length, 1),
        async () => assert.equal((await queueFor(a, 'all')).length, 20),
        async () => assert.equal((await call(a, cases)).returns.length, 30),
        async () => assert.equal((await call(a, help)).thread.role, 'seller'),
      ];
      const errors = [];
      await Promise.all(Array.from({ length: concurrency }, async (_, i) => {
        for (let k = 0; k < 12; k++) {
          const at = performance.now();
          try { await tasks[(i + k) % tasks.length](); } catch (error) { errors.push(error); }
          durations.push(performance.now() - at);
        }
      }));
      durations.sort((a, b) => a - b);
      const elapsed = performance.now() - start, used = process.cpuUsage(cpu);
      console.log('QUEUE', JSON.stringify({ concurrency, requests: durations.length, errors: errors.length, peak,
        rps: Math.round(1000 * durations.length / elapsed), cpuPercentOfCore: Math.round((used.user + used.system) / (10 * elapsed)),
        rssMiB: Math.round(process.memoryUsage().rss / 2 ** 20), p95: Math.ceil(durations[Math.ceil(durations.length * .95) - 1]),
        p99: Math.ceil(durations[Math.ceil(durations.length * .99) - 1]) }));
      if (errors.length) throw errors[0];
    }
  }

  if (process.env.BUYER_JOURNEY_LOAD === '1') {
    const client = mongoose.connection.getClient();
    let busy = 0, peak = 0;
    const checkout = () => { peak = Math.max(peak, ++busy); };
    const checkin = () => { busy--; };
    client.on('connectionCheckedOut', checkout);
    client.on('connectionCheckedIn', checkin);
    try {
      for (const concurrency of [1, 8, 32]) {
        const latencies = [];
        peak = 0;
        const cpu = process.cpuUsage();
        const start = performance.now();
        const tasks = [
          async () => assert.equal((await call(null, preview + first.id)).product.options[0].price, 100),
          async () => assert.equal((await call(null, '/marketplace?search=journey')).products.length, 3),
          async () => assert.equal((await call(null, '/marketplace/' + first.slug)).product.price, 100),
          async () => assert.equal((await call(buyer, '/marketplace/cart')).cart.items.length, 2),
          async () => assert.equal((await detail(buyer, placed)).shipping.parcels.length, 2),
        ];
        const errors = [];
        await Promise.all(Array.from({ length: concurrency }, async (_, lane) => {
          for (let n = 0; n < 16; n++) {
            const prior = performance.now();
            try { await tasks[(lane + n) % tasks.length](); }
            catch (error) { errors.push(error); }
            latencies.push(performance.now() - prior);
          }
        }));
        const seconds = (performance.now() - start) / 1000;
        const usage = process.cpuUsage(cpu);
        latencies.sort((a, b) => a - b);
        console.log('READS', JSON.stringify({ concurrency, total: latencies.length, errors: errors.length,
          rps: Math.round(latencies.length / seconds), peak, rssMiB: Math.round(process.memoryUsage().rss / 2 ** 20),
          cpuPercentOfCore: Math.round((usage.user + usage.system) / (seconds * 10000)),
          p95ms: Math.round(latencies[Math.ceil(latencies.length * 0.95) - 1]),
          p99ms: Math.round(latencies[Math.ceil(latencies.length * 0.99) - 1]) }));
        if (errors.length) throw errors[0];
      }
    } finally {
      client.off('connectionCheckedOut', checkout);
      client.off('connectionCheckedIn', checkin);
    }
  }
}

async function run() {
  await withReplica(async uri => {
    assert.ok(uri.startsWith('mongodb://127.0.0.1:'));
    await mongoose.connect(uri, { dbName: 'buyer_journey_test' });
    const app = express();
    app.use('/payments/webhook/razorpay', express.raw({ type: 'application/json' }));
    app.use(express.json());
    for (const [route, module] of Object.entries({ marketplace: 'product', orders: 'order',
      coupons: 'coupon', payments: 'payment', returns: 'orderReturn', support: 'support', seller: 'seller' })) {
      app.use('/' + route, require('../routes/' + module + 'Routes'));
    }
    const server = app.listen(0, '127.0.0.1');
    try {
      await once(server, 'listening');
      await exercise('http://127.0.0.1:' + server.address().port);
    } finally {
      server.close();
      await mongoose.disconnect();
    }
  }, { compactCache: true });
}
run().catch(error => { console.error(error); process.exitCode = 1; });
