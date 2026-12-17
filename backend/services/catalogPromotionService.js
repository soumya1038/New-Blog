const { createHash } = require('node:crypto');
const { CatalogDraft, CatalogOffer, CatalogRegionalPromotion } = require('../models/catalogFoundation');
const { runCatalogTransaction, QUERY_TIMEOUT_MS } = require('./catalogFoundationService');
const { deliveryStates } = require('../utils/catalogPostalDirectory');

const campaignKey = 'platform-campaign';
const fail = (statusCode, message) => { throw Object.assign(new Error(message), { statusCode }); };
const basisPointsOf = (paise, basisPoints) => Number(BigInt(paise) * BigInt(basisPoints) / 10000n);
const discountAmount = (base, terms) => terms.kind === 'percent' ? basisPointsOf(base, terms.value) : terms.value;

const promotionTerms = (body, platform) => {
  if (body === null) return null;
  const { name, kind, value, states = [], startsAt, endsAt, minimumBasisPoints, commissionBasisPoints } = body || {};
  if (platform && (typeof name !== 'string' || !name.trim() || name.trim().length > 80 || /[\x00-\x1f\x7f]/.test(name))) {
    fail(400, 'Enter a campaign name up to 80 characters.');
  }
  if (!['percent', 'amount'].includes(kind) || !Number.isSafeInteger(value) || value < 1 || (kind === 'percent' && value > 10000)) {
    fail(400, 'Enter a valid discount in basis points or paise.');
  }
  if (!Array.isArray(states) || states.length > deliveryStates.length || states.some(state => !deliveryStates.includes(state)) ||
      new Set(states).size !== states.length) fail(400, 'Select valid promotion regions.');
  const start = typeof startsAt === 'string' && startsAt.length <= 30 ? new Date(startsAt) : null;
  const end = typeof endsAt === 'string' && endsAt.length <= 30 ? new Date(endsAt) : null;
  if (!Number.isFinite(start?.getTime()) || !Number.isFinite(end?.getTime()) || start >= end) fail(400, 'Enter a valid promotion start and end time.');
  if (minimumBasisPoints !== undefined && (!platform || !Number.isSafeInteger(minimumBasisPoints) ||
      minimumBasisPoints < 0 || minimumBasisPoints > (kind === 'percent' ? value : 10000))) fail(400, 'Enter a valid minimum campaign discount.');
  if (commissionBasisPoints !== undefined && (!platform || !Number.isSafeInteger(commissionBasisPoints) ||
      commissionBasisPoints < 0 || commissionBasisPoints > 10000)) fail(400, 'Enter a valid campaign commission.');
  return { ...(platform && { name: name.trim() }), kind, value, states: [...states].sort(),
    startsAt: start, endsAt: end, minimumBasisPoints, commissionBasisPoints };
};

const readRecord = (key, session) => CatalogRegionalPromotion.findById(key).lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
const recordView = (record) => ({
  revision: record?.revision ?? 0, terms: record?.terms ?? null, acceptedCampaignRevision: record?.acceptedCampaignRevision ?? null,
});

const writeRecord = async (id, revision, changes, session) => {
  if (!Number.isSafeInteger(revision) || revision < 0 || revision === Number.MAX_SAFE_INTEGER) fail(400, 'Send the current promotion revision.');
  const stale = () => fail(409, 'Promotion settings changed. Reload them before saving.');
  if (revision === 0) {
    try { return recordView(await new CatalogRegionalPromotion({ _id: id, revision: 1, ...changes }).save({ session })); }
    catch (error) {
      if (error.code === 11000) stale();
      throw error;
    }
  }
  const next = await CatalogRegionalPromotion.findOneAndUpdate({ _id: id, revision }, { $set: changes, $inc: { revision: 1 } },
    { new: true, runValidators: true, session }).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  if (!next) stale();
  return recordView(next);
};

