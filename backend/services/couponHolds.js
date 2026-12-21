const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const Coupon = require('../models/Coupon');
const Hold = require('../models/CouponHold');
const { reserveCoupons, conflict } = require('./couponReservations');
const { priceCheckout } = require('./checkoutPricing');
const { groupDrafts, reserveDrafts, releaseDrafts } = require('./couponDraftBatch');

const HOLD_MS = 5 * 60 * 1000;
const transaction = work => mongoose.connection.transaction(work, {
  readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' },
});

// Reduce same-process contention on a hot coupon. MongoDB remains authoritative
// across processes, restarts, competing checkouts and expiry workers.
const pendingByCode = new Map();
async function withCouponTurn(codes, work, { releasing = false } = {}) {
  const keys = [...new Set(codes)];
  const turns = keys.map(key => pendingByCode.get(key) || { count: 0 });
  // Leave headroom for already accepted buyers to release their holds during
  // a sale burst. Bound new work before it adds seconds to the same queue.
  const maxPending = releasing ? 128 : 12;
  const waitLimit = releasing ? 2500 : 180;
  const busy = () => Object.assign(conflict(), { message: 'This coupon is busy. Please retry shortly.' });
  if (turns.some(turn => turn.count >= maxPending)) throw busy();
  const start = Date.now();
  const result = Promise.all(turns.map(turn => turn.done)).then(() => {
    if (Date.now() - start > waitLimit) throw busy();
    return work();
  });
  const done = result.then(() => {}, () => {});
  turns.forEach((turn, i) => {
    turn.count++;
    turn.done = done;
    pendingByCode.set(keys[i], turn);
  });
  try {
    return await result;
  } finally {
    turns.forEach((turn, i) => {
      if (--turn.count === 0) pendingByCode.delete(keys[i]);
    });
  }
}

async function release(hold, session) {
  const result = await Hold.deleteOne({ _id: hold._id, holdId: hold.holdId }, { session });
  if (!result.deletedCount) throw conflict();
  for (const claim of hold.claims) {
    const result = await Coupon.updateOne({
      _id: claim.couponId, reservedCount: { $gt: 0 }, allocatedPaise: { $gte: claim.amountPaise },
    }, { $inc: { reservedCount: -1, allocatedPaise: -claim.amountPaise } }, { session });
    if (!result.modifiedCount) throw Object.assign(new Error('Coupon hold requires reconciliation.'),
      { code: 'HOLD_COUNTER_MISMATCH' });
  }
}

async function sweepHolds(codes) {
  const started = Date.now();
  const limit = codes ? 50 : 500;
  const expired = await Hold.find({ expiresAt: { $lte: new Date(started) },
    ...(codes && { 'claims.code': { $in: codes } }) }).select('_id holdId expiresAt').sort({ expiresAt: 1 })
    .limit(limit).lean().maxTimeMS(5000);
  let released = 0;
  let failed = 0;
  for (const row of expired) {
    try {
      const changed = await transaction(async session => {
        const hold = await Hold.findOne({ _id: row._id, holdId: row.holdId, expiresAt: { $lte: new Date() } })
          .session(session).lean().maxTimeMS(5000);
        if (!hold) return false;
        await release(hold, session);
        return true;
      });
      if (changed) released++;
    } catch (error) {
      // Roll back only the damaged draft. Database failures still stop the
      // sweep, and a buyer request must never continue on a counter mismatch.
      if (codes || error.code !== 'HOLD_COUNTER_MISMATCH') throw error;
      failed++;
    }
  }
  return { checked: expired.length, released, failed, atLimit: expired.length === limit,
    oldestOverdueMs: expired.length ? started - expired[0].expiresAt.getTime() : 0,
    durationMs: Date.now() - started };
}

const addGroup = groupDrafts(25, async (code, inputs) => {
  await sweepHolds([code]);
  return withCouponTurn([code], () => transaction(session => reserveDrafts(code, inputs, session, HOLD_MS)));
});
const removeGroup = groupDrafts(18, (code, inputs) =>
  withCouponTurn([code], () => transaction(session => releaseDrafts(code, inputs, session)), { releasing: true }));

async function applyHold(input, previousId) {
  if (!previousId && input.codes.length === 1) {
    const result = await addGroup(input.codes[0], input);
    if (!result.retrySingle) return result;
  }
  await sweepHolds(input.codes);
  return withCouponTurn(input.codes, () => transaction(async session => {
    const previous = await Hold.findById(input.buyerId).session(session).lean();
    const active = previous && previous.expiresAt > new Date();
    if (previousId && (!active || (previous.holdId !== previousId && previous.previousHoldId !== previousId))) {
      throw conflict();
    }
    if (previous) await release(previous, session);
    const priced = await priceCheckout({ ...input, session });
    // Retried requests, new codes and cart edits never restart the clock.
    const same = active && previous.quote === priced.couponQuote;
    // A response lost after changing codes can be replayed with the original
    // ID, but only the current ID may change the selection again.
    if (active && !same && previous.holdId !== previousId) throw conflict();
    const expiresAt = new Date(Math.min(active ? previous.expiresAt.getTime() : Date.now() + HOLD_MS,
      ...priced.coupons.map(coupon => coupon.validUntil.getTime())));
    if (expiresAt <= new Date()) throw conflict();
    const holdId = same ? previous.holdId : randomUUID();
    await reserveCoupons({ couponClaims: priced.claims }, session);
    await new Hold({ _id: input.buyerId, holdId, expiresAt, quote: priced.couponQuote,
      previousHoldId: same ? previous.previousHoldId : previousId,
      claims: priced.claims }).save({ session });
    return { priced, holdId, expiresAt };
  }));
}

async function removeHold(buyerId, holdId) {
  const current = await Hold.findById(buyerId).select('claims.code holdId').lean().maxTimeMS(5000);
  if (!current) return;
  if (current.holdId !== holdId) throw conflict();
  if (current.claims.length === 1) return removeGroup(current.claims[0].code, { buyerId, holdId });
  return withCouponTurn(current.claims.map(row => row.code), () => transaction(async session => {
    const hold = await Hold.findById(buyerId).session(session).lean();
    if (!hold) return;
    if (hold.holdId !== holdId) throw conflict();
    await release(hold, session);
  }), { releasing: true });
}

// Undo the draft allocation only inside the order transaction. On any failure
// the original hold remains intact. The order rechecks and books the same claims.
async function transferHold(buyerId, holdId, quote, codes, session) {
  const hold = await Hold.findById(buyerId).session(session).lean();
  if (!holdId) {
    if (hold?.claims.some(row => codes.includes(row.code))) throw conflict();
    return null;
  }
  if (!hold || hold.holdId !== holdId || hold.quote !== quote || hold.expiresAt <= new Date()) throw conflict();
  await release(hold, session);
  return hold.expiresAt;
}

module.exports = { HOLD_MS, applyHold, removeHold, transferHold, sweepHolds };
