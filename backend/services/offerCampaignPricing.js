const { Campaign, Consent, SellerRevision } = require('../models/OfferCampaign');
const { bestPlatformEvent } = require('../utils/platformEventPricing');
const { minor } = require('../utils/orderReturnAmounts');

const enabled = () => process.env.OFFER_CAMPAIGNS_ENABLED === 'true' && require('./moderationListing').enabled();

// A planning invitation cannot be converted into a chargeable agreement.
// Read both records so ending an event or replacing the revision invalidates consent.
async function activeFor(filter, session, now) {
  const accepted = await Consent.find({ ...filter, billable: true, accepted: true,
    'terms.startsAt': { $lte: now }, 'terms.endsAt': { $gt: now } })
    .select('sellerId approval offerId eventId revision').session(session).lean().maxTimeMS(5000);
  if (!accepted.length) return [];
  const active = await Campaign.find({ _id: { $in: accepted.map(c => c.eventId) }, billable: true,
    endedAt: null, 'terms.startsAt': { $lte: now }, 'terms.endsAt': { $gt: now } })
    .select('revision terms').session(session).lean().maxTimeMS(5000);
  const byId = new Map(active.map(event => [String(event._id), event]));
  return accepted.flatMap(row => {
    const event = byId.get(String(row.eventId));
    if (event?.revision !== row.revision) return [];
    return [{ ...row, id: String(row.eventId), acceptedRevision: row.revision, terms: event.terms }];
  });
}

async function campaignPrices(items, lines, floors, session, now = new Date()) {
  const offers = items.filter(item => item.qcOfferId).map(item => item.qcOfferId);
  if (!offers.length || !enabled()) return [];
  const active = await activeFor({ offerId: { $in: offers } }, session, now);
  return items.map((item, i) => {
    if (!item.qcOfferId) return null;
    const events = active.filter(c => c.offerId === item.qcOfferId &&
      String(c.approval) === String(item.qcApproval) && String(c.sellerId) === String(item.sellerId));
    const winner = bestPlatformEvent({ events, now, state: item.deliveryState,
      basePaise: minor(item.price), floorPaise: floors.get(i),
      quantity: item.qty, sellerTotalPaise: lines[i].discountPaise });
    if (!winner) return null;
    const { terms } = events.find(event => event.id === winner.eventId);
    return { eventId: winner.eventId, revision: winner.revision, name: terms.name, kind: terms.kind,
      value: terms.value, priority: winner.priority, minimumBasisPoints: terms.minimumBasisPoints,
      amountPaise: winner.amountPaise, commissionBasisPoints: winner.commissionBasisPoints,
      commissionPaise: winner.commissionPaise };
  });
}

async function serializeChanges(sellerId, session) {
  if (!session?.inTransaction()) throw new Error('Campaign changes require a transaction.');
  await SellerRevision.updateOne({ _id: sellerId }, { $inc: { version: 1 } },
    { session, upsert: true }).maxTimeMS(5000);
}

async function checkPublication(product, session) {
  await serializeChanges(product.sellerId, session);
  if (!product.qcApproval) return;
  const active = await activeFor({ sellerId: product.sellerId, approval: product.qcApproval }, session, new Date());
  if (active.length) require('../utils/catalogSchemaRules').fail(409, 'An active campaign locks this listing until it ends.');
}

async function changeCoupon(coupon, write) {
  const sellerId = coupon.createdBy;
  return require('mongoose').connection.transaction(async session => {
    await serializeChanges(sellerId, session);
    const active = await activeFor({ sellerId }, session, new Date());
    if (active.length && (!coupon.applicableTypes?.length || coupon.applicableTypes.includes('physical'))) {
      const affected = await require('../models/Product').exists({
        sellerId, qcApproval: { $in: active.map(row => row.approval) },
        ...(coupon.applicableProducts?.length && { _id: { $in: coupon.applicableProducts } }),
        ...(coupon.category && { 'category.0': coupon.category }),
      }).session(session).maxTimeMS(5000);
      if (affected) throw Object.assign(new Error('An active campaign locks coupons for these products.'),
        { couponStatus: 409 });
    }
    return write(session);
  }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
}

module.exports = { enabled, campaignPrices, serializeChanges, checkPublication, changeCoupon };
