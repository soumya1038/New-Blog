const assert = require('node:assert/strict');

module.exports = async (t, { http, admin, seller, junior, restartReplica, payoutId, orderId, cancelledId }) => {
  const { Report, runPage } = require('../services/offerReconciliation');
  const Payout = require('../models/Payout');
  http.app.use('/api/finance', require('../routes/financeRoutes'));
  const read = (query = '') => http.call(admin, 'finance' + query);
  await http.call(null, 'finance', null, 401);
  await http.call(seller, 'finance', null, 403);
  await http.call(junior, 'finance', null, 403);
  await http.call(admin, 'finance?scope=bogus', null, 400);
  await Payout.updateOne({ _id: payoutId }, { $set: { amount: 175.66 } });
  await runPage('payout', { intervalMs: 0 });
  const list = await read('?scope=payout');
  const { deliverAlerts, deliverBatch } = require('../services/offerAlerts');
  const Notification = require('../models/Notification');
  const notices = () => Notification.find({ moderationPath: '/admin' }).lean();
  if (process.env.MODERATION_RECOVERY === 'true') {
    const session = await Report.db.startSession();
    const started = performance.now();
    try {
      session.startTransaction();
      assert.deepEqual(await deliverBatch(session), { cases: 1, recipients: 1 });
      await restartReplica();
      await session.abortTransaction();
    } finally { await session.endSession(); }
    assert.equal((await notices()).length, 0);
    assert.equal(await Report.countDocuments({ open: true, alertedAt: null }), 1);
    console.log('PASS interrupted alert transaction rolled back after DB restart in', Math.round(performance.now() - started), 'ms');
  }
  const delivered = await Promise.all([deliverAlerts(), deliverAlerts()]);
  assert.equal(delivered.reduce((n, result) => n + result.recipients, 0), 1);
  const alerts = await notices();
  assert.equal(alerts.length, 1);
  assert.equal(String(alerts[0].recipient), String(admin));
  assert.ok(!/\d|payout|seller|order|razorpay/i.test(alerts[0].message));
  assert.equal((await deliverAlerts()).cases, 0);
  assert.equal(list.open, 1);
  assert.equal(list.cases.length, 1);
  assert.equal(list.scans.find(row => row.scope === 'payout').complete, true);
  assert.ok(!/sample|payoutDetails|sellerId|earningIds|razorpay|test-settled/i.test(JSON.stringify(list)));
  const finding = list.cases[0];
  assert.deepEqual(finding.issues, ['payout_amount']);
  assert.equal(finding.state, 'open');
  const path = 'finance/' + finding.id;
  const action = (name, revision, requestId = require('node:crypto').randomUUID(), status = 200) =>
    http.call(admin, path, { action: name, revision, requestId }, status, 'review_finance');
  await http.call(admin, path, { action: 'claim' }, 403);
  await action('resolve', 0, undefined, 400);
  const requestId = require('node:crypto').randomUUID();
  // Each verification token is single-use. Issue one per supported method.
  const tokens = [];
  for (const method of ['password', 'biometric']) {
    tokens.push((await require('../utils/twoFactor').createVerifiedActionToken({
      userId: admin, action: 'review_finance', method,
    })).token);
  }
  const duplicates = await Promise.all(tokens.map(sensitiveActionToken => http.call(admin, path,
    { action: 'claim', revision: finding.revision, requestId, sensitiveActionToken })));
  assert.equal(duplicates.filter(r => r.reused).length, 1);
  const claimed = duplicates[0];
  assert.equal(claimed.finding.mine, true);
  const User = require('../models/User');
  const peer = new (require('mongoose').Types.ObjectId)();
  await User.collection.insertOne({ _id: peer, role: 'admin', username: String(peer), authVersion: 0, isActive: true });
  const [mine, other] = await Promise.all([read(), http.call(peer, 'finance'),
    http.call(seller, 'finance', null, 403), http.call(junior, 'finance', null, 403)]);
  assert.equal(mine.cases[0].mine, true);
  assert.equal(other.cases[0].mine, false);
  assert.equal(JSON.stringify(other).includes(String(admin)), false);
  await User.updateOne({ _id: peer }, { $set: { role: 'coAdmin' } });
  await http.call(peer, 'finance', null, 403);
  await User.updateOne({ _id: peer }, { $set: { role: 'admin', authVersion: 1 } });
  await http.call(peer, 'finance', null, 401);
  await User.updateOne({ _id: peer }, { $set: { isActive: false, authVersion: 0 } });
  await http.call(peer, 'finance', null, 403);
  assert.equal((await action('claim', finding.revision, requestId)).reused, true);
  await action('escalate', finding.revision, undefined, 409);
  const escalated = await action('escalate', claimed.finding.revision);
  assert.equal((await deliverAlerts()).recipients, 1);
  assert.equal((await notices()).length, 2);
  const failed = await action('recheck', escalated.finding.revision);
  assert.equal(failed.finding.state, 'escalated');
  assert.equal((await Payout.findById(payoutId)).amount, 175.66);
  await Payout.updateOne({ _id: payoutId }, { $set: { amount: 175.65 } });
  const resolved = await action('recheck', failed.finding.revision);
  assert.equal(resolved.finding.state, 'resolved');
  assert.equal((await read('?state=resolved')).cases.length, 1);
  const history = await http.call(admin, path);
  assert.deepEqual(history.lookup, { target: 'transfer', reference: String(payoutId) });
  assert.deepEqual(history.amounts, [{ issue: 'payout_amount', recordedPaise: 17566, comparedPaise: 17565 }]);
  const { Review } = require('../models/OfferReconciliation');
  await assert.rejects(Review.collection.updateOne({ _id: new (require('mongoose').Types.ObjectId)() },
    { $set: { outcome: 'changed' } }), e => e.code === 13);
  assert.deepEqual(history.events.map(row => row.outcome), ['resolved', 'mismatch', 'escalated', 'reviewing']);
  assert.equal((await read()).open, 0);
  const Order = require('../models/Order');
  const paid = await Order.findById(orderId);
  const cancelled = await Order.findById(cancelledId);
  const providerCheck = (target, reference, status = 200, requestId = require('node:crypto').randomUUID()) =>
    http.call(admin, 'finance/provider', { target, reference, requestId, amount: 1 }, status, 'review_finance');
  const calls = [];
  let mismatch = true, outage = false, insertReturn = false, refunded = 0;
  t.mock.method(require('axios'), 'get', async (url, options) => {
    calls.push(url);
    assert.equal(options.maxRedirects, 0);
    if (outage) throw Error('simulated timeout');
    if (insertReturn) {
      insertReturn = false;
      await require('../models/OrderReturn').collection.insertOne({ _id: 'finance-return', orderId: paid._id,
        status: 'refunded', refund: { paymentId: 'pay_right', providerId: 'rfnd_partial1', currency: 'INR', amountMinor: 324 } });
    }
    if (url.endsWith('/refunds/rfnd_partial1')) return { data: { id: 'rfnd_partial1', payment_id: 'pay_right',
      amount: 324, currency: 'INR', status: 'processed' } };
    if (url.endsWith('/payments/pay_right')) return { data: { id: 'pay_right', order_id: paid.payment.razorpayOrderId,
      amount: mismatch ? 17999 : 18000, currency: 'INR', status: 'captured', captured: true, amount_refunded: refunded } };
    if (url.endsWith('/payments/pay_blue')) return { data: { id: 'pay_blue', order_id: cancelled.payment.razorpayOrderId,
      amount: 39752, currency: 'INR', status: 'refunded', captured: true, amount_refunded: 39752 } };
    if (url.endsWith('/refunds/rfnd_test1')) return { data: { id: 'rfnd_test1', payment_id: 'pay_blue',
      amount: mismatch ? 39751 : 39752, currency: 'INR', status: 'processed' } };
    if (url.endsWith('/payouts/pout_test1')) return { data: { id: 'pout_test1', reference_id: String(payoutId),
      amount: 17565, currency: 'INR', status: mismatch ? 'reversed' : 'processed' } };
    throw Error('Unexpected lookup');
  });
  process.env.OFFER_PROVIDER_CHECKS = 'off';
  await providerCheck('payment', paid.orderNumber, 409);
  process.env.OFFER_PROVIDER_CHECKS = 'test';
  process.env.RAZORPAY_KEY_ID = 'rzp_live_BlockMe';
  await providerCheck('payment', paid.orderNumber, 409);
  process.env.RAZORPAY_KEY_ID = 'rzp_test_Fixture';
  assert.equal((await read()).providerEnabled, true);
  const environment = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    assert.equal(require('../services/offerProviderCheck').enabled(), false);
  } finally {
    process.env.NODE_ENV = environment;
  }
  await providerCheck('transfer', payoutId, 409);
  assert.equal(calls.length, 0);
  const key = require('node:crypto').randomUUID();
  const difference = await providerCheck('payment', paid.orderNumber, 200, key);
  assert.deepEqual(difference.issues, ['payment_amount']);
  const paymentCase = (await read('?scope=payment')).cases[0];
  const paymentDetail = await http.call(admin, 'finance/' + paymentCase.id);
  assert.deepEqual(paymentDetail.amounts, [{ issue: 'payment_amount', recordedPaise: 18000, comparedPaise: 17999 }]);
  assert.equal((await providerCheck('payment', paid.orderNumber, 200, key)).reused, true);
  assert.equal(calls.length, 1);
  outage = true;
  await providerCheck('payment', paid.orderNumber, 503);
  assert.equal((await read()).open, 1);
  outage = false;
  await Order.updateOne({ _id: cancelledId }, { $set: { 'payment.cancellationRefundId': 'rfnd_test1' } });
  await Payout.updateOne({ _id: payoutId }, { $set: { razorpayPayoutId: 'pout_test1' } });
  assert.deepEqual((await providerCheck('payment', cancelled.orderNumber)).issues, ['refund_amount']);
  assert.deepEqual((await providerCheck('transfer', payoutId)).issues, ['transfer_state']);
  assert.equal((await read()).open, 3);
  assert.deepEqual(await deliverAlerts(), { cases: 3, recipients: 1 });
  assert.equal((await notices()).length, 3);
  const external = (await read('?scope=transfer')).cases[0];
  await http.call(admin, 'finance/' + external.id, { action: 'recheck', revision: external.revision,
    requestId: require('node:crypto').randomUUID() }, 409, 'review_finance');
  mismatch = false;
  for (const [type, ref] of [['payment', paid.orderNumber], ['payment', cancelled.orderNumber], ['transfer', payoutId]]) {
    assert.equal((await providerCheck(type, ref)).outcome, 'matched');
  }
  assert.equal((await read()).open, 0);
  assert.equal((await Order.findById(orderId)).total, 180);
  assert.equal((await Payout.findById(payoutId)).amount, 175.65);
  insertReturn = true;
  await providerCheck('payment', paid.orderNumber, 409);
  assert.equal((await read()).open, 0);
  assert.deepEqual((await providerCheck('payment', paid.orderNumber)).issues, ['refund_total']);
  assert.equal((await deliverAlerts()).cases, 1);
  refunded = 324;
  assert.equal((await providerCheck('payment', paid.orderNumber)).outcome, 'matched');
  assert.equal((await read()).open, 0);
  const duplicateCheck = { target: 'payment', reference: paid.orderNumber, actor: admin,
    requestId: require('node:crypto').randomUUID() };
  const matches = await Promise.all([1, 2].map(() => require('../services/offerProviderCheck').checkProvider(duplicateCheck)));
  assert.equal(matches.filter(result => result.reused).length, 1);
  process.env.OFFER_PROVIDER_CHECKS = 'off';
  console.log('PASS admin review, retry, mismatch, audit, Test Mode payment, refund and payout comparisons');
  const { ObjectId } = require('mongoose').Types;
  const caseCount = process.env.FINANCE_LARGE_QUEUE === 'true' ? 10000 : 1000;
  await Report.collection.insertMany(Array.from({ length: caseCount }, () => ({
    _id: 'coupon:' + new ObjectId(), scope: 'coupon', open: true, checkedAt: new Date(),
    issues: ['allocation'], revision: 1,
  })));
  const first = await read('?scope=coupon');
  const second = await read('?scope=coupon&after=' + first.next);
  assert.equal(new Set([...first.cases, ...second.cases].map(row => row.reference)).size, 40);
  await http.call(admin, 'finance?after=bogus', null, 400);
  const client = Report.db.getClient();
  for (const concurrency of [1, 10, 50, 100, 200]) {
    const timings = [];
    const waits = [];
    const checkedOut = event => waits.push(event.durationMS);
    client.on('connectionCheckedOut', checkedOut);
    const started = performance.now();
    const cpu = process.cpuUsage();
    await Promise.all(Array.from({ length: concurrency }, async () => {
      for (let i = 0; i < Math.max(3, 20 / concurrency); i++) {
        const start = performance.now();
        const response = await read('?scope=coupon');
        timings.push(performance.now() - start);
        assert.equal(response.cases.length, 20);
        assert.equal(response.open, caseCount);
      }
    }));
    const elapsed = performance.now() - started;
    client.off('connectionCheckedOut', checkedOut);
    waits.sort((a, b) => a - b);
    const usage = process.cpuUsage(cpu);
    assert.ok(waits.length > 0);
    if (concurrency === 1) assert.equal(waits.length, 2 * timings.length);
    assert.ok(waits.length <= 2 * timings.length);
    timings.sort((a, b) => a - b);
    console.log('Finance queue', { caseCount, concurrency, requests: timings.length, rps: Math.round(timings.length * 1000 / elapsed),
      dbCheckouts: waits.length, poolP95ms: waits[Math.ceil(waits.length * 0.95) - 1],
      p95ms: Math.ceil(timings[Math.ceil(timings.length * 0.95) - 1]),
      cpuMs: Math.round((usage.user + usage.system) / 1000), rssMiB: Math.ceil(process.memoryUsage().rss / 1048576) });
  }
  assert.equal((await deliverAlerts()).cases, 100);
  assert.equal(await Report.countDocuments({ open: true, alertedAt: null }), caseCount - 100);
  console.log('PASS restricted digest, escalation, reopen, simultaneous delivery and bounded backlog');
  const eventId = 'a'.repeat(64);
  await require('../models/FinancialEvent').create({ _id: eventId, lane: 'provider',
    attempts: 3, dueAt: new Date(), message: 'pay_private', seal: 'private_seal' });
  await Report.create({ _id: 'event:' + eventId, scope: 'event', open: true,
    issues: ['unmatched_payment'], checkedAt: new Date(), revision: 1 });
  const events = await read('?scope=event');
  assert.equal(events.cases.length, 1);
  const route = 'finance/' + events.cases[0].id;
  await http.call(seller, route, null, 403);
  const detail = await http.call(admin, route);
  assert.equal(detail.recovery.attempts, 3);
  assert.ok(detail.recovery.dueAt);
  assert.doesNotMatch(JSON.stringify([events, detail]), /pay_private|private_seal/);
  await http.call(admin, route, { action: 'recheck', revision: 1, requestId: require('node:crypto').randomUUID() },
    409, 'review_finance');
  console.log('PASS restricted recovery metadata, seller denial and no manual completion');
};
