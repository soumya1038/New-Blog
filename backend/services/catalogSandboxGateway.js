const { createHmac, timingSafeEqual } = require('node:crypto');
const Razorpay = require('razorpay');
const { getRazorpayProviderTimeoutMs, withProviderTimeout } = require('../utils/providerTimeouts');

const orderPattern = /^order_[A-Za-z0-9]{1,80}$/;
const paymentPattern = /^pay_[A-Za-z0-9]{1,80}$/;
const refundPattern = /^rfnd_[A-Za-z0-9]{1,80}$/;
const fail = (statusCode, message) => { throw Object.assign(new Error(message), { statusCode }); };

const sandboxKeyId = () => {
  const id = process.env.RAZORPAY_KEY_ID?.trim();
  return /^rzp_test_[A-Za-z0-9]+$/.test(id || '') && process.env.RAZORPAY_KEY_SECRET?.trim() ? id : undefined;
};

const sandboxClient = (keyId) => {
  if (!keyId || keyId !== sandboxKeyId()) fail(503, 'The Razorpay Test Mode key for this checkout is unavailable.');
  return new Razorpay({ key_id: keyId, key_secret: process.env.RAZORPAY_KEY_SECRET.trim() });
};

const providerCall = async (request) => {
  try { return await withProviderTimeout(request, 'Razorpay sandbox', getRazorpayProviderTimeoutMs()); }
  catch { fail(503, 'Razorpay could not confirm the test payment request. Retry to check its status.'); }
};

const createOrRecoverOrder = async ({ keyId, amount, receipt }, create) => {
  const client = sandboxClient(keyId);
  let order;
  if (create) {
    order = await providerCall(client.orders.create({ amount, currency: 'INR', receipt, partial_payment: false }));
  } else {
    const response = await providerCall(client.orders.all({ receipt, count: 2 }));
    const matches = response.items?.filter(row => row.receipt === receipt);
    if (matches?.length !== 1) fail(503, 'The Razorpay test order is still being confirmed. Retry shortly.');
    [order] = matches;
  }
  if (!orderPattern.test(order?.id) || order.amount !== amount || order.currency !== 'INR' || order.receipt !== receipt) {
    fail(503, 'The Razorpay test order did not match the saved reservation.');
  }
  return order.id;
};

const signaturePattern = /^[a-f0-9]{64}$/i;
const matchesSignature = (message, signature, secret) => {
  if (typeof signature !== 'string' || !signaturePattern.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(message).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
};

const readSandboxWebhookEvent = (body, signature) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (!sandboxKeyId() || !secret) fail(404, 'Not found.');
  if (!Buffer.isBuffer(body) || !matchesSignature(body, signature, secret)) {
    fail(400, 'Invalid Razorpay test webhook signature.');
  }
  let event;
  try { event = JSON.parse(body.toString('utf8')); }
  catch { fail(400, 'Invalid Razorpay test webhook payload.'); }
  if (!['payment.captured', 'refund.processed'].includes(event?.event)) return null;

  const payment = event.payload?.payment?.entity;
  if (event.event === 'refund.processed') {
    if (payment?.captured === false) return null;
    const refund = event.payload?.refund?.entity;
    if (!payment || payment.captured !== true || typeof payment.order_id !== 'string' || !orderPattern.test(payment.order_id) ||
        typeof payment.id !== 'string' || !paymentPattern.test(payment.id) || payment.currency !== 'INR' ||
        !Number.isSafeInteger(payment.amount) || payment.amount <= 0 || !refund ||
        typeof refund.id !== 'string' || !refundPattern.test(refund.id) || refund.payment_id !== payment.id ||
        refund.status !== 'processed' || (refund.currency && refund.currency !== 'INR') ||
        !Number.isSafeInteger(refund.amount) || refund.amount <= 0 || refund.amount > payment.amount) {
      fail(400, 'Invalid Razorpay test refund payload.');
    }
    return { kind: 'refund', orderId: payment.order_id, paymentId: payment.id, amount: payment.amount,
      fullRefundReported: payment.amount_refunded === payment.amount || refund.amount === payment.amount };
  }
  if (!payment || typeof payment.order_id !== 'string' || !orderPattern.test(payment.order_id) ||
      typeof payment.id !== 'string' || !paymentPattern.test(payment.id) ||
      payment.status !== 'captured' || payment.currency !== 'INR' || !Number.isSafeInteger(payment.amount) || payment.amount <= 0) {
    fail(400, 'Invalid Razorpay test capture payload.');
  }
  return { kind: 'capture', orderId: payment.order_id, paymentId: payment.id, amount: payment.amount };
};

const capturedPayment = async ({ keyId, orderId, amount }, { callback, paymentId } = {}) => {
  const client = sandboxClient(keyId);
  if (!orderPattern.test(orderId)) fail(409, 'Start Razorpay Test Mode before checking payment.');
  if (callback) {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = callback;
    if (razorpay_order_id !== orderId || typeof razorpay_payment_id !== 'string' || !paymentPattern.test(razorpay_payment_id)) {
      fail(400, 'Invalid Razorpay test payment confirmation.');
    }
    if (!matchesSignature(`${orderId}|${razorpay_payment_id}`, razorpay_signature, process.env.RAZORPAY_KEY_SECRET.trim())) {
      fail(400, 'Invalid Razorpay test payment signature.');
    }
    paymentId = razorpay_payment_id;
  }

  let candidates;
  if (paymentId) {
    const payment = await providerCall(client.payments.fetch(paymentId));
    if (payment?.id !== paymentId) fail(503, 'The Razorpay test payment reference changed.');
    candidates = [payment];
  } else {
    const response = await providerCall(client.orders.fetchPayments(orderId));
    candidates = response.items || [];
  }
  const captured = candidates.filter(payment => payment.status === 'captured' && payment.order_id === orderId &&
    payment.amount === amount && payment.currency === 'INR' && !payment.amount_refunded && paymentPattern.test(payment.id));
  if (captured.length !== 1) fail(409, 'Razorpay has yet to confirm one captured test payment for this checkout.');
  return captured[0].id;
};

const hasFullProcessedRefund = async ({ keyId, orderId, amount }, paymentId) => {
  if (!paymentPattern.test(paymentId)) fail(409, 'This checkout has no captured test payment.');
  const client = sandboxClient(keyId);
  const payment = await providerCall(client.payments.fetch(paymentId));
  if (payment?.id !== paymentId || payment.order_id !== orderId ||
      payment.amount !== amount || payment.currency !== 'INR') {
    fail(409, 'The Razorpay test payment did not match this checkout.');
  }
  if (payment.amount_refunded !== amount) return false;
  const response = await providerCall(client.payments.fetchMultipleRefund(paymentId, { count: 100 }));
  const processed = new Map((response.items || []).filter(refund => refundPattern.test(refund.id) &&
    refund.status === 'processed' && refund.payment_id === paymentId && (!refund.currency || refund.currency === 'INR') &&
    Number.isSafeInteger(refund.amount) && refund.amount > 0).map(refund => [refund.id, BigInt(refund.amount)]));
  return [...processed.values()].reduce((sum, value) => sum + value, 0n) === BigInt(amount);
};

module.exports = { sandboxKeyId, createOrRecoverOrder, readSandboxWebhookEvent, capturedPayment, hasFullProcessedRefund };
