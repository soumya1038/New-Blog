const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classify, track } = require('./checkoutEvidence');
const payment = { id: 'pay_example', order_id: 'order_example', amount: 12345, currency: 'INR' };
const order = { total: 123.45, currency: 'INR', payment: { paidAt: new Date(),
  razorpayPaymentId: payment.id, razorpayOrderId: payment.order_id } };

test('a paid marker and both references must match the exact amount and currency once', () => {
  assert.equal(classify(payment, [order]), 'linked');
  assert.equal(classify(payment, []), 'missing');
  for (const mismatch of [
    { total: 123.46 }, { currency: 'USD' },
    ...[{ paidAt: null }, { razorpayPaymentId: '' }, { razorpayOrderId: 'other' }]
      .map(fields => ({ payment: { ...order.payment, ...fields } })),
  ]) assert.equal(classify(payment, [{ ...order, ...mismatch }]), 'conflict');
  assert.equal(classify(payment, [order, order]), 'conflict');
  assert.equal(classify(payment, [order, { payment: { razorpayOrderId: payment.order_id } }]), 'conflict');
});

test('a missing page or a display reference collision cannot clear a tracked case', () => {
  const result = track(['a','b','c','d'], [
    { reference: 'a', local: 'linked' }, { reference: 'b', local: 'missing' },
    { reference: 'c', local: 'linked' }, { reference: 'c', local: 'linked' },
  ]);
  assert.deepEqual(result.map(r => r.state), ['linked', 'missing', 'ambiguous', 'outside-sample']);
});
