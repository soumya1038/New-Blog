const mongoose = require('mongoose');
const Coupon = require('../models/Coupon');
const Hold = require('../models/CouponHold');
const Order = require('../models/Order');
const Earning = require('../models/SellerEarning');
const Payout = require('../models/Payout');
const Return = require('../models/OrderReturn');
const { receiptTotals } = require('./campaignEarnings');
const { minor, prorate, returnAmounts } = require('../utils/orderReturnAmounts');
const { verifiedNetPaise } = require('../utils/sellerPricing');

const { Report } = require('../models/OfferReconciliation');
const timeout = 5000;
// Review signal only. Never release a claim or infer settlement from elapsed time.
const overdue = row => row.updatedAt && Date.now() - row.updatedAt.getTime() >= 24 * 60 * 60 * 1000;
const ids = rows => rows.map(row => row._id);
const byId = rows => new Map(rows.map(row => [String(row._id), row]));

async function sumClaims(model, field, keys, session) {
  const path = field + '.couponId';
  const order = model === Order;
  const match = { [path]: { $in: keys } };
  const paid = { $ifNull: ['$payment.paidAt', false] };
  const totals = await model.aggregate([
    { $match: { ...match, ...(order && { couponReleasedAt: null }) } },
    { $unwind: '$' + field },
    { $match: match },
    { $group: { _id: '$' + path, count: { $sum: 1 },
      used: { $sum: order ? { $cond: [paid, 1, 0] } : 0 },
      paise: { $sum: '$' + field + '.amountPaise' } } },
  ]).session(session).option({ maxTimeMS: timeout });
  return byId(totals);
}

async function checkCoupons(rows, session, flag) {
  const drafts = await sumClaims(Hold, 'claims', ids(rows), session);
  const orders = await sumClaims(Order, 'couponClaims', ids(rows), session);
  for (const row of rows) {
    const key = String(row._id);
    const draft = drafts.get(key);
    const order = orders.get(key);
    const reserved = (draft?.count || 0) + (order?.count || 0) - (order?.used || 0);
    const used = (row.usedBy?.length || 0) + (order?.used || 0);
    const allocated = (draft?.paise || 0) + (order?.paise || 0);
    if ((row.reservedCount ?? 0) !== reserved) flag(row, 'reserved');
    if (row.usedCount !== used) flag(row, 'redeemed');
    if (!Number.isSafeInteger(allocated) || (row.allocatedPaise ?? 0) !== allocated) {
      flag(row, 'allocation', row.allocatedPaise ?? 0, allocated);
    }
    if (row.usageLimit != null && used + reserved > row.usageLimit) flag(row, 'usage_limit');
    if (row.budgetCapPaise != null && allocated > row.budgetCapPaise) flag(row, 'budget');
  }
}

