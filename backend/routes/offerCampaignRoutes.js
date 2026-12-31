const router = require('express').Router();
const mongoose = require('mongoose');
const { createHash } = require('node:crypto');
const { sellerAuth, adminAuth } = require('../middleware/auth');
const { Campaign, Consent } = require('../models/OfferCampaign');
const { active } = require('../services/adPreview');
const { inventoryRows, productFields } = require('../services/approvedInventory');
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
  if (!session) return transaction(tx => sellerOffers(sellerId, tx, approval, page));
  const db = mongoose.connection.db;
  const options = projection => ({ projection, session, maxTimeMS: 5000 });
  const products = await db.collection('products').find({
    ...active, sellerId, qcValidUntil: { $gt: new Date() },
    ...(approval && { qcApproval: new mongoose.Types.ObjectId(approval) }),
  }, options(productFields)).sort({ _id: -1 }).skip((page - 1) * pageSize).limit(pageSize + 1).toArray();
  const moreProducts = products.length > pageSize && page < 999;
  const rows = await inventoryRows(db, sellerId, products.slice(0, pageSize), options);
  const items = rows.filter(row => row.valid && Number.isSafeInteger(row.offer.floorPricePaise))
    .map(({ product, variantId, offer }) => ({
      offerId: offer._id, variantId, title: product.title, approval: product.qcApproval,
      price: offer.sellingPricePaise, floor: offer.floorPricePaise,
    }));
  return { items, moreProducts };
}

const groupInvitations = require('../utils/groupPendingReads')();
router.get('/invitations', sellerAuth, handle(async req => {
  const page = readPage(req.query.page);
  const productPage = readPage(req.query.productPage);
  const sellerId = req.user._id;
  return groupInvitations(JSON.stringify([String(sellerId), page, productPage]),
    () => invitations(sellerId, page, productPage));
}));

async function invitations(sellerId, page, productPage) {
  const events = await Campaign.find(open()).select('terms revision billable').sort({ 'terms.endsAt': 1, _id: 1 })
    .skip((page - 1) * pageSize).limit(pageSize + 1).lean().maxTimeMS(5000);
  const moreEvents = events.length > pageSize && page < 999;
  events.splice(pageSize);
  const { items: offers, moreProducts } = await sellerOffers(sellerId, null, null, productPage);
  const accepted = !offers.length || !events.length ? [] : await Consent.find({ sellerId, accepted: true, eventId: { $in: events.map(e => e._id) },
    offerId: { $in: offers.map(o => o.offerId) } })
    .select('eventId revision offerId approval').lean().maxTimeMS(5000);
  return { events, offers, page, productPage, moreEvents, moreProducts, billingEnabled: enabled(),
    accepted: accepted.filter(a => events.some(e => e._id.equals(a.eventId) && e.revision === a.revision) &&
      offers.some(o => o.offerId === a.offerId && o.approval.equals(a.approval))) };
}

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
  // A seller may withdraw their exact consent before the event even if stock
  // or pricing drift has since removed this Offer from new invitations.
  const approvalId = new mongoose.Types.ObjectId(approval);
  const id = [event._id, revision, sellerId, offerId, approvalId].join('/');
  const current = await Consent.findOne({ _id: id, sellerId, offerId, approval: approvalId }).session(session).lean();
  if (accept || !current) {
    const offer = (await sellerOffers(sellerId, session, approvalId)).items.find(row => row.offerId === offerId);
    if (!offer) stale();
    if (accept && !estimate(offer, terms).eligible) fail(409, 'This Offer cannot meet the campaign minimum or fees.');
  }
  if (!accept && terms.startsAt <= new Date()) fail(409, 'Participation is locked until the event ends.');
  if (current?.accepted === accept || (!current && !accept)) return {};
  await Consent.updateOne({ _id: id }, {
    $setOnInsert: { sellerId, eventId, revision, offerId, approval, terms, billable: !!event.billable },
    $set: { accepted: accept }, $push: { changes: { accepted: accept, at: new Date() } },
  }, { upsert: true, session });
  return {};
})));

module.exports = router;
