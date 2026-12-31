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

test('duplicate payment pages cannot silently shrink the reconciliation window', () => {
  const { capturedSamples } = require('./checkoutEvidence');
  const row = { ...payment, captured: true, id: 'pay_example', order_id: 'order_example' };
  assert.equal(capturedSamples([row]).size, 1);
  assert.throws(() => capturedSamples([row, { ...row, amount: 1 }]), /overlap/);
  assert.throws(() => capturedSamples([{ ...row, order_id: null }]), /reference/);
});

test('refund totals are exact, checked and withheld on incomplete evidence', () => {
  const { totals } = require('./checkoutEvidence');
  const rows = [{ amount: 101, amount_refunded: 5 }, { amount: 199, amount_refunded: 199 }];
  assert.deepEqual(totals(rows, true), { captured: 300, refunded: 204, remainder: 96 });
  assert.equal(totals(rows, false), null);
  assert.equal(totals([...rows, { amount: Number.MAX_SAFE_INTEGER, amount_refunded: 0 }], true), null);
  assert.equal(totals([{ amount: 100, amount_refunded: 101 }], true), null);
});

test('capture trails use full event keys, stay separate from linkage and expose no payloads', async () => {
  const { captureKey, captureReference } = require('../services/financialEvents');
  const { captureTrails } = require('./checkoutEvidence');
  const row = { ...payment, captured: true, status: 'refunded' };
  const key = captureKey(row);
  assert.match(key, /^[a-f0-9]{64}$/);
  assert.equal(captureKey({ ...row, status: 'captured' }), key);
  assert.notEqual(captureKey({ ...row, amount: 1 }), key);
  assert.equal(captureReference(row).length, 12);
  const stored = {
    financialevents: [{ _id: key, finishedAt: new Date(), message: 'private' }],
    offerreconciliations: [{ _id: 'event:' + key, open: true, notes: 'private' }],
    idempotencykeys: [{ key: 'razorpay:v2:payment-captured:' + row.id, status: 'completed', response: { ignored: true } }],
  };
  const db = { collection: name => ({ find(query, opts) {
    assert.equal(opts.readConcern.level, 'majority');
    assert.ok(opts.maxTimeMS > 0 && !opts.projection.message && !opts.projection.notes);
    assert.equal((query.key || query._id).$in[0], stored[name][0][query.key ? 'key' : '_id']);
    return { toArray: async () => stored[name] };
  } }) };
  const missing = { ...row, id: 'pay_second' };
  const states = await captureTrails(db, [row, missing]);
  assert.deepEqual(states.get(row.id), { event: 'finished', review: 'open', marker: 'ignored' });
  assert.deepEqual(states.get(missing.id), { event: 'absent', review: 'absent', marker: 'absent' });
  assert.equal(classify(row, []), 'missing');
  db.collection = () => { throw Error('access restricted'); };
  const blocked = await captureTrails(db, [row]);
  assert.deepEqual(blocked.get(row.id), { event: 'unavailable', review: 'unavailable', marker: 'unavailable' });
});

test('provider order history must confirm just one captured payment including its refund total', () => {
  const { confirmsCapture } = require('./checkoutEvidence');
  const row = { ...payment, captured: true, status: 'captured', amount_refunded: 345 };
  const failed = { ...row, id: 'pay_failed', status: 'failed', captured: false };
  const check = items => confirmsCapture(row, { count: items.length, items });
  assert.equal(check([failed, row]), true);
  assert.equal(check([failed]), false);
  assert.equal(check([row, row]), false);
  assert.equal(check([row, { ...row, id: 'pay_second' }]), false);
  assert.equal(confirmsCapture(row, { count: 2, items: [row] }), false);
  for (const override of [{ amount: 345 }, { currency: 'USD' }, { id: 'pay_other' },
    { order_id: 'order_other' }, { amount_refunded: 0 }, { status: 'failed' }, { captured: false }]) {
    assert.equal(check([{ ...row, ...override }]), false);
  }
  assert.equal(classify(row, []), 'missing');
});

