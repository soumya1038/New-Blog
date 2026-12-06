const assert = require('node:assert/strict');
const { test } = require('node:test');
const axios = require('axios');

const caseRefund = {
  receipt: 'lekhon_ret_1234567890abcdef12345678',
  providerKeyId: 'rzp_test_returnFixture',
  paymentId: 'pay_returnFixture',
  providerOrderId: 'order_returnFixture',
  paidMinor: 22000,
  amountMinor: 10000,
  currency: 'INR',
};
const refundEntity = {
  id: 'rfnd_returnFixture', receipt: caseRefund.receipt, payment_id: caseRefund.paymentId,
  amount: caseRefund.amountMinor, currency: 'INR', status: 'processed',
};
let payment = {};
let knownRefunds = [];
let providerRefund = refundEntity;
const sdkPath = require.resolve('razorpay');
const original = require('razorpay');
require.cache[sdkPath].exports = class FixtureRazorpay {
  payments = {
    fetch: async () => payment,
    fetchMultipleRefund: async () => ({ items: knownRefunds }),
    fetchRefund: async () => providerRefund,
  };
};
const gateway = require('./orderReturnGateway');
require.cache[sdkPath].exports = original;

test('sends a stable idempotency header and recovers an ambiguous refund by receipt', async t => {
  process.env.ORDER_RETURN_REFUNDS_MODE = 'test';
  process.env.RAZORPAY_KEY_ID = caseRefund.providerKeyId;
  process.env.RAZORPAY_KEY_SECRET = 'test-fixture-secret';
  payment = { id: caseRefund.paymentId, order_id: caseRefund.providerOrderId,
    currency: 'INR', amount: caseRefund.paidMinor, captured: true };
  const post = t.mock.method(axios, 'post', async (url, body, options) => {
    assert.equal(url, 'https://api.razorpay.com/v1/payments/pay_returnFixture/refund');
    assert.deepEqual(body, { amount: 10000, receipt: caseRefund.receipt, speed: 'normal' });
    assert.equal(options.headers['X-Refund-Idempotency'], caseRefund.receipt);
    assert.equal(options.maxRedirects, 0);
    knownRefunds = [refundEntity];
    throw new Error('Response lost after gateway created the refund');
  });
  assert.equal((await gateway.issueOrCheckRefund(caseRefund)).status, 'processed');
  assert.equal((await gateway.issueOrCheckRefund(caseRefund)).id, refundEntity.id);
  assert.equal(post.mock.callCount(), 2);
});

test('rejects wrong provider amounts and refuses to start a refund for a mismatched payment', async t => {
  process.env.ORDER_RETURN_REFUNDS_MODE = 'test';
  process.env.RAZORPAY_KEY_ID = caseRefund.providerKeyId;
  process.env.RAZORPAY_KEY_SECRET = 'test-fixture-secret';
  payment = { id: caseRefund.paymentId, order_id: 'order_someOtherOrder', currency: 'INR',
    amount: caseRefund.paidMinor, captured: true };
  const post = t.mock.method(axios, 'post', async () => ({ data: refundEntity }));
  await assert.rejects(gateway.issueOrCheckRefund(caseRefund), { status: 503 });
  assert.equal(post.mock.callCount(), 0);
  providerRefund = { ...refundEntity, amount: 9000 };
  await assert.rejects(gateway.fetchRefund(caseRefund, refundEntity.id), { status: 503 });
  process.env.ORDER_RETURN_REFUNDS_MODE = 'live';
  assert.equal(gateway.configuredRefundKey(), null);
});
