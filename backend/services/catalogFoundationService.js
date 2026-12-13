const { createHash, randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const Product = require('../models/Product');
const { CatalogProduct, CatalogVariant, CatalogOffer, LegacyCatalogLink, CatalogListing, CatalogQcDecision } = require('../models/catalogFoundation');
const { POLICY_VERSION, isRolloutCategory, isQcReference } = require('../utils/catalogQcPolicy');
const { DEFAULT_VARIANT_KEY } = require('../utils/catalogVariantOptions');
const { offerWithSkuReservation, isSellerSkuConflict } = require('../utils/catalogSellerSku');

const LEGACY_FIELDS = '_id sellerId type title description category currency price compareAtPrice isFree physical.stock physical.sku physical.variants variantListings.id status slug updatedAt +searchKeywords';
const QUERY_TIMEOUT_MS = 5000;
const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

const newIdentity = (prefix) => {
  const uuid = randomBytes(16);
  uuid.writeUIntBE(Date.now(), 0, 6);
  uuid[6] = (uuid[6] & 0x0f) | 0x70;
  uuid[8] = (uuid[8] & 0x3f) | 0x80;
  const _id = uuid.toString('hex').replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');

  let checksum = 0;
  const payload = Array.from(randomBytes(13), byte => {
    const digit = byte & 31;
    checksum = (checksum * 32 + digit) % 97;
    return alphabet[digit];
  }).join('');
  return { _id, publicId: `${prefix}-${payload.slice(0, 8)}-${payload.slice(8)}-${String(checksum).padStart(2, '0')}` };
};

const toPaise = (value) => {
  if (typeof value !== 'number') return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) return null;
  const paise = Number(match[1] + (match[2] || '').padEnd(2, '0'));
  return Number.isSafeInteger(paise) ? paise : null;
};

const planLegacyProduct = (source) => {
  if (!source) return { status: 'source_missing' };
  if (source.type !== 'physical') return { status: 'unsupported_type' };
  if (source.status !== 'draft' && source.status !== 'active') return { status: 'unsupported_status' };
  if ([source.variantListings, source.physical?.variants].some(variants =>
    variants != null && (!Array.isArray(variants) || variants.length > 0))) return { status: 'variant_mapping_required' };
  if (!mongoose.isObjectIdOrHexString(source.sellerId)) return { status: 'missing_seller' };
  if (typeof source.title !== 'string' || !source.title.trim()) return { status: 'missing_title' };
  if (!Array.isArray(source.category) || source.category.length !== 1 ||
      typeof source.category[0] !== 'string' || !source.category[0].trim()) {
    return { status: 'category_mapping_required' };
  }
  if (source.currency !== 'INR') return { status: 'unsupported_currency' };
  const sellingPricePaise = toPaise(source.price);
  const mrpPaise = source.compareAtPrice == null ? null : toPaise(source.compareAtPrice);
  if (sellingPricePaise === null || (source.isFree && sellingPricePaise !== 0) ||
      (source.compareAtPrice != null && (mrpPaise === null || mrpPaise < sellingPricePaise))) {
    return { status: 'invalid_price' };
  }
  const { stock, sku } = source.physical || {};
  if (!Number.isSafeInteger(stock) || stock < 0) return { status: 'invalid_stock' };

  const product = {
    type: source.type,
    title: source.title,
    description: source.description || '',
    legacyCategory: source.category[0],
  };
  const offer = { sellerId: source.sellerId, currency: source.currency, sellingPricePaise, mrpPaise, stock, sellerSku: sku || '' };
  const sourceFingerprint = createHash('sha256')
    .update(JSON.stringify([product, offer, source.status, source.searchKeywords || []]))
    .digest('hex');
  const publicationFingerprint = createHash('sha256')
    .update(JSON.stringify([String(source._id), sourceFingerprint, source.slug, source.updatedAt]))
    .digest('hex');
  return { status: 'eligible', product, offer, sourceFingerprint, publicationFingerprint };
};

const assessLegacyPublication = (source, plan, assessment) => {
  if (plan.status !== 'eligible') return 'mapping_blocked';
  if (source.status === 'draft') return 'draft';
  if (!isRolloutCategory(plan.product.legacyCategory)) return 'qc_policy_pending';
  if (typeof source.slug !== 'string' || !/^[a-z0-9](?:[a-z0-9-]{0,218}[a-z0-9])?$/.test(source.slug)) {
    return 'slug_mapping_required';
  }
  if (!assessment) return 'qc_assessment_required';
  if (assessment.fingerprint !== plan.publicationFingerprint || assessment.policyVersion !== POLICY_VERSION) return 'qc_assessment_stale';
  if (![assessment.assessmentId, assessment.reviewerRef, assessment.evidenceRef].every(isQcReference)) return 'qc_assessment_required';
  if (assessment.outcome === 'required') return 'mandatory_qc_required';
  return assessment.outcome === 'clear' ? 'eligible_for_carryover' : 'qc_assessment_required';
};

