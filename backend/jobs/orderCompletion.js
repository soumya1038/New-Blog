const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const Order = require('../models/Order');
const Shipment = require('../models/Shipment');
const Earning = require('../models/SellerEarning');
const { verifiedNetPaise } = require('../utils/sellerPricing');
const { Report, completionOrders } = require('../services/offerReconciliation');
const { enqueueEmailJob } = require('./queueService');
const { recordCompletionDelay } = require('./operationsAlerts');

const interval = 6 * 3600000;
const cursor = 'cursor:order-completion';
const boundary = time => new Date(Math.floor(time / interval) * interval);
const positive = (value, fallback) => Number.isSafeInteger(+value) && +value > 0 ? +value : fallback;
const timeout = positive(process.env.ORDER_QUERY_MAX_TIME_MS, 5000);
const days = positive(process.env.ORDER_AUTO_COMPLETE_DAYS, 7);
const orderLimit = Math.min(100, positive(process.env.ORDER_AUTO_COMPLETE_BATCH_LIMIT, 100));
const earningLimit = Math.min(1000, positive(process.env.EARNING_RELEASE_BATCH_LIMIT, 1000));
const writes = { writeConcern: { w: 'majority' }, maxTimeMS: timeout };
const lease = () => new Date(Date.now() + 120000);
const due = now => ({
  status: 'pending', holdUntil: { $type: 'date', $lte: now },
  returnRefundHolds: { $in: [0, null] }, payoutId: null,
});

function paid(order) {
  return order && ['paid', 'processing', 'shipped', 'delivered', 'completed'].includes(order.status) &&
    order.payment?.paidAt instanceof Date && !order.payment.cancellationRefundStatus &&
    !order.fullRefundProcessingId && Number.isFinite(order.total) && order.total >= 0 &&
    (order.total === 0 || Boolean(order.payment.razorpayPaymentId));
}

