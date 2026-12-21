// Opt in explicitly. Only provider GETs, using disposable local records derived
// from separate Test Mode endpoints. No application DB configuration is loaded.
const mongoose = require('mongoose');
const axios = require('axios');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

let stage = 'configuration';
async function replayCapture({ payment, orderId, Order, get }) {
  // Local signature and synthetic pending order. Only the read-back comes
  // from Razorpay. This is deliberately separate from provider delivery.
  const assert = require('node:assert/strict');
  const { listen, deliver } = require('./localPaymentWebhook');
  const secret = randomUUID();
  Object.assign(process.env, { ENCRYPTION_KEY: randomUUID(), RAZORPAY_WEBHOOK_SECRET: secret,
    RATE_LIMIT_REDIS_URL: '', REDIS_URL: '' });
  const key = 'razorpay:v2:payment-captured:' + payment.id;
  const Marker = require('../models/IdempotencyKey');
  await Marker.init();
  await Order.collection.updateOne({ _id: orderId }, {
    $set: { status: 'pending_payment', 'payment.razorpayPaymentId': '', 'payment.paidAt': null },
  });
  let calls = 0, dispatches = 0;
  require('razorpay');
  require.cache[require.resolve('razorpay')].exports = class ReadOnlyTestClient {
    payments = { fetch: async id => {
      assert.equal(id, payment.id);
      calls++;
      return get('payments/' + id);
    } };
  };
  require('../jobs/queueService').enqueueMarketplaceJob = async () => { dispatches++; };
  const server = await listen();
  try {
    const port = server.address().port;
    const { id, order_id, amount, status, captured, currency } = payment;
    const event = { event: 'payment.captured', payload: { payment: { entity: { id, order_id, amount, status, captured, currency } } } };
    assert.equal(await deliver(port, secret, event, true), 400);
    assert.equal(await deliver(port, secret, event), 200);
    assert.equal(await deliver(port, secret, event), 200);
    assert.equal(await Marker.countDocuments({ key, status: 'completed' }), 1);
    assert.equal(await Order.countDocuments({ _id: orderId, status: 'paid', 'payment.razorpayPaymentId': id }), 1);
    assert.deepEqual([calls, dispatches], [1, 1]);
    console.log('PASS locally signed capture over HTTP with real Test Mode read-back, tamper and replay checks');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

async function run() {
  const uri = process.env.OFFER_PROVIDER_TEST_URI;
  if (process.env.NODE_ENV === 'production' || !/^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=[\w-]+$/.test(uri || '')) {
    throw Error('Requires isolated local replica set');
  }
  const { RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAYX_ACCOUNT_NUMBER } =
    require('dotenv').parse(readFileSync(resolve(__dirname, '../.env')));
  if (!/^rzp_test_[a-zA-Z0-9]+$/.test(RAZORPAY_KEY_ID || '') || !RAZORPAY_KEY_SECRET?.trim()) throw Error('Test keys required');
  Object.assign(process.env, { NODE_ENV: 'test', OFFER_CAMPAIGNS_ENABLED: 'false',
    OFFER_PROVIDER_CHECKS: 'test', RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET });
  const { enabled, checkProvider } = require('../services/offerProviderCheck');
  const Order = require('../models/Order');
  const Return = require('../models/OrderReturn');
  const Payout = require('../models/Payout');
  const { Report, Review } = require('../models/OfferReconciliation');
  if (!enabled()) throw Error('Test mode unavailable');
  stage = 'local replica';
  await mongoose.connect(uri, { dbName: 'provider_check_' + randomUUID().replaceAll('-', ''), serverSelectionTimeoutMS: 5000 });
  await Promise.all([Order, Return, Payout, Report, Review].map(m => m.init()));
  const actor = new mongoose.Types.ObjectId();
  const check = (target, reference) => checkProvider({ actor, target, reference, requestId: randomUUID() });
  const get = async (path, params) => (await axios.get('https://api.razorpay.com/v1/' + path, {
    auth: { username: RAZORPAY_KEY_ID, password: RAZORPAY_KEY_SECRET },
    params, maxRedirects: 0, maxContentLength: 524288, timeout: 12000, signal: AbortSignal.timeout(12000),
  })).data;
  stage = 'payments';
  const payments = (await get('payments', { count: 20 })).items.filter(p => p.captured === true &&
    p.currency === 'INR' && /^order_[a-zA-Z0-9]+$/.test(p.order_id) && /^pay_[a-zA-Z0-9]+$/.test(p.id));
  let passed = 0;
  for (const refund of [false, true]) {
    const payment = payments.find(p => refund ? p.amount_refunded > 0 : p.status === 'captured' && p.amount_refunded === 0);
    if (!payment) {
      console.warn('No suitable Test Mode sample', { refund });
      continue;
    }
    stage = 'order';
    const order = await get('orders/' + payment.order_id);
    if (order.id !== payment.order_id || order.status !== 'paid' || order.amount !== order.amount_paid ||
        order.currency !== 'INR' || !Number.isSafeInteger(order.amount) || order.amount <= 0) throw Error('Invalid sample');
    const orderId = new mongoose.Types.ObjectId();
    const reference = refund ? 'LEK-2026-0002' : 'LEK-2026-0001';
    await Order.collection.insertOne({ _id: orderId, orderNumber: reference, currency: order.currency,
      total: order.amount / 100, status: 'delivered', payment: { paidAt: new Date(), razorpayOrderId: order.id,
        razorpayPaymentId: payment.id } });
    if (refund) {
      stage = 'refunds';
      const refunds = (await get('payments/' + payment.id + '/refunds', { count: 6 })).items;
      if (!refunds.length || refunds.length > 5 || refunds.some(r => r.status !== 'processed' || r.payment_id !== payment.id ||
          !Number.isSafeInteger(r.amount) || r.amount <= 0)) throw Error('Refund sample needs review');
      await Return.collection.insertMany(refunds.map(r => ({ _id: randomUUID(), orderId, status: 'refunded',
        refund: { providerId: r.id, amountMinor: r.amount, paymentId: r.payment_id, currency: r.currency } })));
    }
    stage = 'comparison';
    const result = await check('payment', reference);
    console.log('Test Mode comparison', { refund, outcome: result.outcome, issues: result.issues });
    if (result.outcome !== 'matched') throw Error('Mismatch');
    if (!refund) {
      const set = amount => Order.collection.updateOne({ _id: orderId }, { $set: { total: amount / 100 } });
      await set(order.amount + 1);
      if (!(await check('payment', reference)).issues.includes('payment_amount')) throw Error('Expected discrepancy');
      await set(order.amount);
      if ((await check('payment', reference)).outcome !== 'matched' || await Report.exists({ open: true })) {
        throw Error('Recovery check failed');
      }
      console.log('PASS one-paise local change detected and fresh provider check resolved the case');
      stage = 'locally signed capture';
      await replayCapture({ payment, orderId, Order, get });
    }
    passed++;
  }
  if (RAZORPAYX_ACCOUNT_NUMBER?.trim()) {
    try {
      const payouts = await get('payouts', { account_number: RAZORPAYX_ACCOUNT_NUMBER, count: 20 });
      const row = payouts.items.find(p => /^[a-f0-9]{24}$/.test(p.reference_id) && /^pout_[a-zA-Z0-9]+$/.test(p.id));
      if (row) {
        await Payout.collection.insertOne({ _id: new mongoose.Types.ObjectId(row.reference_id), status: row.status,
          amount: row.amount / 100, currency: row.currency, razorpayPayoutId: row.id });
        const result = await check('transfer', row.reference_id);
        console.log('Test Mode payout comparison', result.outcome, result.issues);
        if (result.outcome !== 'matched') process.exitCode = 1;
      } else {
        console.warn('No linked payout sample in Test Mode');
        process.exitCode = 1;
      }
    } catch (err) {
      const error = err.response?.data?.error;
      const reason = /access to .*not available/i.test(error?.description || '') ? 'payout access unavailable' :
        /not (?:yet )?(?:activated|enabled)|activate your|enable razorpayx/i.test(error?.description || '') ? 'activation required' :
        /account.number|account_number/i.test(error?.description || '') ? 'account configuration' :
        /ip address|whitelist|allowlist/i.test(error?.description || '') ? 'network restriction' :
          /enable|access|permission|activat/i.test(error?.description || '') ? 'access restriction' : 'unclassified';
      const category = value => /^[a-z_]{1,45}$/i.test(value || '') ? value : undefined;
      console.warn('Payout lookup unavailable', err.response?.status || err.code || 'unknown', reason,
        { code: category(error?.code), field: category(error?.field), reason: category(error?.reason), step: category(error?.step) });
      process.exitCode = 1;
    }
  } else {
    console.warn('Test Mode payout account unavailable');
    process.exitCode = 1;
  }
  if (passed !== 2) process.exitCode = 1;
}

run().catch(error => {
  // Never serialize axios errors, credentials, provider responses or local IDs.
  console.error('Test comparison incomplete', stage, error.name, error.response?.status || error.code || 'invalid sample or configuration');
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