const rehearseListing = async (source, plan, assessment, link, session) => {
  const publication = assessLegacyPublication(source, plan, assessment);
  if (!['eligible_for_carryover', 'mandatory_qc_required'].includes(publication)) return publication;
  const eventKey = `legacy:${source._id}:${assessment.assessmentId}`;
  const auditFields = {
    scope: 'legacy', subjectId: source._id, policyVersion: POLICY_VERSION, fingerprint: plan.publicationFingerprint,
    actorRef: assessment.reviewerRef, evidenceRef: assessment.evidenceRef,
    outcome: publication === 'eligible_for_carryover' ? 'approved' : 'required',
  };
  let audit = await CatalogQcDecision.findOne({ eventKey }).session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (audit) {
    if (!Object.entries(auditFields).every(([key, value]) => String(audit[key]) === String(value))) {
      throw new Error('QC assessment ID was already recorded with different details.');
    }
    if (String(link.lastDecisionId) !== String(audit._id)) return 'qc_assessment_superseded';
  } else {
    audit = await new CatalogQcDecision({ eventKey, ...auditFields }).save({ session });
    await LegacyCatalogLink.updateOne({ _id: source._id }, { $set: { lastDecisionId: audit._id } }, { session });
  }
  if (publication === 'mandatory_qc_required') return publication;

  const listing = await CatalogListing.findOne({ offerId: link.offerId, version: 1 }).session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  if (listing) {
    return listing.approval.fingerprint === plan.publicationFingerprint ? 'already_listed' : 'listing_changed';
  }
  await new CatalogListing({
    ...newIdentity('LKL'),
    offerId: link.offerId,
    version: 1,
    slug: source.slug,
    searchKeywords: source.searchKeywords,
    approval: { source: 'legacy_active', policyVersion: POLICY_VERSION, fingerprint: plan.publicationFingerprint, decisionId: audit._id },
  }).save({ session });
  return 'listed';
};

const runCatalogTransaction = async (work) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await mongoose.connection.transaction(work, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    } catch (error) {
      if (error?.code !== 11000 || isSellerSkuConflict(error) || attempt >= 3) throw error;
    }
  }
};

const MAX_APIE_WRITES_IN_PROCESS = 32;
let apieWriteTail = Promise.resolve();
let apieWritesInProcess = 0;

// A local queue keeps requests from spinning on the shared SKU fence. MongoDB still
// enforces the fence and all transaction checks across processes and operators.
const runApieWriteTransaction = work => {
  if (apieWritesInProcess >= MAX_APIE_WRITES_IN_PROCESS) {
    throw Object.assign(new Error('Catalog writes are busy. Retry the same request shortly.'), { statusCode: 503 });
  }
  apieWritesInProcess += 1;
  const result = apieWriteTail.then(() => runCatalogTransaction(work)).finally(() => { apieWritesInProcess -= 1; });
  apieWriteTail = result.then(() => undefined, () => undefined);
  return result;
};

const rehearseLegacyProduct = (legacyId, assessment) => runCatalogTransaction(async (session) => {
  const source = await Product.findById(legacyId).select(LEGACY_FIELDS).session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  const plan = planLegacyProduct(source);
  const link = await LegacyCatalogLink.findById(legacyId).session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  if (link) {
    if (link.sourceFingerprint !== plan.sourceFingerprint) return { status: 'source_changed', publication: 'mapping_blocked' };
    return { status: 'already_imported', publication: await rehearseListing(source, plan, assessment, link, session) };
  }
  if (plan.status !== 'eligible') return { status: plan.status, publication: 'mapping_blocked' };

  const { product, variant, offer } = await createPhysicalCatalogRecords(plan.product, plan.offer, session);
  const newLink = await new LegacyCatalogLink({
    _id: legacyId,
    productId: product._id,
    variantId: variant._id,
    offerId: offer._id,
    sourceFingerprint: plan.sourceFingerprint,
  }).save({ session });
  return { status: 'imported', publication: await rehearseListing(source, plan, assessment, newLink, session) };
});

const createDefaultCatalogOffer = async (productId, offerFields, session, itemMeasurements) => {
  const variant = new CatalogVariant({ ...newIdentity('LKV'), productId, key: DEFAULT_VARIANT_KEY, itemMeasurements });
  const offer = new CatalogOffer({
    ...newIdentity('LKO'), ...offerWithSkuReservation(offerFields), productId, variantId: variant._id,
  });
  await variant.save({ session });
  await offer.save({ session });
  return { variant, offer };
};

const createPhysicalCatalogRecords = async (productFields, offerFields, session, itemMeasurements) => {
  const product = await new CatalogProduct({ ...newIdentity('LKP'), ...productFields }).save({ session });
  return { product, ...await createDefaultCatalogOffer(product._id, offerFields, session, itemMeasurements) };
};

module.exports = {
  LEGACY_FIELDS, QUERY_TIMEOUT_MS, planLegacyProduct, assessLegacyPublication, rehearseLegacyProduct,
  newIdentity, runCatalogTransaction, runApieWriteTransaction, createPhysicalCatalogRecords, createDefaultCatalogOffer,
};
