const axios = require('axios');
const mongoose = require('mongoose');
const Order = require('../models/Order');
const Payout = require('../models/Payout');
const Return = require('../models/OrderReturn');
const { Report, Review } = require('../models/OfferReconciliation');
const { closeFinding, findingCollector } = require('./offerReconciliation');
const { minor } = require('../utils/orderReturnAmounts');
const { getRazorpayProviderTimeoutMs } = require('../utils/providerTimeouts');

const enabled = () => process.env.OFFER_PROVIDER_CHECKS === 'test' &&
  ['test', 'development'].includes(process.env.NODE_ENV) &&
  /^rzp_test_[A-Za-z0-9]+$/.test(process.env.RAZORPAY_KEY_ID || '') && Boolean(process.env.RAZORPAY_KEY_SECRET);
const stop = message => { throw Object.assign(new Error(message), { reviewConflict: true }); };

async function source(target, reference, session = null) {
  if (target === 'transfer') {
    const row = await Payout.findById(reference).select('amount currency status razorpayPayoutId razorpayFundAccountId updatedAt')
      .session(session).lean().maxTimeMS(3000);
    if (!row || !/^pout_[a-zA-Z0-9]{1,80}$/.test(row.razorpayPayoutId)) {
      stop('No confirmed RazorpayX reference. Check the transfer history before taking further action.');
    }
    return { row };
  }
  const row = await Order.findOne({ orderNumber: reference })
    .select('total currency status payment.paidAt payment.razorpayOrderId payment.razorpayPaymentId ' +
      'payment.cancellationRefundId payment.cancellationRefundStatus payment.lateRefundInitiatedAt +fullRefundProcessingId updatedAt')
    .session(session).lean().maxTimeMS(3000);
  const lateCancellation = row?.status === 'cancelled' && row.payment?.lateRefundInitiatedAt;
  if ((!row?.payment?.paidAt && !lateCancellation) || !row.payment.razorpayOrderId ||
      !/^pay_[a-zA-Z0-9_]{1,80}$/.test(row.payment.razorpayPaymentId)) stop('No captured payment found for that order.');
  const returns = await Return.find({ orderId: row._id, 'refund.amountMinor': { $gt: 0 } })
    .select('refund.providerId refund.paymentId refund.amountMinor refund.currency status updatedAt')
    .sort({ _id: 1 }).limit(6).session(session).lean().maxTimeMS(3000);
  const refunds = returns.map(r => ({ id: r.refund.providerId, amount: r.refund.amountMinor,
    currency: r.refund.currency, payment: r.refund.paymentId, processed: r.status === 'refunded' }));
  if (['cancelled', 'refunded'].includes(row.status)) {
    refunds.push({ id: row.payment.cancellationRefundId || row.fullRefundProcessingId,
      amount: minor(row.total), currency: row.currency, payment: row.payment.razorpayPaymentId,
      processed: row.status === 'refunded' || row.payment.cancellationRefundStatus === 'confirmed' });
  }
  if (refunds.length > 5) stop('More than five refunds need a separate provider review.');
  return { row, refunds };
}

