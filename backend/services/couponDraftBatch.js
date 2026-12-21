const Coupon = require('../models/Coupon');
const Hold = require('../models/CouponHold');
const Order = require('../models/Order');
const { randomUUID } = require('node:crypto');
const { priceCheckout } = require('./checkoutPricing');
const { conflict, reserveCoupons } = require('./couponReservations');

// Only group requests with the same operation and coupon. Results are delivered
// after commit. No state from a failed transaction is reused by MongoDB retries.
function groupDrafts(waitMs, run) {
  const groups = new Map();
  return (code, input) => new Promise((resolve, reject) => {
    const size = input.items?.length || 1;
    let group = groups.get(code);
    if (!group || group.rows.length >= 32 || group.lines + size > 100) {
      group = { rows: [], lines: 0 };
      groups.set(code, group);
      setTimeout(async () => {
        if (groups.get(code) === group) groups.delete(code);
        try {
          const results = await run(code, group.rows.map(row => row.input));
          group.rows.forEach((row, index) => {
            const result = results[index];
            if (result.error) row.reject(result.error);
            else row.resolve(result);
          });
        } catch (error) {
          group.rows.forEach(row => row.reject(error));
        }
      }, waitMs);
    }
    group.lines += size;
    group.rows.push({ input, resolve, reject });
  });
}

async function reserveDrafts(code, inputs, session, duration) {
  const coupon = await Coupon.findOne({ code }).session(session).lean().maxTimeMS(5000);
  if (!coupon) throw Object.assign(new Error('Invalid coupon.'), { couponStatus: 400 });
  // Aggregation pipelines don't cast buyer IDs like Mongoose find queries.
  const buyers = inputs.map(row => Order.schema.path('buyerId').cast(row.buyerId));
  const existing = await Hold.find({ _id: { $in: buyers } }).select('_id').session(session).lean().maxTimeMS(5000);
  const seen = new Set(existing.map(row => String(row._id)));
  const counts = await Order.aggregate([
    { $match: { buyerId: { $in: buyers }, 'couponClaims.couponId': coupon._id, couponReleasedAt: null } },
    { $group: { _id: '$buyerId', count: { $sum: 1 } } },
  ]).session(session).option({ maxTimeMS: 5000 });
  const uses = new Map(counts.map(row => [String(row._id), row.count]));
  const drafts = [];
  const results = [];
  let total = 0;
  const expiresAt = new Date(Math.min(Date.now() + duration, coupon.validUntil.getTime()));
  for (const input of inputs) {
    const buyer = String(input.buyerId);
    if (seen.has(buyer)) {
      // Existing drafts and same-buyer retries require the ordinary ID and quote checks.
      results.push({ retrySingle: true });
      continue;
    }
    seen.add(buyer);
    let priced;
    try {
      priced = await priceCheckout({ ...input, session }, { coupon, priorUses: uses.get(buyer) || 0 });
    } catch (error) {
      if (!error.couponStatus) throw error;
      results.push({ error });
      continue;
    }
    const holdId = randomUUID();
    const amount = priced.claims[0].amountPaise;
    drafts.push({ _id: input.buyerId, holdId, expiresAt, quote: priced.couponQuote, claims: priced.claims });
    results.push({ priced, holdId, expiresAt });
    // Each next buyer sees remaining capacity, including earlier rows in this batch.
    coupon.reservedCount = (coupon.reservedCount ?? 0) + 1;
    coupon.allocatedPaise = (coupon.allocatedPaise ?? 0) + amount;
    total += amount;
  }
  if (drafts.length) {
    if (expiresAt <= new Date()) throw conflict();
    await reserveCoupons({ couponClaims: [{ couponId: coupon._id, amountPaise: total }] }, session, drafts.length);
    await Hold.insertMany(drafts, { session, ordered: true });
  }
  return results;
}

async function releaseDrafts(code, inputs, session) {
  const rows = await Hold.find({ _id: { $in: inputs.map(input => input.buyerId) } })
    .session(session).lean().maxTimeMS(5000);
  const byBuyer = new Map(rows.map(row => [String(row._id), row]));
  const matches = new Map();
  const results = inputs.map(({ buyerId, holdId }) => {
    const row = byBuyer.get(String(buyerId));
    if (!row) return {};
    if (row.holdId !== holdId || row.claims.length !== 1 || row.claims[0].code !== code) return { error: conflict() };
    matches.set(String(buyerId), row);
    return {};
  });
  if (!matches.size) return results;
  const drafts = [...matches.values()];
  const couponId = drafts[0].claims[0].couponId;
  let amount = 0;
  for (const row of drafts) {
    const [claim] = row.claims;
    if (String(claim.couponId) !== String(couponId) || !Number.isSafeInteger(claim.amountPaise) || claim.amountPaise < 1) {
      throw new Error('Coupon release needs reconciliation.');
    }
    amount += claim.amountPaise;
  }
  if (!Number.isSafeInteger(amount)) throw new Error('Invalid coupon release amount.');
  const removed = await Hold.deleteMany({ _id: { $in: drafts.map(row => row._id) } }, { session });
  if (removed.deletedCount !== drafts.length) throw conflict();
  const result = await Coupon.updateOne({ _id: couponId, reservedCount: { $gte: drafts.length },
    allocatedPaise: { $gte: amount } }, { $inc: { reservedCount: -drafts.length, allocatedPaise: -amount } }, { session });
  if (!result.modifiedCount) throw new Error('Coupon release needs reconciliation.');
  return results;
}

module.exports = { groupDrafts, reserveDrafts, releaseDrafts };
