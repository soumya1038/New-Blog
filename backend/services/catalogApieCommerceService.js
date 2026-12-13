const User = require('../models/User');
const { CatalogDraft, CatalogListing, CatalogOffer, CatalogProduct, CatalogQcDecision, CatalogVariant } = require('../models/catalogFoundation');
const { QUERY_TIMEOUT_MS, runCatalogTransaction } = require('./catalogFoundationService');
const { apieDraftRules } = require('./catalogDraftService');
const { query, submittedCompilation } = require('./catalogApieDraftService');
const { verifiedPrivateApproval } = require('./catalogApieWorkspaceService');
const { activeSchema, touchSchemaFence } = require('./catalogSchemaRegistryService');
const { fail, hostTemplate } = require('../utils/catalogSchemaRules');
const { OFFER_PINCODE } = require('../utils/catalogQcPolicy');

const PAGE_SIZE = 8;
const approvedDraft = { status: 'approved', apieSchemaId: { $type: 'objectId' }, publicationHoldDecisionId: null };
const listingIdPattern = /^LKL-[0-9A-HJKMNP-TV-Z]{8}-[0-9A-HJKMNP-TV-Z]{5}-\d{2}$/;
const unavailable = () => fail(404, 'This listing is unavailable.');
const validId = id => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id);
const same = (left, right) => (left ?? null) === (right ?? null);

async function readApprovedProduct(draft, session, readActiveSchema) {
  const compiled = await submittedCompilation(draft, session);
  const { listings, expiresAt } = await verifiedPrivateApproval(draft, compiled, session, readActiveSchema);
  const { categoryKey, resolvedFacts, listing } = compiled.result.snapshot;
  const { label: category, axes } = hostTemplate(categoryKey);
  const facts = resolvedFacts.filter(fact => !fact.variantId);
  const title = facts.find(fact => fact.field === 'title')?.value;
  const description = facts.find(fact => fact.field === 'description')?.value;
  const product = await query(CatalogProduct.findOne({ _id: draft.productId, apieManaged: true, type: 'physical' }).select('publicId'), session);
  const seller = await query(User.findOne({ _id: draft.sellerId, isSeller: true, isActive: true, isVerified: true,
    isGuest: { $ne: true }, suspendedUntil: { $not: { $gt: new Date() } } }).select('name username'), session);
  if (!product || !seller || typeof title !== 'string' || typeof description !== 'string') unavailable();

  const reviewed = listing.offers;
  const offers = await query(CatalogOffer.find({ _id: { $in: reviewed.map(row => row.offerId) },
    productId: draft.productId, sellerId: draft.sellerId }), session);
  const variants = await query(CatalogVariant.find({ _id: { $in: reviewed.map(row => row.variantId) },
    productId: draft.productId }).select('publicId'), session);
  const selections = new Map();
  for (const terms of reviewed) {
    const row = offers.find(offer => offer._id === terms.offerId);
    const variant = variants.find(item => item._id === terms.variantId);
    const approved = listings.find(item => item.offerId === terms.offerId);
    if (!row || !variant || row.variantId !== variant._id || row.currency !== 'INR' || terms.currency !== row.currency ||
      !same(row.sellingPricePaise, terms.sellingPricePaise) || !same(row.mrpPaise, terms.mrpPaise) ||
      !same(row.floorPricePaise, terms.floorPricePaise) || !same(row.returnWindowDays, terms.returnWindowDays) ||
      !Number.isSafeInteger(row.stock) || row.stock < 0) continue;
    const delivery = listing.delivery;
    const canDeliver = delivery?.dispatchCountryCode === 'IN' && delivery.scope === 'domestic_only' &&
      listing.packageContents?.kind === 'single' && delivery.method === 'seller_managed' && OFFER_PINCODE.test(delivery.dispatchPincode) && delivery.destinationPincodes?.length;
    const offer = {
      listingId: approved.publicId, offerId: row.publicId, variantId: variant.publicId, options: terms.options,
      customOptionLabels: axes.map(({ key, label }) => ({ key, label })),
      currency: row.currency, sellingPricePaise: row.sellingPricePaise, mrpPaise: row.mrpPaise,
      returnWindowDays: row.returnWindowDays, inStock: row.stock > 0, availableQuantity: row.stock,
      checkoutAvailable: Boolean(canDeliver),
      photos: (approved.photoDetails || []).map(({ photoId, alt }) => ({ id: String(photoId), alt })),
    };
    selections.set(approved.publicId, { listing: approved, offer,
      checkoutCoverage: canDeliver ? delivery : undefined,
      checkoutFloorPricePaise: terms.floorPricePaise });
  }
  const assertCurrent = () => { if (expiresAt && expiresAt <= new Date()) unavailable(); };
  assertCurrent();
  const preview = { title, description, categoryKey, category, productId: product.publicId, sellerName: seller.name || seller.username,
    offers: [...selections.values()].map(({ offer }) => offer) };
  return { selections, preview, assertCurrent, snapshotHash: compiled.snapshotHash };
}

