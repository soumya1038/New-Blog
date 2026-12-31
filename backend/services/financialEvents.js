const mongoose = require('mongoose');
const { createHash, createHmac, randomUUID, timingSafeEqual } = require('node:crypto');
const FinancialEvent = require('../models/FinancialEvent');
const { Report } = require('../models/OfferReconciliation');
const { closeFinding } = require('./offerReconciliation');

const majority = { w: 'majority' };
const urgent = new Set(['unmatched_payment', 'unmatched_refund', 'event_integrity', 'payment_review', 'refund_review']);
const digest = text => createHash('sha256').update(text).digest('hex');
const fulfillmentKey = orderId => digest('fulfillment/' + orderId);
const lease = () => ({ owner: randomUUID(), dueAt: new Date(Date.now() + 120000) });
const seal = message => createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
  .update('lekhon/financial-event/v1\0').update(message).digest('hex');

// Canonicalize only the fields used by the handler. Never persist arbitrary
// payment notes or the original provider signature.
function normalize(event) {
  const capture = event.event === 'payment.captured';
  const type = capture ? 'payment' : 'refund';
  const row = event.payload?.[type]?.entity;
  if (!row || typeof row.id !== 'string' || !Number.isSafeInteger(row.amount) || row.amount <= 0 ||
      !['INR', 'USD'].includes(row.currency) || typeof row.status !== 'string') return null;
  const entity = { id: row.id, amount: row.amount, currency: row.currency, status: row.status };
  if (capture || row.order_id != null) {
    if (typeof row.order_id !== 'string' || !/^order_[A-Za-z0-9_]{1,90}$/.test(row.order_id)) return null;
    entity.order_id = row.order_id;
  }
  if (capture) {
    if (!/^pay_[A-Za-z0-9_]{1,90}$/.test(row.id) || row.status !== 'captured' || row.captured === false) return null;
  } else {
    if (!/^(rfnd|refund)_[A-Za-z0-9_]{1,90}$/.test(row.id) || typeof row.payment_id !== 'string' ||
        !/^pay_[A-Za-z0-9_]{1,90}$/.test(row.payment_id) || !['pending', 'processed', 'failed'].includes(row.status)) return null;
    entity.payment_id = row.payment_id;
    if (typeof row.receipt === 'string' && /^lekhon_ret_[a-f0-9]{24}$/.test(row.receipt)) entity.receipt = row.receipt;
  }
  return JSON.stringify({ event: event.event, payload: { [type]: { entity } } });
}

async function recordFulfillment(order, session) {
  if (!session?.inTransaction() || order.status !== 'paid' || !order.payment?.paidAt) {
    throw Error('Fulfillment must be recorded with the paid order.');
  }
  await FinancialEvent.collection.insertOne({ _id: fulfillmentKey(order._id), orderId: order._id,
    lane: 'fulfillment', createdAt: new Date(), dueAt: new Date(Date.now() + 60000), attempts: 0 }, { session });
}

const completed = () => ({ $set: { finishedAt: new Date() },
  $unset: { owner: '', dueAt: '', issue: '', message: '', seal: '' } });

// Queue acceptance is not completion. Only the successful fulfillment
// consumer may clear a pending dispatch. A recovery owner finalizes its own.
async function acknowledgeFulfillment(orderId) {
  await FinancialEvent.updateOne({ _id: fulfillmentKey(orderId), owner: null, issue: null, finishedAt: null },
    completed(), { writeConcern: majority }).maxTimeMS(5000);
}

async function finish(row, issue) {
  const match = { _id: row._id, owner: row.owner, finishedAt: null };
  if (!issue && !row.issue) {
    return FinancialEvent.collection.updateOne(match, completed(), { writeConcern: majority, maxTimeMS: 5000 });
  }
  const now = new Date();
  const report = 'event:' + row._id;
  const backoff = Math.min(3600000, 5000 * 2 ** Math.min(10, row.attempts - 1));
  const update = issue ? { $set: { issue, dueAt: new Date(now.getTime() + backoff) }, $unset: { owner: '' } } : completed();
  await mongoose.connection.transaction(async session => {
    const changed = await FinancialEvent.updateOne(match, update, { session }).maxTimeMS(5000);
    if (!changed.matchedCount) return;
    if (issue && (row.attempts >= 3 || urgent.has(issue))) {
      await Report.updateOne({ _id: report }, { $setOnInsert: { firstSeenAt: now },
        $set: { scope: 'event', open: true, checkedAt: now, issues: [issue], resolvedAt: null },
        $inc: { revision: 1 } }, { session, upsert: true });
    } else if (!issue) {
      await Report.updateOne({ _id: report, open: true }, closeFinding(now), { session });
    }
  }, { readConcern: { level: 'snapshot' }, writeConcern: majority });
}

