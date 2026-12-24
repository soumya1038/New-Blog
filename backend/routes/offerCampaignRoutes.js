const router = require('express').Router();
const mongoose = require('mongoose');
const { createHash } = require('node:crypto');
const { sellerAuth, adminAuth } = require('../middleware/auth');
const { Campaign, Consent } = require('../models/OfferCampaign');
const { ModerationFlag } = require('../models/marketplaceModeration');
const Product = require('../models/Product');
const { CatalogOffer } = require('../models/catalogFoundation');
const { promotionTerms } = require('../services/catalogPromotionService');
const { discountAmount, basisPointsOf } = require('../utils/platformEventPricing');
const { fee, rate } = require('../utils/sellerPricing');
const { deliveryStates } = require('../utils/catalogPostalDirectory');
const { logError } = require('../utils/safeErrorLog');

const fail = (statusCode, message) => { throw Object.assign(new Error(message), { statusCode }); };
const stale = () => fail(409, 'Terms or product approval changed. Refresh and review them again.');
const handle = (fn, status = 200) => async (req, res) => {
  try {
    res.status(status).json({ success: true, ...await fn(req) });
  } catch (error) {
    if ([400, 403, 404, 409].includes(error.statusCode)) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    logError('[offer-campaign]', error);
    res.status(500).json({ success: false, message: 'Could not update campaigns.' });
  }
};
const validate = body => {
  const terms = promotionTerms(body, true);
  const priority = body?.priority ?? 0;
  if (!terms || !Number.isSafeInteger(priority) || priority < 0 || priority > 999 ||
      terms.minimumBasisPoints == null || terms.commissionBasisPoints == null || terms.endsAt <= new Date()) {
    fail(400, 'Check the minimum discount, commission, priority and dates.');
  }
  return { ...terms, priority };
};
const { enabled } = require('../services/offerCampaignPricing');
const summary = row => ({ billable: row.billable, _id: row._id, revision: row.revision, terms: row.terms, endedAt: row.endedAt });
const open = () => ({ endedAt: null, 'terms.endsAt': { $gt: new Date() } });
const transaction = work => mongoose.connection.transaction(work, {
  readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' },
});

router.get('/regions', sellerAuth, handle(async () => ({ regions: deliveryStates })));
router.get('/admin/events', adminAuth, handle(async () => ({
  regions: deliveryStates, billingEnabled: enabled(),
  events: await Campaign.find().select('terms revision endedAt billable').sort({ createdAt: -1 }).limit(100).lean().maxTimeMS(5000),
})));

router.post('/admin/events', adminAuth, handle(async req => {
  const { requestId } = req.body || {};
  if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) fail(400, 'Missing campaign request ID.');
  if (Boolean(req.body.billable) !== enabled()) stale();
  const terms = validate(req.body);
  // Scope the retry identity to the creating admin. The unique _id serializes duplicate invitations.
  const id = createHash('sha256').update(req.user._id + '/' + requestId).digest('hex').slice(0, 24);
  const event = await Campaign.findOneAndUpdate({ _id: id },
    { $setOnInsert: { terms, billable: enabled(), changedBy: req.user._id, createdAt: new Date(), updatedAt: new Date() } },
    { upsert: true, returnDocument: 'after', timestamps: false }).lean().maxTimeMS(5000);
  if (event.revision !== 1 || event.billable !== enabled() || !require('node:util').isDeepStrictEqual(event.terms, terms)) stale();
  return { event: summary(event) };
}, 201));

router.put('/admin/events/:id', adminAuth, handle(async req => {
  if (!mongoose.isObjectIdOrHexString(req.params.id) || !Number.isSafeInteger(req.body?.revision)) stale();
  const current = await Campaign.findOne({ _id: req.params.id, revision: req.body.revision, ...open() }).lean();
  if (!current) stale();
  const changes = req.body.end === true ? { endedAt: new Date() } : { terms: validate(req.body) };
  if (changes.terms && current.terms.startsAt <= new Date()) fail(409, 'End a running campaign before changing its terms.');
  const event = await Campaign.findOneAndUpdate({
    _id: current._id, revision: current.revision, ...open(),
    ...(changes.terms && { 'terms.startsAt': { $gt: new Date() } }),
  }, {
    $push: { history: { revision: current.revision, terms: current.terms, changedBy: current.changedBy, changedAt: current.updatedAt } },
    $set: { ...changes, changedBy: req.user._id }, $inc: { revision: 1 },
  }, { returnDocument: 'after' }).lean().maxTimeMS(5000);
  if (!event) stale();
  return { event: summary(event) };
}));

const pageSize = 100;
function readPage(value = '1') {
  if (typeof value !== 'string' || !/^[1-9]\d{0,2}$/.test(value)) fail(400, 'Invalid invitation page.');
  return Number(value);
}

