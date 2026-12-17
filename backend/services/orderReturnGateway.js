const Razorpay = require('razorpay');
const axios = require('axios');
const { getRazorpayProviderTimeoutMs, withProviderTimeout } = require('../utils/providerTimeouts');

const paymentPattern = /^pay_[A-Za-z0-9]{1,80}$/;
const refundPattern = /^rfnd_[A-Za-z0-9]{1,80}$/;
const unavailable = () => Object.assign(new Error('Razorpay has not confirmed this return refund. Check the same refund again.'), { status: 503 });

function configuredRefundKey() {
  const mode = process.env.ORDER_RETURN_REFUNDS_MODE;
  const key = process.env.RAZORPAY_KEY_ID?.trim();
  if (!['test', 'live'].includes(mode) || !key || !new RegExp(`^rzp_${mode}_[A-Za-z0-9]+$`).test(key) ||
      !process.env.RAZORPAY_KEY_SECRET?.trim()) return null;
  return key;
}

function clientFor(refund) {
  const key = configuredRefundKey();
  if (!key || refund.providerKeyId !== key || !paymentPattern.test(refund.paymentId)) throw unavailable();
  return new Razorpay({
    key_id: key,
    key_secret: process.env.RAZORPAY_KEY_SECRET.trim(),
  });
}

const call = request => withProviderTimeout(request, 'Razorpay return refund', getRazorpayProviderTimeoutMs());
const matchesRefund = (entity, refund) => refundPattern.test(entity?.id) && entity.receipt === refund.receipt &&
  entity.payment_id === refund.paymentId && entity.amount === refund.amountMinor && entity.currency === refund.currency;

async function fetchRefund(refund, id) {
  if (!refundPattern.test(id)) throw unavailable();
  try {
    const entity = await call(clientFor(refund).payments.fetchRefund(refund.paymentId, id));
    if (!matchesRefund(entity, refund)) throw unavailable();
    return entity;
  } catch {
    throw unavailable();
  }
}

async function issueOrCheckRefund(refund) {
  if (refund.providerId) return fetchRefund(refund, refund.providerId);
  const client = clientFor(refund);
  try {
    const payment = await call(client.payments.fetch(refund.paymentId));
    if (payment.id !== refund.paymentId || payment.order_id !== refund.providerOrderId ||
        payment.currency !== refund.currency || payment.amount !== refund.paidMinor || payment.captured !== true) {
      throw unavailable();
    }

    // The receipt and request body are stable if a response is lost after the provider charged the refund.
    try {
      // The SDK's header allowlist drops the refund idempotency header.
      const { data: created } = await axios.post(`https://api.razorpay.com/v1/payments/${refund.paymentId}/refund`, {
        amount: refund.amountMinor, receipt: refund.receipt, speed: 'normal',
      }, {
        auth: { username: refund.providerKeyId, password: process.env.RAZORPAY_KEY_SECRET.trim() },
        headers: { 'X-Refund-Idempotency': refund.receipt },
        timeout: getRazorpayProviderTimeoutMs(), maxRedirects: 0,
      });
      if (matchesRefund(created, refund)) return fetchRefund(refund, created.id);
    } catch {
      // Recover a previous attempt by receipt. A timeout leaves the case and seller hold intact.
    }
    const response = await call(client.payments.fetchMultipleRefund(refund.paymentId, { count: 100 }));
    const found = (response.items || []).find(entity => matchesRefund(entity, refund));
    if (found) return fetchRefund(refund, found.id);
  } catch {
    throw unavailable();
  }
  throw unavailable();
}

module.exports = { configuredRefundKey, fetchRefund, issueOrCheckRefund };