const ownedOffer = async (sellerId, publicId, session, changingPromotion = false) => {
  const offer = await CatalogOffer.findOne({ publicId, sellerId }).select('sellingPricePaise floorPricePaise')
    .lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (!offer) fail(404, 'Choose an approved Offer in your store.');
  const filter = { offerId: offer._id, sellerId, listingId: { $ne: null }, publicationHoldDecisionId: null };
  const draft = changingPromotion
    // Join and discount writes must conflict with a concurrent price revision or publication hold.
    ? await CatalogDraft.findOneAndUpdate(filter, { $inc: { checkoutWriteVersion: 1 } },
      { session, timestamps: false, projection: { _id: 1 } }).lean().maxTimeMS(QUERY_TIMEOUT_MS)
    : await CatalogDraft.exists(filter).session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (!draft) fail(404, 'Choose an approved Offer in your store.');
  return offer;
};

const floorRoom = (offer) => {
  const { sellingPricePaise, floorPricePaise } = offer;
  if (!Number.isSafeInteger(floorPricePaise) || floorPricePaise < 0 || floorPricePaise > sellingPricePaise) return null;
  return sellingPricePaise - floorPricePaise;
};

const readCampaign = async () => recordView(await readRecord(campaignKey, null));
const saveCampaign = (body) => runCatalogTransaction(session =>
  writeRecord(campaignKey, body.revision, { terms: promotionTerms(body.terms, true) }, session));

const readOfferPromotion = (sellerId, publicId) => runCatalogTransaction(async session => {
  const offer = await ownedOffer(sellerId, publicId, session);
  const records = await readRecords(offer._id, session);
  return { promotion: recordView(records.seller), campaign: recordView(records.campaign) };
});

const saveSellerDiscount = (sellerId, publicId, body) => runCatalogTransaction(async session => {
  const offer = await ownedOffer(sellerId, publicId, session, true);
  await requireOfferPromotionUnlocked(offer._id, session);
  const terms = promotionTerms(body.terms, false);
  if (terms && (floorRoom(offer) === null || discountAmount(offer.sellingPricePaise, terms) > floorRoom(offer))) {
    fail(409, 'Set an approved floor and keep the seller discount within it.');
  }
  return writeRecord(offer._id, body.revision, { terms }, session);
});

const saveParticipation = (sellerId, publicId, body) => runCatalogTransaction(async session => {
  const offer = await ownedOffer(sellerId, publicId, session, true);
  const { campaignRevision } = body;
  if (campaignRevision === null) {
    await requireOfferPromotionUnlocked(offer._id, session);
  } else {
    const { campaign, seller } = await readRecords(offer._id, session);
    if (!campaign?.terms || campaign.revision !== campaignRevision || campaign.terms.endsAt <= new Date()) {
      fail(409, 'Reload and review the current campaign terms before joining.');
    }
    if (seller?.acceptedCampaignRevision === campaignRevision && seller.revision === body.revision) return recordView(seller);
    const room = floorRoom(offer);
    if (room === null || Math.min(room, discountAmount(offer.sellingPricePaise, campaign.terms)) <
      basisPointsOf(offer.sellingPricePaise, campaign.terms.minimumBasisPoints || 0)) {
      fail(409, 'This Offer’s approved floor does not allow the campaign’s minimum discount.');
    }
  }
  return writeRecord(offer._id, body.revision, { acceptedCampaignRevision: campaignRevision }, session);
});

const readRecords = async (offerId, session) => {
  const records = await CatalogRegionalPromotion.find({ _id: { $in: [offerId, campaignKey] } }).lean()
    .session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  return { seller: records.find(row => row._id === offerId), campaign: records.find(row => row._id === campaignKey) };
};

const active = (terms, now) => terms && terms.startsAt <= now && now < terms.endsAt;
const eligible = (terms, now, state) => active(terms, now) && (!terms.states.length || terms.states.includes(state));

const readOfferCampaignLock = async (offerId, session) => {
  const { seller, campaign } = await readRecords(offerId, session);
  return campaign && seller?.acceptedCampaignRevision === campaign.revision && active(campaign.terms, new Date())
    ? campaign.terms.endsAt : null;
};

const requireOfferPromotionUnlocked = async (offerId, session) => {
  if (await readOfferCampaignLock(offerId, session)) {
    fail(409, 'This Offer is in an active platform sale. You can change its terms after the sale ends.');
  }
};

