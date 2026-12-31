const mongoose = require('mongoose');
const Coupon = require('../models/Coupon');
const Order = require('../models/Order');
const { countUserUses } = require('../utils/couponRules');

const timeout = Math.max(100, Number(process.env.ORDER_QUERY_MAX_TIME_MS) || 5000);
const conflict = () => Object.assign(new Error('Coupon availability changed. Review your checkout.'), { couponStatus: 409 });

// Old paid checkouts live in usedBy. New orders are the per-buyer ledger.
// Every reservation writes the same Coupon row, so competing snapshots cannot both commit.
async function checkCapacity(coupon, buyerId, amountPaise, session, priorUses) {
  const allocated = (coupon.allocatedPaise ?? 0) + amountPaise;
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0 || !Number.isSafeInteger(allocated) ||
      (coupon.budgetCapPaise != null && allocated > coupon.budgetCapPaise)) throw conflict();
  const previous = priorUses ?? await Order.countDocuments({
    buyerId, 'couponClaims.couponId': coupon._id, couponReleasedAt: null,
  }).session(session).maxTimeMS(timeout);
  if (previous + countUserUses(coupon, buyerId) >= coupon.perUserLimit) throw conflict();
}

async function reserveCoupons(order, session, units = 1) {
  if (!order.couponClaims?.length) return;
  if (!session.inTransaction() || !Number.isSafeInteger(units) || units < 1) {
    throw new Error('Invalid coupon reservation transaction.');
  }
  const now = new Date();
  for (const { couponId, amountPaise } of order.couponClaims) {
    const paid = order.status === 'paid';
    const result = await Coupon.updateOne({
      _id: couponId, isActive: true, validFrom: { $lte: now }, validUntil: { $gt: now },
      $expr: { $and: [
        { $or: [
          { $eq: [{ $ifNull: ['$usageLimit', null] }, null] },
          { $lte: [{ $add: ['$usedCount', { $ifNull: ['$reservedCount', 0] }, units] }, '$usageLimit'] },
        ] },
        { $or: [
          { $eq: [{ $ifNull: ['$budgetCapPaise', null] }, null] },
          { $lte: [{ $add: [{ $ifNull: ['$allocatedPaise', 0] }, amountPaise] }, '$budgetCapPaise'] },
        ] },
      ] },
    }, { $inc: { [paid ? 'usedCount' : 'reservedCount']: units, allocatedPaise: amountPaise } },
    { session }).maxTimeMS(timeout);
    if (result.modifiedCount !== 1) throw conflict();
  }
}

// Run only at the paid transition. A replay must never clear a buyer's later cart.
async function removePurchasedLines(order, session) {
  if (!order.createdAt || !order.items?.length) return;
  const selections = order.items.map(item => ({
    productId: item.productId, variantId: item.variantId || { $in: [null, ''] },
    qty: item.qty, addedAt: { $lte: order.createdAt },
  }));
  const purchased = { $or: selections };
  await require('../models/Cart').updateOne(
    { userId: order.buyerId, items: { $elemMatch: purchased } },
    { $pull: { items: purchased }, $set: { couponCode: '' } }, { session }
  ).maxTimeMS(timeout);
}

// Order status is the one-time transition guard shared by callbacks, webhooks and reconciliation.
async function captureOrder(filter, update) {
  return mongoose.connection.transaction(async session => {
    const order = await Order.findOneAndUpdate({ ...filter, status: 'pending_payment', inventoryReleased: { $ne: true } },
      update, { returnDocument: 'after', session }).select('+sellerPricing').lean().maxTimeMS(timeout);
    for (const claim of order?.couponClaims || []) {
      const result = await Coupon.updateOne({ _id: claim.couponId, reservedCount: { $gt: 0 } },
        { $inc: { reservedCount: -1, usedCount: 1 } }, { session }).maxTimeMS(timeout);
      if (!result.modifiedCount) throw new Error('Missing coupon reservation at capture.');
    }
    await require('./campaignEarnings').postCampaignEarnings(order, session);
    if (order) {
      await removePurchasedLines(order, session);
      await require('./financialEvents').recordFulfillment(order, session);
    }
    return order;
  }, { writeConcern: { w: 'majority' } });
}

// A paid cancellation can precede confirmation of a full refund. Keep the
// redemption until that confirmation, even if the inventory was already returned.
async function releaseCoupons(order, session) {
  if (!order.couponClaims?.length) return;
  if (!session.inTransaction()) throw new Error('Coupon release requires a transaction.');
  const result = await Order.updateOne({ _id: order._id, couponReleasedAt: null, inventoryReleased: true },
    { $set: { couponReleasedAt: new Date() } }, { session }).maxTimeMS(timeout);
  if (!result.modifiedCount) return;
  for (const { couponId, amountPaise } of order.couponClaims || []) {
    const counter = order.payment?.paidAt ? 'usedCount' : 'reservedCount';
    const result = await Coupon.updateOne({
      _id: couponId, [counter]: { $gt: 0 }, allocatedPaise: { $gte: amountPaise },
    }, { $inc: { [counter]: -1, allocatedPaise: -amountPaise } }, { session }).maxTimeMS(timeout);
    if (!result.modifiedCount) throw new Error('Coupon release requires reconciliation.');
  }
}

module.exports = { checkCapacity, reserveCoupons, captureOrder, removePurchasedLines, releaseCoupons, conflict };