async function compare({ row, refunds }) {
  const issues = findingCollector();
  function compareAmount(issue, rupees, remote) {
    const paise = minor(rupees);
    if (row.currency !== 'INR' || remote.currency !== 'INR' || !Number.isSafeInteger(paise) ||
        paise <= 0 || paise / 100 !== rupees) issues.add(issue);
    else if (remote.amount !== paise) issues.add(issue, paise, remote.amount);
  }
  const deadline = Date.now() + Math.min(15000, getRazorpayProviderTimeoutMs());
  async function fetchRecord(path) {
    const timeout = deadline - Date.now();
    if (!enabled() || timeout <= 0) throw Error('Provider unavailable');
    const { data } = await axios.get('https://api.razorpay.com/v1/' + path, {
      auth: { username: process.env.RAZORPAY_KEY_ID, password: process.env.RAZORPAY_KEY_SECRET },
      timeout, signal: AbortSignal.timeout(timeout), maxRedirects: 0, maxContentLength: 256 * 1024,
    });
    if (!data?.id || typeof data.status !== 'string') throw Error('Incomplete provider response');
    return data;
  }
  if (!refunds) {
    const payout = await fetchRecord('payouts/' + row.razorpayPayoutId);
    if (payout.id !== row.razorpayPayoutId || payout.reference_id !== String(row._id)) issues.add('transfer_reference');
    if (row.razorpayFundAccountId && payout.fund_account_id !== row.razorpayFundAccountId) issues.add('transfer_recipient');
    compareAmount('transfer_amount', row.amount, payout);
    if (payout.status !== row.status) issues.add('transfer_state');
  } else {
    const id = row.payment.razorpayPaymentId;
    const payment = await fetchRecord('payments/' + id);
    if (payment.id !== id || payment.order_id !== row.payment.razorpayOrderId) issues.add('payment_reference');
    compareAmount('payment_amount', row.total, payment);
    const refunded = refunds.reduce((sum, r) => sum + (r.processed ? r.amount : 0), 0);
    if (!Number.isSafeInteger(refunded) || payment.amount_refunded !== refunded || refunded > minor(row.total)) {
      issues.add('refund_total', refunded, payment.currency === 'INR' ? payment.amount_refunded : null);
    }
    if (payment.captured !== true || payment.status !== (refunded === minor(row.total) ? 'refunded' : 'captured')) {
      issues.add('payment_state');
    }
    const seen = new Set();
    for (const refund of refunds) {
      if (!/^rfnd_[a-zA-Z0-9]{1,80}$/.test(refund.id) || seen.has(refund.id)) {
        issues.add('refund_reference');
        continue;
      }
      seen.add(refund.id);
      const response = await fetchRecord('refunds/' + refund.id);
      if (response.id !== refund.id || response.payment_id !== id || refund.payment !== id) issues.add('refund_reference');
      if (refund.currency !== 'INR' || response.currency !== 'INR' || !Number.isSafeInteger(refund.amount) ||
          refund.amount <= 0) issues.add('refund_amount');
      else if (response.amount !== refund.amount) issues.add('refund_amount', refund.amount, response.amount);
      if (!refund.processed || response.status !== 'processed') issues.add('refund_state');
    }
  }
  return issues.result();
}

async function checkProvider({ target, reference, requestId, actor }) {
  if (!enabled()) stop('Test provider checks are disabled.');
  const before = await source(target, reference);
  const report = target + ':' + before.row._id;
  const replay = event => {
    if (event.report !== report || event.action !== 'provider') stop('Use a new request for this check.');
    return { reused: true, outcome: event.outcome, issues: event.issues };
  };
  const previous = await Review.findOne({ actor, requestId }).lean();
  if (previous) return replay(previous);
  const observed = await Report.findById(report).select('revision').lean();
  const { issues, amounts } = await compare(before);
  return mongoose.connection.transaction(async session => {
    const prior = await Review.findOne({ actor, requestId }).session(session).lean();
    if (prior) return replay(prior);
    const current = await Report.findById(report).session(session).lean();
    if (current?.revision !== observed?.revision ||
        JSON.stringify(await source(target, reference, session)) !== JSON.stringify(before)) {
      stop('The record changed during the provider check. Check it again.');
    }
    const at = new Date();
    const outcome = issues.length ? 'mismatch' : 'matched';
    if (issues.length) {
      await Report.updateOne({ _id: report }, { $set: { scope: target, checkedAt: at, issues, amounts, open: true, resolvedAt: null },
        $inc: { revision: 1 }, $setOnInsert: { firstSeenAt: at } }, { upsert: true, session });
    } else if (current?.open) {
      await Report.updateOne({ _id: report }, closeFinding(at), { session });
    }
    await Review.create([{ requestId, actor, report, action: 'provider', issues, amounts, outcome, at }], { session });
    return { outcome, issues };
  }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }).catch(async error => {
    // Two first checks can both see no existing case. Only one event can commit.
    if (error.code !== 11000) throw error;
    const event = await Review.findOne({ actor, requestId }).lean();
    if (event) return replay(event);
    stop('Another check updated this case. Refresh and check again.');
  });
}

module.exports = { enabled, checkProvider };
