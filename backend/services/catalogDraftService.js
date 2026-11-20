const { createHash } = require('node:crypto');
const { isObjectIdOrHexString } = require('mongoose');
const { CatalogDraft, CatalogProduct, CatalogVariant, CatalogOffer, CatalogListing, CatalogQcDecision } = require('../models/catalogFoundation');
const { newIdentity, createPhysicalCatalogRecords, runCatalogTransaction, QUERY_TIMEOUT_MS } = require('./catalogFoundationService');
const { normalizeSearchKeywords } = require('../utils/productSearchKeywords');
const { POLICY_VERSION, ROLLOUT_CATEGORIES, isRolloutCategory } = require('../utils/catalogQcPolicy');

const fail = (statusCode, message) => { throw Object.assign(new Error(message), { statusCode }); };
const text = (value, label, min, max) => {
  const cleaned = typeof value === 'string' ? value.trim() : '';
  if (cleaned.length < min || cleaned.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(cleaned)) {
    fail(400, `${label} must contain ${min} to ${max} characters of text.`);
  }
  return cleaned;
};
const integer = (value, label) => {
  if (!Number.isSafeInteger(value) || value < 0) fail(400, `${label} must be a nonnegative whole number.`);
  return value;
};
const validId = (id) => {
  if (!isObjectIdOrHexString(id)) fail(400, 'Invalid draft ID.');
  return id;
};
const snapshotHash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const draftInput = (body) => {
  const sellingPricePaise = integer(body.sellingPricePaise, 'Selling price in paise');
  const mrpPaise = body.mrpPaise == null ? null : integer(body.mrpPaise, 'MRP in paise');
  if (mrpPaise !== null && mrpPaise < sellingPricePaise) fail(400, 'MRP cannot be below the selling price.');
  return {
    product: {
      type: 'physical',
      title: text(body.title, 'Title', 10, 200),
      description: text(body.description, 'Description', 50, 6000),
      legacyCategory: text(body.category, 'Category', 1, 80),
    },
    offer: {
      currency: 'INR', sellingPricePaise, mrpPaise,
      stock: integer(body.stock, 'Stock'),
      sellerSku: text(body.sellerSku, 'Seller SKU', 1, 80),
    },
    searchKeywords: normalizeSearchKeywords(body.searchKeywords),
  };
};

const loadDraft = async (id, sellerId, session = null) => {
  const filter = { _id: validId(id) };
  if (sellerId) filter.sellerId = sellerId;
  const draft = await CatalogDraft.findOne(filter).select('+searchKeywords').session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (!draft) fail(404, 'Draft not found.');
  return draft;
};

const draftView = async (draft, session = null, reviewer = false) => {
  const product = await CatalogProduct.findById(draft.productId).session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  const variant = await CatalogVariant.findById(draft.variantId).session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  const offer = await CatalogOffer.findById(draft.offerId).session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  const listing = draft.listingId
    ? await CatalogListing.findById(draft.listingId).select('publicId').session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS)
    : null;
  if (!product || !variant || !offer || (draft.listingId && !listing)) throw new Error('Catalog draft reference is missing.');
  const decision = draft.lastDecisionId && (draft.status === 'rejected' || (reviewer && draft.status === 'submitted'))
    ? await CatalogQcDecision.findById(draft.lastDecisionId).select('outcome reason').session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS)
    : null;
  return {
    id: draft.id,
    revision: draft.revision,
    status: draft.status,
    slug: draft.slug,
    lpin: product.publicId,
    lvid: variant.publicId,
    loid: offer.publicId,
    llid: listing?.publicId || null,
    title: product.title,
    description: product.description,
    category: product.legacyCategory,
    sellingPricePaise: offer.sellingPricePaise,
    mrpPaise: offer.mrpPaise,
    stock: offer.stock,
    sellerSku: offer.sellerSku,
    searchKeywords: draft.searchKeywords || [],
    rejectionReason: draft.status === 'rejected' ? decision?.reason || draft.decisions.at(-1)?.reason : undefined,
    complianceHoldReason: reviewer && decision?.outcome === 'required' ? decision.reason : undefined,
    qcPolicyPending: !isRolloutCategory(product.legacyCategory),
  };
};

const createDraft = (sellerId, body) => {
  const input = draftInput(body);
  const clientRequestId = text(body.clientRequestId, 'Client request ID', 16, 80);
  const createFingerprint = snapshotHash(input);
  return runCatalogTransaction(async (session) => {
    const existing = await CatalogDraft.findOne({ sellerId, clientRequestId }).select('+searchKeywords +createFingerprint')
      .session(session).maxTimeMS(QUERY_TIMEOUT_MS);
    if (existing) {
      if (existing.createFingerprint !== createFingerprint) fail(409, 'That request ID was used for a different draft.');
      return draftView(existing, session);
    }
    const { product, variant, offer } = await createPhysicalCatalogRecords(input.product, { ...input.offer, sellerId }, session);
    const titleSlug = input.product.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 160).replace(/^-|-$/g, '');
    const draft = new CatalogDraft({
      sellerId, clientRequestId, createFingerprint, productId: product._id, variantId: variant._id, offerId: offer._id,
      slug: `${titleSlug || 'product'}-${product.publicId.toLowerCase()}`, searchKeywords: input.searchKeywords,
    });
    await draft.save({ session });
    return draftView(draft, session);
  });
};

const requireRevision = (draft, expected) => {
  if (draft.revision !== expected) fail(409, 'This draft changed. Reload it before trying again.');
};