async function sellerOffers(sellerId, session = null, approval, page = 1) {
  const products = await Product.find({ sellerId, qcManaged: true, status: 'active', ...(approval && { qcApproval: approval }) })
    .select('title qcApproval').sort({ _id: -1 }).skip((page - 1) * pageSize)
    .limit(pageSize + 1).session(session).lean().maxTimeMS(5000);
  const moreProducts = products.length > pageSize && page < 999;
  products.splice(pageSize);
  const flags = await ModerationFlag.find({ sellerId, outcome: 'approve', _id: { $in: products.map(p => p.qcApproval) } })
    .select('productId snapshot.identities.variants').session(session).lean().maxTimeMS(5000);
  const productMap = new Map(products.map(p => [String(p._id), p]));
  const rows = [];
  for (const flag of flags) {
    const product = productMap.get(String(flag.productId));
    if (!product || String(product.qcApproval) !== String(flag._id)) continue;
    for (const variant of flag.snapshot.identities.variants) {
      rows.push({ offerId: variant.offer._id, variantId: variant.id, title: product.title, approval: flag._id });
    }
  }
  const offers = await CatalogOffer.find({ sellerId, _id: { $in: rows.map(row => row.offerId) } })
    .select('sellingPricePaise floorPricePaise').session(session).lean().maxTimeMS(5000);
  const byId = new Map(offers.map(o => [String(o._id), o]));
  const items = rows.flatMap(row => {
    const offer = byId.get(String(row.offerId));
    return Number.isSafeInteger(offer?.floorPricePaise) ? [{ ...row, price: offer.sellingPricePaise, floor: offer.floorPricePaise }] : [];
  });
  return { items, moreProducts };
}

router.get('/invitations', sellerAuth, handle(async req => {
  const page = readPage(req.query.page);
  const productPage = readPage(req.query.productPage);
  const events = await Campaign.find(open()).select('terms revision billable').sort({ 'terms.endsAt': 1, _id: 1 })
    .skip((page - 1) * pageSize).limit(pageSize + 1).lean().maxTimeMS(5000);
  const moreEvents = events.length > pageSize && page < 999;
  events.splice(pageSize);
  const { items: offers, moreProducts } = await sellerOffers(req.user._id, null, null, productPage);
  const accepted = await Consent.find({ sellerId: req.user._id, accepted: true, eventId: { $in: events.map(e => e._id) },
    offerId: { $in: offers.map(o => o.offerId) } })
    .select('eventId revision offerId approval').lean().maxTimeMS(5000);
  return { events, offers, page, productPage, moreEvents, moreProducts, billingEnabled: enabled(),
    accepted: accepted.filter(a => events.some(e => e._id.equals(a.eventId) && e.revision === a.revision)) };
}));

// Single-unit estimate for this event alone, before coupons and buyer-specific
// costs. Acceptance recalculates it independently inside the write transaction.
function estimate(offer, terms) {
  const eventDiscountPaise = Math.min(offer.price - offer.floor, discountAmount(offer.price, terms));
  if (eventDiscountPaise <= 0 || eventDiscountPaise < basisPointsOf(offer.price, terms.minimumBasisPoints)) {
    return { eligible: false };
  }
  const merchandisePaise = offer.price - eventDiscountPaise;
  const commissionPaise = fee(eventDiscountPaise, terms.commissionBasisPoints);
  const platformPaise = fee(merchandisePaise, rate(process.env.COMMISSION_RATE || 0));
  const gatewayPaise = fee(merchandisePaise, rate(process.env.RAZORPAY_FEE_RATE || '2.36'));
  const netPaise = merchandisePaise - commissionPaise - platformPaise - gatewayPaise;
  return { eligible: netPaise >= 0, merchandisePaise, eventDiscountPaise, commissionPaise, platformPaise,
    gatewayPaise, netPaise };
}

router.post('/participation/quote', sellerAuth, handle(async req => {
  const { eventId, revision, approval, offerId } = req.body || {};
  if (!mongoose.isObjectIdOrHexString(eventId) || !mongoose.isObjectIdOrHexString(approval) ||
      !Number.isSafeInteger(revision) || typeof offerId !== 'string') stale();
  const event = await Campaign.findOne({ _id: eventId, revision, ...open() }).select('terms').lean().maxTimeMS(5000);
  const offer = (await sellerOffers(req.user._id, null, approval)).items.find(row => row.offerId === offerId);
  if (!event || !offer) stale();
  return { estimate: estimate(offer, event.terms) };
}));

router.post('/participation', sellerAuth, handle(async req => transaction(async session => {
  const sellerId = req.user._id;
  const { eventId, revision, offerId, approval, accept } = req.body || {};
  if (!mongoose.isObjectIdOrHexString(eventId) || !mongoose.isObjectIdOrHexString(approval) ||
      typeof offerId !== 'string' || !Number.isSafeInteger(revision) || typeof accept !== 'boolean') stale();
  const event = await Campaign.findOneAndUpdate({ _id: eventId, revision, ...open() },
    { $inc: { decisions: 1 } }, { session, returnDocument: 'after', timestamps: false }).lean();
  if (!event || (accept && (Boolean(event.billable) !== (req.body.billable === true) ||
      (event.billable && !enabled())))) stale();
  if (event.billable) await require('../services/offerCampaignPricing').serializeChanges(sellerId, session);
  const terms = event.terms;
  const offer = (await sellerOffers(sellerId, session, approval)).items.find(row => row.offerId === offerId);
  if (!offer) stale();
  if (accept && !estimate(offer, terms).eligible) fail(409, 'This Offer cannot meet the campaign minimum or fees.');
  if (!accept && terms.startsAt <= new Date()) fail(409, 'Participation is locked until the event ends.');
  const id = [event._id, revision, sellerId, offerId, offer.approval].join('/');
  const current = await Consent.findById(id).session(session).lean();
  if (current?.accepted === accept || (!current && !accept)) return {};
  await Consent.updateOne({ _id: id }, {
    $setOnInsert: { sellerId, eventId, revision, offerId, approval, terms, billable: !!event.billable },
    $set: { accepted: accept }, $push: { changes: { accepted: accept, at: new Date() } },
  }, { upsert: true, session });
  return {};
})));

module.exports = router;