test('receipt evidence searches for orphan records without treating identifiers as a match', async () => {
  const { receiptLeads } = require('./checkoutEvidence');
  const seen = [];
  const db = { collection: name => ({ countDocuments: async (filter, opts) => {
    assert.equal(opts.limit, 2);
    assert.equal(opts.readConcern.level, 'majority');
    assert.ok(opts.maxTimeMS > 0);
    seen.push([name, Object.keys(filter)[0]]);
    if (name === 'orderreturns') throw Error('private');
    return name === 'shipments' ? 1 : 0;
  } }) };
  await assert.rejects(receiptLeads(db, 'untrusted'));
  assert.equal(seen.length, 0);
  const result = await receiptLeads(db, 'lekhon_' + 'b'.repeat(18));
  assert.deepEqual(result, { orders: 0, shipments: 1, sellerearnings: 0, orderreturns: null });
  assert.deepEqual(seen, [['orders','_id'], ['shipments','orderId'], ['sellerearnings','orderId'], ['orderreturns','orderId']]);
});

test('refund leads find partial records independently without returning identifiers or resolving captures', async () => {
  const { refundLeads } = require('./checkoutEvidence');
  const calls = [];
  const db = { collection: name => ({ countDocuments: async (filter, opts) => {
    assert.deepEqual(opts.readConcern, { level: 'majority' });
    assert.equal(opts.limit, 2);
    assert.equal(opts.maxTimeMS, 3000);
    calls.push([name, filter]);
    if (name === 'orders') throw Error('denied');
    return filter['refund.receipt'] ? 1 : 0;
  } }) };
  const row = { id: 'rfnd_1', payment_id: payment.id, receipt: 'lekhon_ret_' + 'c'.repeat(24) };
  const leads = await refundLeads(db, [row]);
  assert.deepEqual(leads, { returnReceipts: 1, returnIds: 0, orderRefunds: null, processedMarkers: 0 });
  assert.deepEqual(calls, [
    ['orderreturns', { 'refund.receipt': { $in: [row.receipt] } }],
    ['orderreturns', { 'refund.providerId': { $in: [row.id] } }],
    ['orders', { $or: ['payment.lateRefundId', 'payment.cancellationRefundId', 'fullRefundProcessingId']
      .map(field => ({ [field]: { $in: [row.id] } })) }],
    ['idempotencykeys', { scope: 'razorpay-webhook-refund', key: { $in: ['razorpay:refund-processed:rfnd_1'] } }],
  ]);
  assert.equal(classify(payment, []), 'missing');
  calls.length = 0;
  await assert.rejects(refundLeads(db, [{ id: { $ne: null } }]));
  await assert.rejects(refundLeads(db, [row, row]));
  await assert.rejects(refundLeads(db, Array.from({ length: 10 }, (_, i) => ({ id: 'rfnd_' + i }))));
  assert.equal(calls.length, 0);
  const unknown = await refundLeads(db, [{ ...row, receipt: { $ne: null } }]);
  assert.equal(unknown.returnReceipts, 0);
  assert.equal(calls.length, 3);
});

test('individual refund readback must match the processed refund, payment and receipt', () => {
  const { confirmsRefund } = require('./checkoutEvidence');
  const row = { id: 'rfnd_1', payment_id: payment.id, amount: 10, currency: 'INR',
    status: 'processed', receipt: null, created_at: 12345 };
  assert.equal(confirmsRefund(row, { ...row }), true);
  assert.equal(confirmsRefund(row, null), false);
  for (const change of [{ id: 'rfnd_2' }, { payment_id: 'pay_other' }, { amount: 11 }, { currency: 'USD' },
    { status: 'pending' }, { receipt: 'other' }, { created_at: 12346 }]) {
    assert.equal(confirmsRefund(row, { ...row, ...change }), false);
  }
  for (const change of [{ amount: 0 }, { status: 'failed' }, { receipt: {} }, { id: ['rfnd_1'] }]) {
    const invalid = { ...row, ...change };
    assert.equal(confirmsRefund(invalid, invalid), false);
  }
});
