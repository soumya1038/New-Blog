const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { readArchive, compareArchive } = require('./checkoutArchive');
const { classify } = require('./checkoutEvidence');

const key = 'a'.repeat(24);
const paidAt = '2026-12-05T12:00:00.000Z';
const payment = { id: 'pay_example', order_id: 'order_example', status: 'captured', captured: true,
  currency: 'INR', amount: 2300, amount_refunded: 800 };
const refund = { id: 'rfnd_example', payment_id: payment.id, currency: 'INR', amount: 800, status: 'processed',
  receipt: 'lekhon_ret_' + 'b'.repeat(24) };
const order = { _id: key, total: 23, currency: 'INR', status: 'completed',
  payment: { paidAt, razorpayOrderId: payment.order_id, razorpayPaymentId: payment.id } };
const returned = { orderId: key, status: 'refunded', refund: { receipt: refund.receipt, providerId: refund.id,
  providerOrderId: payment.order_id, paymentId: payment.id, amountMinor: 800, currency: 'INR' } };
const data = { catalogcheckouts: [], orders: [order], orderreturns: [returned] };

test('a narrow projection can support an investigation without linking a missing payment', async () => {
  const input = s => readArchive(Readable.from([s]));
  const archive = await input(JSON.stringify(data));
  const compare = source => compareArchive(source, payment, 'lekhon_' + key.slice(-18), [refund]);
  assert.equal(compare(archive), 'consistent');
  assert.equal(classify(payment, []), 'missing');
  assert.equal(compare({ ...archive, orders: [] }), 'absent');
  assert.equal(compare({ ...archive, orders: [order, order] }), 'conflict');
  assert.equal(compare({ ...archive, orders: [order, { ...order, payment: {} }] }), 'conflict');
  for (const change of [{ total: 23.01 }, { status: 'pending_payment' }, { currency: 'USD' },
    { payment: { ...order.payment, paidAt: null } }, { payment: { ...order.payment, razorpayOrderId: 'order_other' } }]) {
    assert.equal(compare({ ...archive, orders: [{ ...order, ...change }] }), 'conflict');
  }
  for (const rows of [[], [returned, returned], [{ ...returned, status: 'refund_pending' }],
    [{ ...returned, refund: { ...returned.refund, amountMinor: 801 } }]]) {
    assert.equal(compare({ ...archive, orderreturns: rows }), 'refund-unproven');
  }
  for (const invalid of ['x'.repeat(65537), '{}', JSON.stringify({ ...data, orders: Array(21).fill(order) }),
    JSON.stringify({ ...data, credentials: 'rejected' })]) await assert.rejects(input(invalid));
});

test('two same-value pilot captures need exact distinct references and reversal evidence', () => {
  const pilot = { _id: key, quantity: 2, unitPricePaise: 40000, status: 'completed',
    sandboxPayment: { orderId: payment.order_id, capturedPaymentId: payment.id, earning: { postedAt: paidAt } } };
  const p = { ...payment, amount: 80000, amount_refunded: 0 };
  const compare = (rows, pay = p, refunds = []) => compareArchive({ orders: [], orderreturns: [],
    catalogcheckouts: rows }, pay, 'lkh_' + key, refunds);
  assert.equal(compare([pilot]), 'consistent');
  assert.equal(compare([pilot], { ...p, id: 'pay_other' }), 'conflict');
  assert.equal(compare([{ ...pilot, _id: 'c'.repeat(24) }]), 'conflict');
  assert.equal(compare([{ ...pilot, quantity: 1 }]), 'conflict');
  assert.equal(compare([pilot, pilot]), 'conflict');
  const full = { ...p, status: 'refunded', amount_refunded: p.amount };
  const refunds = [{ ...refund, receipt: null, amount: p.amount }];
  assert.equal(compare([pilot], full, refunds), 'refund-unproven');
  const reversed = structuredClone(pilot);
  reversed.sandboxPayment.earning.reversedAt = '2026-12-06T12:00:00.000Z';
  assert.equal(compare([reversed]), 'conflict');
  assert.equal(compare([reversed], full, refunds), 'reversal-only');
});