async function resolveBuyerOffer(listingId, session) {
  if (typeof listingId !== 'string' || !listingIdPattern.test(listingId)) unavailable();
  const requested = await query(CatalogListing.findOne({ publicId: listingId, 'approval.source': 'apie_private' })
    .select('approval'), session);
  if (!requested?.approval?.decisionId) unavailable();
  const decision = await query(CatalogQcDecision.findById(requested.approval.decisionId).select('subjectId'), session);
  if (!decision) unavailable();
  const draft = await query(CatalogDraft.findOne({ ...approvedDraft, _id: decision.subjectId,
    listingIds: requested._id, lastDecisionId: requested.approval.decisionId }), session);
  if (!draft) unavailable();
  const result = await readApprovedProduct(draft, session);
  const selected = result.selections.get(listingId);
  if (!selected) unavailable();
  return { ...selected, draft, preview: { ...result.preview, listingId }, snapshotHash: result.snapshotHash,
    assertCurrent: result.assertCurrent };
}

async function fence({ draft, preview, listing, assertCurrent }, session) {
  // Governance activation, retirement and evidence changes write this same category fence.
  await touchSchemaFence(preview.categoryKey, session);
  const claimed = await CatalogDraft.updateOne({ _id: draft._id, revision: draft.revision, ...approvedDraft,
    listingIds: listing._id, lastDecisionId: listing.approval.decisionId },
    { $inc: { checkoutWriteVersion: 1 } }, { session, timestamps: false }).maxTimeMS(QUERY_TIMEOUT_MS);
  if (claimed.matchedCount !== 1) fail(409, 'This Offer is no longer available.');
  try { assertCurrent(); } catch (error) {
    if (error.statusCode === 404) fail(409, 'This Offer is no longer available.');
    throw error;
  }
}

const details = listingId => runCatalogTransaction(async session => (await resolveBuyerOffer(listingId, session)).preview);

const discover = cursor => {
  if (cursor !== undefined && !validId(cursor)) fail(400, 'Invalid catalog cursor.');
  return runCatalogTransaction(async session => {
    const rows = await query(CatalogDraft.find({ ...approvedDraft, ...(cursor && { _id: { $lt: cursor } }) })
      .sort({ _id: -1 }).hint('catalog_apie_commerce_discovery').limit(PAGE_SIZE + 1), session);
    // Candidates in one page share a MongoDB snapshot. Evidence is still evaluated per listing.
    const schemas = new Map();
    const readActiveSchema = async categoryKey => {
      if (!schemas.has(categoryKey)) schemas.set(categoryKey, await activeSchema(categoryKey, session));
      return schemas.get(categoryKey);
    };
    const items = [];
    for (const draft of rows.slice(0, PAGE_SIZE)) {
      try {
        const { preview } = await readApprovedProduct(draft, session, readActiveSchema);
        const first = preview.offers.find(offer => offer.checkoutAvailable && offer.inStock) || preview.offers[0];
        if (first) items.push({ title: preview.title, categoryKey: preview.categoryKey, sellerName: preview.sellerName,
          listingId: first.listingId, unitPricePaise: first.sellingPricePaise, photo: first.photos[0] });
      } catch (error) {
        if (![404, 409].includes(error.statusCode)) throw error;
      }
    }
    return { items, nextCursor: rows.length > PAGE_SIZE ? String(rows[PAGE_SIZE - 1]._id) : null };
  });
};

const photo = (listingId, id) => runCatalogTransaction(async session => {
  if (!validId(id)) unavailable();
  const { offer, draft } = await resolveBuyerOffer(listingId, session);
  if (!offer.photos.some(item => item.id === id)) unavailable();
  return apieDraftRules.readDraftPhoto(draft, id, session);
});

module.exports = { resolveBuyerOffer, fence, details, discover, photo };