function groupBy(rows, field) {
  const groups = new Map();
  for (const row of rows) {
    const key = String(row[field]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}

const same = (a, b) => a != null && String(a) === String(b);
function checkRefunds(order, records, expected, earnings, issue) {
  let total = 0;
  for (const record of records) {
    const refund = record.refund;
    total += refund.amountMinor;
    const i = order.items.findIndex(item => same(item._id, record.itemId));
    const line = order.items[i];
    const seller = String(record.sellerId);
    const balance = expected.get(seller);
    const original = order.sellerPricing[i];
    const amounts = line && returnAmounts(order, line, record.quantity);
    if (!amounts || !balance || !same(line.sellerId, seller) || !same(record.buyerId, order.buyerId) ||
        refund.currency !== order.currency || refund.paidMinor !== minor(order.total) ||
        refund.amountMinor !== amounts.refundMinor || refund.grossMinor !== amounts.grossMinor ||
        (refund.amountMinor && (!refund.paymentId || refund.paymentId !== order.payment.razorpayPaymentId)) ||
        (refund.grossMinor && !same(refund.earningId, earnings.get(seller)?._id))) {
      issue('refund_amount');
      continue;
    }
    const share = value => prorate(value, record.quantity, line.qty);
    const platform = share(original.platformMinor);
    const gateway = share(original.gatewayMinor);
    const event = share(original.event?.commissionPaise || 0);
    const feesMatch = row => row?.platformMinor === platform && row.gatewayMinor === gateway &&
      (row.eventMinor ?? 0) === event;
    if (!feesMatch(refund.feeReversal)) issue('refund_fees');
    if (record.status !== 'refunded') {
      if (refund.grossMinor) balance.holds = (balance.holds || 0) + 1;
      if (refund.sellerReversal || record.status === 'refund_failed') issue('refund_review');
      if (record.status === 'refund_pending' && overdue(record)) issue('refund_overdue');
      continue;
    }
    const reversal = refund.sellerReversal;
    if (refund.grossMinor && (!refund.providerId || !feesMatch(reversal) || reversal.grossMinor !== refund.grossMinor ||
        reversal.netMinor !== refund.grossMinor - platform - gateway - event)) issue('refund_reversal');
    balance.gross -= refund.grossMinor;
    balance.platform -= platform;
    balance.gateway -= gateway;
    balance.event -= event;
  }
  if (total !== (order.returnRefundCommittedMinor ?? 0) || records.length !== (order.returnRefundCount ?? 0) ||
      total > minor(order.total)) issue('refund_total');
}

async function checkOrders(rows, session, flag) {
  // Released orders may refer to a retired coupon. Unreleased claims must
  // still point to the exact stored coupon, even if a code has been reused.
  const active = rows.filter(row => !row.couponReleasedAt && row.couponClaims?.length);
  if (active.length) {
    const couponIds = active.flatMap(row => row.couponClaims.map(claim => claim.couponId));
    const coupons = byId(await Coupon.find({ _id: { $in: couponIds } })
      .select('code').session(session).lean().maxTimeMS(timeout));
    for (const row of active) {
      if (row.couponClaims.some(c => coupons.get(String(c.couponId))?.code !== c.code)) flag(row, 'coupon_missing');
    }
  }
  const orders = rows.filter(row => row.settlementVersion || row.eventDiscount);
  if (!orders.length) return;
  const keys = ids(orders);
  const ledger = groupBy(await Earning.find({ orderId: { $in: keys } })
    .select('orderId sellerId currency status grossAmount platformFee gatewayFee eventCommission netAmount returnRefundHolds')
    .session(session).lean().maxTimeMS(timeout), 'orderId');
  const refunds = groupBy(await Return.find({ orderId: { $in: keys }, refund: { $exists: true } })
    .select('orderId buyerId sellerId itemId status quantity refund updatedAt').session(session).lean().maxTimeMS(timeout), 'orderId');
  for (const order of orders) {
    const issue = reason => flag(order, reason);
    const key = String(order._id);
    let expected;
    try { expected = receiptTotals(order); } catch { issue('receipt'); continue; }
    const entries = ledger.get(key) || [];
    const closed = ['cancelled', 'refunded'].includes(order.status);
    const paid = Boolean(order.payment?.paidAt);
    if (order.couponClaims?.length) {
      const released = (closed && (!paid || order.status === 'refunded' || order.payment.method === 'free' ||
        order.payment.cancellationRefundStatus === 'confirmed')) || order.status === 'failed';
      if (Boolean(order.couponReleasedAt) !== released) issue('claim_release');
    }
    if (!paid) {
      if (order.status === 'cancelled' && order.payment?.cancellationRefundStatus === 'pending' && overdue(order)) {
        issue('refund_overdue');
      }
      if (entries.length || !['pending_payment', 'failed', 'cancelled'].includes(order.status)) issue('unpaid');
      continue;
    }
    if (['pending_payment', 'failed'].includes(order.status) ||
        (order.total > 0 && !order.payment.razorpayPaymentId)) issue('payment_state');
    if (order.status === 'cancelled' && order.total > 0) {
      const status = order.payment.cancellationRefundStatus;
      if (status === 'pending' && overdue(order)) issue('refund_overdue');
      if (!status || (status === 'confirmed' && !order.payment.cancellationRefundId)) issue('refund_review');
    }
    const earnings = new Map(entries.map(row => [String(row.sellerId), row]));
    if (entries.length !== earnings.size || entries.some(row => !expected.has(String(row.sellerId)))) issue('unexpected_earning');
    checkRefunds(order, refunds.get(key) || [], expected, earnings, issue);
    for (const [seller, balance] of expected) {
      const row = earnings.get(seller);
      if (!row) { issue('missing_earning'); continue; }
      if (row.currency !== order.currency || verifiedNetPaise(row) === null ||
          minor(row.grossAmount) !== balance.gross || minor(row.platformFee) !== balance.platform ||
          minor(row.gatewayFee) !== balance.gateway || minor(row.eventCommission ?? 0) !== balance.event) issue('earning');
      if ((row.returnRefundHolds ?? 0) !== (balance.holds ?? 0)) issue('refund_hold');
      if ((closed && row.status !== 'reversed') || (!closed && balance.gross > 0 && row.status === 'reversed')) issue('reversal');
    }
  }
}

async function checkDrafts(rows, session, flag) {
  const keys = rows.flatMap(row => (row.claims || []).map(claim => claim.couponId));
  const coupons = byId(await Coupon.find({ _id: { $in: keys } }).select('code').session(session).lean().maxTimeMS(timeout));
  for (const row of rows) {
    if (!row.expiresAt || row.expiresAt.getTime() < Date.now() - 60000) flag(row, 'overdue');
    const seen = new Set();
    if (!row.claims?.length) flag(row, 'empty');
    for (const claim of row.claims || []) {
      const key = String(claim.couponId);
      if (coupons.get(key)?.code !== claim.code) flag(row, 'coupon_missing');
      if (seen.has(key) || !Number.isSafeInteger(claim.amountPaise) || claim.amountPaise <= 0) flag(row, 'claim');
      seen.add(key);
    }
  }
}

async function checkEarnings(rows, session, flag) {
  const orders = byId(await Order.find({ _id: { $in: rows.map(row => row.orderId) } })
    .select('currency items.sellerId').session(session).lean().maxTimeMS(timeout));
  const payouts = byId(await Payout.find({ _id: { $in: rows.map(row => row.payoutId).filter(Boolean) } })
    .select('earningIds').session(session).lean().maxTimeMS(timeout));
  for (const row of rows) {
    const order = orders.get(String(row.orderId));
    if (!order || row.currency !== order.currency || !order.items?.some(item => same(item.sellerId, row.sellerId))) {
      flag(row, 'order_link');
    }
    if (verifiedNetPaise(row) === null) flag(row, 'earning');
    if (['processing', 'paid_out'].includes(row.status)) {
      const payout = payouts.get(String(row.payoutId));
      if (!payout?.earningIds?.some(id => same(id, row._id))) flag(row, 'payout_link');
    }
  }
}

async function checkPayouts(rows, session, flag) {
  const ledger = groupBy(await Earning.find({ payoutId: { $in: ids(rows) } })
    .select('payoutId sellerId currency status grossAmount platformFee gatewayFee eventCommission netAmount returnRefundHolds razorpayPayoutId')
    .session(session).lean().maxTimeMS(timeout), 'payoutId');
  for (const row of rows) {
    const linked = ledger.get(String(row._id)) || [];
    if (row.status === 'processing' && (!row.razorpayPayoutId || !row.razorpayFundAccountId)) {
      flag(row, 'transfer_unconfirmed');
    }
    if (['failed', 'reversed'].includes(row.status)) {
      if (linked.some(r => ['processing', 'paid_out'].includes(r.status))) flag(row, 'payout_state');
      continue;
    }
    const expected = new Set((row.earningIds || []).map(String));
    if (!linked.length || linked.length !== row.earningIds?.length || expected.size !== linked.length) flag(row, 'payout_link');
    let total = 0;
    for (const earning of linked) {
      if (!expected.delete(String(earning._id)) || !same(earning.sellerId, row.sellerId) ||
          earning.currency !== row.currency) flag(row, 'payout_link');
      const paid = row.status === 'processed';
      if (earning.status !== (paid ? 'paid_out' : 'processing') || earning.returnRefundHolds ||
          (paid && (!row.razorpayPayoutId || earning.razorpayPayoutId !== row.razorpayPayoutId))) flag(row, 'payout_state');
      const net = verifiedNetPaise(earning);
      if (net === null) flag(row, 'earning');
      else total += net;
    }
    if (row.currency !== 'INR' || !Number.isSafeInteger(total) || total <= 0 || total / 100 !== row.amount) {
      const valid = row.currency === 'INR' && minor(row.amount) / 100 === row.amount &&
        linked.length > 0 && linked.every(r => r.currency === row.currency && verifiedNetPaise(r) !== null);
      flag(row, 'payout_amount', valid ? minor(row.amount) : null, total);
    }
  }
}

const checks = {
  draft: { model: Hold, fields: 'claims expiresAt', check: checkDrafts },
  earning: { model: Earning, fields: 'orderId sellerId currency status grossAmount platformFee gatewayFee eventCommission netAmount payoutId',
    check: checkEarnings },
  payout: { model: Payout, fields: 'sellerId earningIds currency amount status razorpayPayoutId razorpayFundAccountId', check: checkPayouts },
  order: { model: Order, fields: 'settlementVersion eventDiscount couponDiscount couponClaims couponReleasedAt ' +
    'buyerId status currency total platformFee shippingFee payment.paidAt payment.method payment.razorpayPaymentId ' +
    'updatedAt payment.cancellationRefundStatus payment.cancellationRefundId items._id items.sellerId items.subtotal items.qty items.chargedMinor ' +
    'items.couponDiscountMinor items.shippingDiscountMinor items.eventDiscountMinor items.appliedCode ' +
    'sellerPricing returnRefundCommittedMinor returnRefundCount', check: checkOrders },
  coupon: { model: Coupon, fields: 'reservedCount usedCount usedBy._id allocatedPaise usageLimit budgetCapPaise', check: checkCoupons },
};

function findingCollector() {
  const issues = new Set();
  const amounts = [];
  function add(reason, recordedPaise, comparedPaise) {
    issues.add(reason);
    if ([recordedPaise, comparedPaise].every(Number.isSafeInteger)) {
      amounts.push({ issue: reason, recordedPaise, comparedPaise });
    }
  }
  return { add, result: () => ({ issues: [...issues], amounts }) };
}

// A page and its checkpoint share one snapshot. A competing worker retries
// against the committed nextAt. A crash or timeout cannot skip an unchecked page.
async function runPage(scope, { intervalMs = 300000, limit = 100 } = {}) {
  const { model, fields, check } = checks[scope];
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw Error('Invalid reconciliation page size.');
  const key = 'cursor:' + scope;
  const started = Date.now();
  try {
    await Report.updateOne({ _id: key }, { $setOnInsert: { scope, nextAt: new Date(0) } }, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  return mongoose.connection.transaction(async session => {
    const now = new Date();
    const cursor = await Report.findOneAndUpdate({ _id: key, ...(intervalMs && { nextAt: { $lte: now } }) },
      { $set: { checkedAt: now } }, { session, returnDocument: 'after' }).lean().maxTimeMS(timeout);
    if (!cursor) return { scope, skipped: true };
    const rows = await model.find(cursor.after ? { _id: { $gt: cursor.after } } : {})
      .select(fields).sort({ _id: 1 }).limit(limit).lean().session(session).maxTimeMS(timeout);
    const findings = new Map();
    const reportId = row => scope + ':' + row._id;
    const flag = (row, ...args) => {
      const id = reportId(row);
      if (!findings.has(id)) findings.set(id, findingCollector());
      findings.get(id).add(...args);
    };
    if (rows.length) {
      await check(rows, session, flag);
      const clean = rows.map(reportId).filter(id => !findings.has(id));
      if (clean.length) await Report.updateMany({ _id: { $in: clean }, open: true },
        closeFinding(now), { session });
      if (findings.size) await Report.bulkWrite([...findings].map(([id, finding]) => ({
        updateOne: { filter: { _id: id }, upsert: true, update: {
          $inc: { revision: 1 },
          $setOnInsert: { firstSeenAt: now },
          $set: { scope, ...finding.result(), open: true, checkedAt: now, resolvedAt: null },
        } },
      })), { session });
    }
    const complete = rows.length < limit;
    // Drafts disappear normally on release or transfer. Close stale findings
    // only in this page's scanned ID range, using the very same snapshot.
    if (scope === 'draft') {
      const range = { $gt: 'draft:' + (cursor.after || ''), $lte: complete ? 'draft:~' : reportId(rows.at(-1)) };
      await Report.updateMany({ scope, open: true, _id: { ...range, $nin: rows.map(reportId) } },
        closeFinding(now), { session });
    }
    const fieldsToSave = { after: complete ? null : rows.at(-1)._id, checked: rows.length, flagged: findings.size,
      nextAt: new Date(now.getTime() + (complete ? intervalMs : Math.min(intervalMs, 1000))),
      ...(complete && { lastCompletedAt: now }) };
    await Report.updateOne({ _id: key }, { $set: fieldsToSave }, { session });
    return { scope, complete, checked: rows.length, flagged: findings.size, durationMs: Date.now() - started };
  }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
}

function closeFinding(now) {
  return { $set: { open: false, resolvedAt: now, checkedAt: now },
    $inc: { revision: 1 }, $unset: { reviewer: '', escalated: '', alertedAt: '' } };
}

async function recheck(report, session) {
  const { model, fields, check } = checks[report.scope];
  const id = report._id.split(':')[1];
  const row = await model.findById(id).select(fields).session(session).lean().maxTimeMS(timeout);
  const finding = findingCollector();
  if (row) await check([row], session, (_, ...args) => finding.add(...args));
  else if (report.scope !== 'draft') finding.add('source_missing');
  return finding.result();
}

// Use the same receipt, claim and refund checks inside the release transaction.
async function completionOrders(keys, session) {
  const orders = await Order.find({ _id: { $in: keys } })
    .select(checks.order.fields + ' fullRefundProcessingId orderNumber shipping.shippedAt items.type items.productId items.variantId replacementForOrderId inventoryReleased')
    .session(session).lean().maxTimeMS(timeout);
  const blocked = new Set();
  await checkOrders(orders, session, order => blocked.add(String(order._id)));
  return new Map(orders.filter(order => !blocked.has(String(order._id)))
    .map(order => [String(order._id), order]));
}

module.exports = { runPage, Report, scopes: Object.keys(checks), recheck, closeFinding, findingCollector, completionOrders };