const editDraft = (sellerId, id, body) => {
  const revision = integer(body.revision, 'Revision');
  const input = draftInput(body);
  return runCatalogTransaction(async (session) => {
    const draft = await loadDraft(id, sellerId, session);
    requireRevision(draft, revision);
    if (!['draft', 'rejected'].includes(draft.status)) fail(409, 'Only drafts and rejected listings can be edited.');
    const product = await CatalogProduct.updateOne({ _id: draft.productId }, { $set: input.product }, { session, runValidators: true });
    const offer = await CatalogOffer.updateOne({ _id: draft.offerId, sellerId }, { $set: input.offer }, { session, runValidators: true });
    if (product.matchedCount !== 1 || offer.matchedCount !== 1) throw new Error('Catalog draft reference is missing.');
    draft.status = 'draft';
    if (input.searchKeywords !== undefined) draft.searchKeywords = input.searchKeywords;
    // Draft revision must advance even if the edit only changed the associated Product or Offer.
    draft.increment();
    await draft.save({ session });
    return draftView(draft, session);
  });
};

const submitDraft = (sellerId, id, body) => {
  const revision = integer(body.revision, 'Revision');
  return runCatalogTransaction(async (session) => {
    const draft = await loadDraft(id, sellerId, session);
    if (draft.status === 'submitted' && draft.revision === revision + 1) return draftView(draft, session);
    requireRevision(draft, revision);
    if (draft.status !== 'draft') fail(409, 'Only an editable draft can be submitted.');
    draft.status = 'submitted';
    await draft.save({ session });
    return draftView(draft, session);
  });
};

const reviewDraft = (reviewerId, id, body) => {
  const revision = integer(body.revision, 'Revision');
  const outcome = body.outcome;
  let decision;
  if (outcome === 'rejected') {
    decision = { reason: text(body.reason, 'Rejection reason', 1, 500) };
  } else if (outcome === 'required') {
    decision = { reason: text(body.reason, 'Compliance hold reason', 1, 500) };
  } else if (outcome === 'approved') {
    if (!['passed', 'not_applicable'].includes(body.compliance)) fail(400, 'Record the mandatory compliance outcome before approval.');
    decision = {
      checks: [
        { check: 'seller_store', outcome: 'passed', evidenceRef: text(body.sellerEvidence, 'Seller and store eligibility evidence', 1, 200) },
        { check: 'listing_accuracy', outcome: 'passed', evidenceRef: text(body.qualityEvidence, 'Listing quality review reference', 1, 200) },
        { check: 'product_identity', outcome: 'not_applicable', evidenceRef: 'new_catalog_product' },
        { check: 'category_compliance', outcome: body.compliance, evidenceRef: text(body.complianceEvidence, 'Compliance evidence or basis for exemption', 1, 200) },
      ],
    };
  } else fail(400, 'Review outcome must be approved, rejected or required.');

  const nextStatus = outcome === 'required' ? 'submitted' : outcome;

  return runCatalogTransaction(async (session) => {
    const draft = await loadDraft(id, null, session);
    if (String(draft.sellerId) === String(reviewerId)) fail(403, 'A seller cannot review their own listing.');
    const actorRef = String(reviewerId);
    const fingerprint = snapshotHash([draft.id, revision, POLICY_VERSION, actorRef, outcome, decision]);
    if (draft.status === nextStatus && draft.revision === revision + 1) {
      const previous = await CatalogQcDecision.findById(draft.lastDecisionId).session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
      if (previous?.fingerprint !== fingerprint) {
        fail(409, 'This revision already has a different review decision.');
      }
      return draftView(draft, session, true);
    }
    requireRevision(draft, revision);
    if (draft.status !== 'submitted') fail(409, 'Only a submitted draft can be reviewed.');
    const product = await CatalogProduct.findById(draft.productId).select('legacyCategory').session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
    if (!product) throw new Error('Catalog draft reference is missing.');
    if (!isRolloutCategory(product.legacyCategory)) fail(409, 'This category is pending QC policy approval.');

    const audit = new CatalogQcDecision({
      eventKey: `draft:${draft.id}:${revision}`, scope: 'draft', subjectId: draft._id, revision,
      policyVersion: POLICY_VERSION, actorRef, outcome, fingerprint, ...decision,
    });
    await audit.save({ session });
    if (outcome === 'approved') {
      const listing = new CatalogListing({
        ...newIdentity('LKL'), offerId: draft.offerId, version: 1, slug: draft.slug, searchKeywords: draft.searchKeywords,
        approval: { source: 'pilot_qc', policyVersion: POLICY_VERSION, fingerprint, decisionId: audit._id },
      });
      await listing.save({ session });
      draft.listingId = listing._id;
    }
    draft.lastDecisionId = audit._id;
    draft.status = nextStatus;
    await draft.save({ session });
    return draftView(draft, session, true);
  });
};

const getDraft = (sellerId, id) => runCatalogTransaction(async (session) =>
  draftView(await loadDraft(id, sellerId, session), session, sellerId === null));

const listDrafts = async (sellerId, before) => {
  const filter = sellerId ? { sellerId } : { status: 'submitted' };
  if (before !== undefined) filter._id = { $lt: validId(before) };
  const pageSize = 20;
  const rows = await CatalogDraft.find(filter).select('_id productId status').sort({ _id: -1 })
    .limit(pageSize + 1).populate({ path: 'productId', select: 'title', options: { maxTimeMS: QUERY_TIMEOUT_MS } })
    .lean().maxTimeMS(QUERY_TIMEOUT_MS);
  return {
    items: rows.slice(0, pageSize).map(row => ({ id: String(row._id), title: row.productId?.title || 'Missing product', status: row.status })),
    before: rows.length > pageSize ? String(rows[pageSize - 1]._id) : null,
    rolloutCategories: ROLLOUT_CATEGORIES,
  };
};

module.exports = { createDraft, getDraft, editDraft, submitDraft, reviewDraft, listDrafts };