async function processClaim(row, io) {
  let result;
  try {
    if (row.lane === 'provider') {
      const valid = process.env.RAZORPAY_WEBHOOK_SECRET && row.message && digest(row.message) === row._id &&
        /^[a-f0-9]{64}$/.test(row.seal) && timingSafeEqual(Buffer.from(row.seal), Buffer.from(seal(row.message)));
      result = valid ? await require('../controllers/paymentController').applyFinancialEvent(JSON.parse(row.message), io)
        : { status: 503, issue: 'event_integrity' };
    } else {
      if (!row.orderId || fulfillmentKey(row.orderId) !== row._id) throw Error('Invalid fulfillment record');
      const order = await require('../models/Order').findById(row.orderId).select('status payment.paidAt').lean().maxTimeMS(5000);
      if (!order?.payment?.paidAt) throw Error('Payment required');
      if (['cancelled', 'refunded'].includes(order.status)) result = { status: 200 };
      else {
        const work = await require('./marketplaceFulfillmentService').fulfillOrderById(row.orderId);
        result = work.completed || work.alreadyCompleted ? { status: 200 } : { status: 503, issue: 'fulfillment_pending' };
      }
    }
  } catch {
    result = { status: 500, issue: row.lane === 'provider' ? 'provider_retry' : 'fulfillment_pending' };
  }
  await finish(row, result.issue);
  return result;
}

async function receive(event, io) {
  if (!['payment.captured', 'refund.created', 'refund.processed', 'refund.failed'].includes(event.event)) return 200;
  const message = normalize(event);
  if (!message) return 400;
  const _id = digest(message);
  const claim = lease();
  let row = { _id, lane: 'provider', message, seal: seal(message), createdAt: new Date(), attempts: 1, ...claim };
  try {
    // All fields are generated locally from the validated message. Only
    // duplicates need to read an existing lease or completion result.
    await FinancialEvent.collection.insertOne(row, { writeConcern: majority, maxTimeMS: 5000 });
  } catch (err) {
    if (err.code !== 11000) throw err;
    row = await FinancialEvent.findById(_id).readConcern('majority').lean().maxTimeMS(5000);
    if (!row) return 503;
  }
  if (row?.finishedAt) return 200;
  if (row?.owner !== claim.owner) {
    // An unmatched event is already durable and visible for review. A burst
    // of redeliveries must not bypass its retry schedule.
    if (!row?.owner && ['unmatched_payment', 'unmatched_refund'].includes(row?.issue) &&
        row.dueAt > new Date()) return 200;
    row = await FinancialEvent.findOneAndUpdate({ _id, finishedAt: null,
      $or: [{ owner: null }, { dueAt: { $lte: new Date() } }] },
    { $set: claim, $inc: { attempts: 1 } }, { returnDocument: 'after', writeConcern: majority }).lean().maxTimeMS(5000);
    if (!row) return 503;
  }
  return (await processClaim(row, io)).status;
}

async function recoverOne(lane) {
  const row = await FinancialEvent.findOneAndUpdate({ lane, dueAt: { $lte: new Date() } },
    { $set: lease(), $inc: { attempts: 1 } },
    { sort: { dueAt: 1, _id: 1 }, returnDocument: 'after', writeConcern: majority }).lean().maxTimeMS(5000);
  if (!row) return null;
  const result = await processClaim(row);
  return { lane, retry: Boolean(result.issue), ageMs: Date.now() - row.createdAt.getTime() };
}

// Reconstruct the original capture even if the provider now reports a refund.
// Use the full key for read-only event lookups. Never print it or settle by it.
function captureKey(payment) {
  const message = normalize({ event: 'payment.captured', payload: { payment: { entity: {
    ...payment, status: 'captured',
  } } } });
  return message ? digest(message) : null;
}

function captureReference(payment) {
  const key = captureKey(payment);
  return key ? digest('event:' + key).slice(0, 12) : null;
}

module.exports = { receive, recoverOne, recordFulfillment, acknowledgeFulfillment, fulfillmentKey, captureKey, captureReference };
