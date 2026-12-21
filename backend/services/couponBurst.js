const Coupon = require('../models/Coupon');
const Hold = require('../models/CouponHold');
const Order = require('../models/Order');
const { conflict } = require('./couponReservations');
const { sweepHolds } = require('./couponHolds');

// Group only overlapping attempts. Nothing here grants a reservation, stores a
// quote or survives the current batch. Each admitted buyer runs normal checkout.
const batches = new Map();

async function checkWaiters(code, waiters) {
  const drafts = waiters.filter(row => !row.checkoutKeyHash);
  if (drafts.length) await sweepHolds([code]);
  const coupon = await Coupon.findOne({ code })
    .select('usageLimit usedCount reservedCount budgetCapPaise allocatedPaise').lean().maxTimeMS(1500);
  const full = coupon && (
    (coupon.usageLimit != null && coupon.usedCount + (coupon.reservedCount ?? 0) >= coupon.usageLimit) ||
    (coupon.budgetCapPaise != null && coupon.allocatedPaise >= coupon.budgetCapPaise)
  );
  if (!full) return waiters.forEach(row => row.resolve());

  // The buyer who already owns the last use may be recovering a lost response.
  // Only bypass the early rejection. The original handlers still verify the
  // buyer, complete request, quote, expiry and stored payment state.
  const orders = waiters.filter(row => row.checkoutKeyHash);
  const [held, existing] = await Promise.all([
    drafts.length ? Hold.find({ _id: { $in: drafts.map(row => row.buyerId) }, 'claims.code': code })
      .select('_id').lean().maxTimeMS(1500) : [],
    orders.length ? Order.find({ $or: orders.map(({ buyerId, checkoutKeyHash }) => ({ buyerId, checkoutKeyHash })) })
      .select('buyerId checkoutKeyHash').lean().maxTimeMS(1500) : [],
  ]);
  const holders = new Set(held.map(row => String(row._id)));
  const keys = new Set(existing.map(row => row.buyerId + ':' + row.checkoutKeyHash));
  for (const row of waiters) {
    const retry = row.checkoutKeyHash ? keys.has(row.buyerId + ':' + row.checkoutKeyHash) : holders.has(String(row.buyerId));
    if (retry) row.resolve();
    else row.reject(conflict());
  }
}

async function enterCouponBurst(codes, buyerId, checkoutKeyHash) {
  if (codes.length !== 1) return;
  const [code] = codes;
  const current = batches.get(code);
  if (current) {
    if (current.length >= 255) throw conflict();
    return new Promise((resolve, reject) => current.push({ buyerId, checkoutKeyHash, resolve, reject }));
  }
  const waiters = [];
  batches.set(code, waiters);
  const timer = setTimeout(() => {
    batches.delete(code);
    for (const row of waiters) row.reject(conflict());
  }, 2500);
  timer.unref();
  return () => {
    if (batches.get(code) !== waiters) return;
    clearTimeout(timer);
    batches.delete(code);
    if (waiters.length) checkWaiters(code, waiters).catch(error => {
      for (const row of waiters) row.reject(error);
    });
  };
}

module.exports = { enterCouponBurst };