async function claim(slot, owner) {
  try {
    await Report.updateOne({ _id: cursor }, { $setOnInsert: { scope: 'order-completion' } },
      { ...writes, upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  const now = new Date();
  return Report.findOneAndUpdate({ _id: cursor, $and: [
    { $or: [{ coveredThrough: null }, { coveredThrough: { $lt: slot } }] },
    { $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }] },
  ] }, { $set: { runOwner: owner, leaseUntil: lease(), checkedAt: now } },
  { ...writes, returnDocument: 'after' }).lean();
}

async function fence(owner, update, session) {
  const result = await Report.updateOne({ _id: cursor, runOwner: owner }, update,
    session ? { session, maxTimeMS: timeout } : writes);
  if (result.matchedCount !== 1) throw Error('Order completion lease lost');
}

// A bounded outbox on the cursor survives a process exit between MongoDB and
// Redis. Never send from a transaction callback, which the driver may retry.
async function dispatch(ids, owner, notify) {
  if (!ids?.length) return;
  const orders = await Order.find({ _id: { $in: ids } }).select('status buyerId orderNumber')
    .lean().maxTimeMS(timeout);
  if (orders.length !== ids.length) throw Error('Completion notice order missing');
  for (const order of orders) {
    if (order.status !== 'completed') continue;
    await notify('buyer-order-auto-completed', {
      userId: String(order.buyerId), orderId: String(order._id), orderNumber: order.orderNumber,
    }, { jobId: 'buyer-order-auto-completed-' + order._id });
  }
  await fence(owner, { $pull: { noticeOrders: { $in: ids } }, $set: { leaseUntil: lease() } });
}

// Serialize a small group against the lease owner. A replacement worker writing
// the same cursor causes a stale transaction to conflict or fail its fence.
async function processGroup(ids, earningIds, cutoff, now, owner) {
  const shipped = earningIds === null;
  return mongoose.connection.transaction(async session => {
    const orders = await completionOrders(ids, session);
    const valid = [];
    for (const id of ids) {
      const order = orders.get(id);
      if (order?.replacementForOrderId) {
        if (shipped && await require('../services/sellerDispatch').linkedReplacement(order, session)) valid.push(id);
      } else if (paid(order) && !order.inventoryReleased) valid.push(id);
    }
    // The standalone hold scan can also see the next page of shipped orders.
    // Only the transaction completing a due shipment may release those rows.
    const waiting = [];
    const eligible = valid.filter(id => {
      const order = orders.get(id);
      const shipmentDue = order.status === 'shipped' && order.shipping?.shippedAt instanceof Date &&
        order.shipping.shippedAt <= cutoff;
      if (shipped || shipmentDue) return shipmentDue === shipped;
      if (order.status === 'shipped' || (['paid', 'processing'].includes(order.status) &&
          order.items.some(item => ['physical', 'service'].includes(item.type)))) {
        waiting.push(id);
        return false;
      }
      return true;
    });
    // Keep waiting rows from crowding out later due work. Only defer expired
    // holds and check again at the next scheduled boundary.
    if (waiting.length) {
      const next = new Date(+boundary(now) + interval);
      await Earning.updateMany({ _id: { $in: earningIds }, orderId: { $in: waiting }, ...due(now) },
        { $set: { holdUntil: next, availableAt: next } }, { session }).maxTimeMS(timeout);
    }
    const rows = await Earning.find({ orderId: { $in: eligible }, ...due(now),
      ...(earningIds && { _id: { $in: earningIds } }) })
      .session(session).lean().maxTimeMS(timeout);
    const invalid = new Set();
    for (const row of rows) {
      const order = orders.get(String(row.orderId));
      if (order.replacementForOrderId || verifiedNetPaise(row) === null || order.currency !== row.currency ||
          !order.items.some(item => String(item.sellerId) === String(row.sellerId))) {
        invalid.add(String(order._id));
      }
    }
    const notices = shipped ? eligible.filter(id => !invalid.has(id)) : [];
    if (notices.length) {
      const result = await Order.updateMany(
        { _id: { $in: notices }, status: 'shipped', 'shipping.shippedAt': { $lte: cutoff } },
        { $set: { status: 'completed', 'shipping.deliveredAt': now } }, { session }).maxTimeMS(timeout);
      if (result.modifiedCount !== notices.length) throw Error('Order completion changed during scan');
      await Shipment.updateMany({ orderId: { $in: notices }, status: 'in_transit' },
        { $set: { status: 'delivered', deliveredAt: now } }, { session }).maxTimeMS(timeout);
    }
    const keys = rows.filter(row => !invalid.has(String(row.orderId))).map(row => row._id);
    const released = keys.length ? (await Earning.updateMany({ _id: { $in: keys }, ...due(now) },
      { $set: { status: 'available', availableAt: now } }, { session }).maxTimeMS(timeout)).modifiedCount : 0;
    if (released !== keys.length) throw Error('Earning changed during scan');
    await fence(owner, { $set: { leaseUntil: lease() },
      ...(notices.length && { $addToSet: { noticeOrders: { $each: notices } } }) }, session);
    return { notices, released, blocked: ids.length - valid.length + invalid.size,
      deferred: !shipped && eligible.length + waiting.length < valid.length };
  }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
}

async function runDue({ notify = enqueueEmailJob } = {}) {
  const now = new Date();
  const slot = boundary(now);
  const cutoff = new Date(now - days * 86400000);
  const owner = randomUUID();
  const state = await claim(slot, owner);
  if (!state) return { skipped: true };
  let completed = 0, released = 0, blocked = 0, backlog = false;
  try {
    await dispatch(state.noticeOrders, owner, notify);
    for (const shipped of [true, false]) {
      const limit = shipped ? orderLimit : earningLimit;
      const query = shipped
        ? Order.find({ status: 'shipped', 'shipping.shippedAt': { $lte: cutoff } })
          .select('_id').sort({ 'shipping.shippedAt': 1, _id: 1 })
        : Earning.find(due(now)).select('orderId').sort({ holdUntil: 1, _id: 1 });
      const rows = await query.limit(limit + 1).maxTimeMS(timeout).lean();
      if (rows.length > limit) backlog = true;
      const page = rows.slice(0, limit);
      for (let i = 0; i < page.length; i += 20) {
        const group = page.slice(i, i + 20);
        const ids = [...new Set(group.map(row => String(shipped ? row._id : row.orderId)))];
        const result = await processGroup(ids, shipped ? null : group.map(row => row._id), cutoff, now, owner);
        completed += result.notices.length;
        released += result.released;
        blocked += result.blocked;
        if (result.deferred) backlog = true;
        await dispatch(result.notices, owner, notify);
      }
    }
    if (blocked) throw Error('Order completion requires financial review');
    const finished = new Date();
    await fence(owner, { $unset: { runOwner: 1, leaseUntil: 1 },
      $set: { flagged: 0, ...(backlog ? {} : { coveredThrough: slot, lastCompletedAt: finished }) } });
    if (!backlog) recordCompletionDelay(slot, finished);
    console.info('[autoComplete] Scan finished', { completed, released, backlog, slot: slot.toISOString(),
      elapsedMs: finished - now, delayMs: finished - slot });
    return { completed, released, backlog };
  } catch (error) {
    await fence(owner, { $unset: { runOwner: 1, leaseUntil: 1 }, $set: { flagged: blocked || 1 } })
      .catch(() => {}); // If disconnected, the lease expires without advancing coverage.
    throw error;
  }
}

module.exports = { runDue, cursor, boundary, interval };