const readPromotionPricing = async ({ offer, listing, checkoutFloorPricePaise }, destinationRegion, quantity, session) => {
  const baseUnitPricePaise = offer.sellingPricePaise;
  const room = floorRoom({ sellingPricePaise: baseUnitPricePaise, floorPricePaise: checkoutFloorPricePaise });
  const discountBreakdown = [];
  let unitPricePaise = baseUnitPricePaise;
  let campaignCommissionBasisPoints;
  if (destinationRegion?.state && room !== null) {
    const { seller, campaign } = await readRecords(listing.offerId, session);
    const { state } = destinationRegion;
    const now = new Date();
    const requestedSellerAmount = eligible(seller?.terms, now, state) ? discountAmount(baseUnitPricePaise, seller.terms) : 0;
    const sellerAmount = requestedSellerAmount <= room ? requestedSellerAmount : 0;
    if (sellerAmount) discountBreakdown.push({ source: 'sellerCoupon', unitDiscountPaise: sellerAmount, revision: seller.revision });
    if (campaign && seller?.acceptedCampaignRevision === campaign.revision && eligible(campaign.terms, now, state)) {
      const eventTarget = discountAmount(baseUnitPricePaise, campaign.terms);
      const remaining = campaign.terms.kind === 'percent' ? Math.max(0, eventTarget - sellerAmount) : eventTarget;
      const platformAmount = Math.min(remaining, room - sellerAmount);
      const minimum = basisPointsOf(baseUnitPricePaise, campaign.terms.minimumBasisPoints || 0);
      if (platformAmount > 0 && sellerAmount + platformAmount >= minimum) {
        discountBreakdown.push({ source: 'platformEvent', unitDiscountPaise: platformAmount, revision: campaign.revision });
        campaignCommissionBasisPoints = campaign.terms.commissionBasisPoints || undefined;
      }
    }
    unitPricePaise -= discountBreakdown.reduce((sum, row) => sum + row.unitDiscountPaise, 0);
  }
  const fingerprint = createHash('sha256').update(JSON.stringify([
    listing._id, destinationRegion?.state, quantity, baseUnitPricePaise, unitPricePaise, discountBreakdown,
    ...(destinationRegion?.addressFingerprint ? [destinationRegion.addressFingerprint] : []),
    ...(campaignCommissionBasisPoints ? [['commission', campaignCommissionBasisPoints]] : []),
  ])).digest('hex');
  return { baseUnitPricePaise, unitPricePaise, discountBreakdown, fingerprint, campaignCommissionBasisPoints };
};

const discountView = (rows) => rows.map(({ source, unitDiscountPaise }) => ({ source, unitDiscountPaise }));

const quoteView = ({ baseUnitPricePaise, unitPricePaise, discountBreakdown, fingerprint }) => ({
  baseUnitPricePaise, unitPricePaise, fingerprint,
  discountBreakdown: discountView(discountBreakdown),
});

const readPromotionPreview = async (offerId, offer, session) => {
  const room = floorRoom(offer);
  if (room === null) return {};
  const { seller, campaign } = await readRecords(offerId, session);
  const now = new Date();
  return {
    ...(active(seller?.terms, now) && discountAmount(offer.sellingPricePaise, seller.terms) <= room && {
      sellerPromotion: { kind: seller.terms.kind, value: seller.terms.value, states: seller.terms.states },
    }),
    ...(campaign && seller?.acceptedCampaignRevision === campaign.revision && active(campaign.terms, now) &&
      Math.min(room, discountAmount(offer.sellingPricePaise, campaign.terms)) >= basisPointsOf(offer.sellingPricePaise, campaign.terms.minimumBasisPoints || 0) && {
      platformPromotion: { name: campaign.terms.name, kind: campaign.terms.kind, value: campaign.terms.value, states: campaign.terms.states },
    }),
  };
};

module.exports = { readCampaign, saveCampaign, readOfferPromotion, saveSellerDiscount, saveParticipation,
  readOfferCampaignLock, requireOfferPromotionUnlocked,
  readPromotionPricing, readPromotionPreview, quoteView, discountView };
