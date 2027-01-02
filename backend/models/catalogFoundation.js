const { Schema, model } = require('mongoose');
const { DELIVERY_SCOPES, DELIVERY_METHODS, MAX_OFFER_PINCODES, OFFER_PINCODE, PACKAGE_KINDS,
  MAX_BUNDLE_COMPONENTS, MAX_CATALOG_PHOTOS, EVIDENCE_FIELDS, MIN_RETURN_WINDOW_DAYS } = require('../utils/catalogQcPolicy');
const { ORIGIN_SOURCE_TYPES, CONTENTS_SOURCE_TYPES } = require('../utils/catalogPhysicalVerification');
const { categoryAttributeTemplates, physicalTemplates } = require('../utils/catalogCategoryAttributes');
const { categoryVariantOptions, MAX_CUSTOM_OPTION_NAME_LENGTH, customOptionKeyPattern, isCustomOptionKey, MAX_VARIANT_AXES, MAX_VARIANT_COMBINATIONS, MAX_OPTION_LENGTH } = require('../utils/catalogVariantOptions');
const { measurementKeys, validMeasurement } = require('../utils/catalogMeasurements');
const { SELLER_SKU_INDEX } = require('../utils/catalogSellerSku');
const { deliveryStates } = require('../utils/catalogPostalDirectory');

const options = { timestamps: true, autoCreate: false, autoIndex: false };
const objectId = Schema.Types.ObjectId;
const ref = (name) => ({ type: String, ref: name, required: true, immutable: true });
const nonnegativeInteger = { type: Number, min: 0, validate: Number.isSafeInteger };
const optionalPaise = { ...nonnegativeInteger, validate: value => value === null || Number.isSafeInteger(value), default: null };
const optionalFloor = { ...optionalPaise, default: undefined };
const returnWindowDays = { ...nonnegativeInteger, min: MIN_RETURN_WINDOW_DAYS };
const identity = () => ({
  _id: { type: String, required: true },
  publicId: { type: String, required: true, unique: true, immutable: true },
});
const physicalOrigin = new Schema({
  countryCode: { type: String, match: /^[A-Z]{2}$/ },
  importedStock: Boolean,
}, { _id: false });
const physicalDelivery = new Schema({
  dispatchCountryCode: { type: String, match: /^[A-Z]{2}$/ },
  scope: { type: String, enum: [...DELIVERY_SCOPES, null] },
  method: { type: String, enum: DELIVERY_METHODS },
  dispatchPincode: { type: String, match: OFFER_PINCODE },
  destinationPincodes: { type: [{ type: String, match: OFFER_PINCODE }], default: undefined,
    validate: values => values.length <= MAX_OFFER_PINCODES && new Set(values).size === values.length },
  sellingStates: { type: [{ type: String, enum: deliveryStates }], default: undefined,
    validate: values => values.length <= deliveryStates.length && new Set(values).size === values.length },
}, { _id: false });
const verifiedPhysicalDelivery = physicalDelivery.clone().add({ partnerDirect: { type: Boolean, validate: value => value === true } });
const bundleComponent = new Schema({
  name: { type: String, maxlength: 120 },
  category: { type: String, maxlength: 80 },
  quantity: { type: Number, min: 1, validate: value => value === null || Number.isSafeInteger(value) },
  countryCode: { type: String, match: /^[A-Z]{2}$/ },
  importedStock: Boolean,
}, { _id: false });
const physicalPackage = new Schema({
  kind: { type: String, enum: [...PACKAGE_KINDS, null] },
  components: {
    type: [bundleComponent],
    default: undefined,
    validate: components => components.length <= MAX_BUNDLE_COMPONENTS,
  },
}, { _id: false });
const templateKey = { type: String, enum: Object.keys(physicalTemplates) };
const templateFields = [...Object.values(physicalTemplates).flatMap(template => template.fields), ...Object.values(categoryAttributeTemplates).flat()];
const categoryAttributesSchema = new Schema(Object.fromEntries(templateFields.map(field => [
  field.key, field.type === 'number'
    ? { type: Number, min: field.min, max: field.max, validate: Number.isSafeInteger }
    : field.type === 'boolean' ? Boolean
    : field.type === 'enum' ? { type: String, enum: field.values }
    : { type: String, minlength: 1, maxlength: field.maxLength },
])), { _id: false });
const optionFields = [...Object.values(categoryVariantOptions).flat(), ...Object.values(physicalTemplates).flatMap(template => template.axes)];
const customOptionValue = new Schema({
  key: { type: String, required: true, match: customOptionKeyPattern },
  value: { type: String, required: true, maxlength: MAX_OPTION_LENGTH },
}, { _id: false });
const customOptionLabel = new Schema({
  key: { type: String, required: true, match: customOptionKeyPattern },
  label: { type: String, required: true, maxlength: MAX_CUSTOM_OPTION_NAME_LENGTH },
}, { _id: false });
const builtInAxisKeys = new Set(optionFields.map(({ key }) => key));
const variantOptions = new Schema({
  ...Object.fromEntries(optionFields.map(({ key, type }) => [
    key, type === 'number' ? nonnegativeInteger : { type: String, maxlength: MAX_OPTION_LENGTH },
  ])),
  custom: { type: [customOptionValue], default: undefined, validate: rows => rows.length <= MAX_VARIANT_AXES },
}, { _id: false });
const variantAxis = new Schema({
  key: { type: String, required: true, validate: key => builtInAxisKeys.has(key) || isCustomOptionKey(key) },
  label: { type: String, maxlength: MAX_CUSTOM_OPTION_NAME_LENGTH, required() { return isCustomOptionKey(this.key); } },
  values: { type: [Schema.Types.Mixed], required: true, validate: values => values.length > 0 && values.length <= MAX_VARIANT_COMBINATIONS },
}, { _id: false });
const measurementSchema = new Schema(Object.fromEntries(measurementKeys.map(key => [
  key, { type: Number, min: 1, validate: validMeasurement },
])), { _id: false });
const reviewedMeasurements = { itemMeasurements: measurementSchema, packageMeasurements: measurementSchema };
const reviewedOffer = new Schema({
  ...reviewedMeasurements,
  offerId: { type: String, required: true },
  variantId: { type: String, required: true },
  key: { type: String, required: true },
  options: { type: variantOptions, required: true },
  customOptionLabels: { type: [customOptionLabel], default: undefined, validate: rows => rows.length <= MAX_VARIANT_AXES },
  sellerSku: { type: String, required: true, maxlength: 80 },
  sellingPricePaise: { ...nonnegativeInteger, required: true },
  mrpPaise: optionalPaise,
  floorPricePaise: optionalFloor,
  stock: { ...nonnegativeInteger, required: true },
  returnWindowDays: { ...returnWindowDays, required: true },
}, { _id: false });
const variantOfferSnapshot = { type: [reviewedOffer], default: undefined, validate: rows => rows.length <= MAX_VARIANT_COMBINATIONS };
const photoDetails = { type: [new Schema({
  photoId: { type: objectId, required: true },
  alt: { type: String, required: true, maxlength: 240 },
  variantKeys: { type: [String], default: undefined },
}, { _id: false })], default: undefined, validate: rows => rows.length <= MAX_CATALOG_PHOTOS };

const variantGalleries = { type: [new Schema({
  variantKey: { type: String, required: true },
  photoIds: { type: [objectId], required: true, validate: ids => ids.length <= MAX_CATALOG_PHOTOS },
}, { _id: false })], default: undefined, validate: rows => rows.length <= MAX_VARIANT_COMBINATIONS };

const product = new Schema({
  ...identity(),
  type: { type: String, enum: ['physical'], required: true },
  apieManaged: { type: Boolean, immutable: true },
  title: { type: String, required() { return this.apieManaged !== true; } },
  description: String,
  legacyCategory: { type: String, required: true },
  templateKey,
  categoryAttributes: categoryAttributesSchema,
}, options);

const variant = new Schema({
  ...identity(),
  productId: ref('CatalogProduct'),
  key: { type: String, required: true, immutable: true },
  optionValues: { type: variantOptions, immutable: true },
  itemMeasurements: measurementSchema,
}, options);
variant.index({ productId: 1, key: 1 }, { unique: true });

const offer = new Schema({
  ...identity(),
  productId: ref('CatalogProduct'),
  variantId: ref('CatalogVariant'),
  sellerId: { type: objectId, ref: 'User', required: true, immutable: true },
  currency: { type: String, enum: ['INR'], required: true },
  sellingPricePaise: { ...nonnegativeInteger, required: true },
  mrpPaise: optionalPaise,
  floorPricePaise: optionalFloor,
  stock: { ...nonnegativeInteger, required: true },
  sellerSku: String,
  sellerSkuKey: { type: String, select: false },
  returnWindowDays,
  packageMeasurements: measurementSchema,
}, options);
offer.index({ sellerId: 1, productId: 1, variantId: 1 }, { unique: true });
offer.index({ sellerId: 1, sellerSkuKey: 1 }, {
  name: SELLER_SKU_INDEX, unique: true, partialFilterExpression: { sellerSkuKey: { $type: 'string' } },
});

const legacyLink = new Schema({
  _id: { type: objectId, ref: 'Product', required: true },
  productId: ref('CatalogProduct'),
  variantId: ref('CatalogVariant'),
  offerId: ref('CatalogOffer'),
  sourceFingerprint: { type: String, required: true, immutable: true },
  lastDecisionId: { type: objectId, ref: 'CatalogQcDecision' },
}, options);

legacyLink.index({ offerId: 1 }, { name: 'catalog_apie_reclaim_legacy_offer' });
legacyLink.index({ productId: 1 }, { name: 'catalog_apie_reclaim_legacy_product' });

const listing = new Schema({
  ...identity(),
  offerId: ref('CatalogOffer'),
  version: { type: Number, required: true, min: 1, immutable: true },
  slug: { type: String, required: true, immutable: true },
  searchKeywords: { type: [String], default: undefined, select: false, immutable: true },
  photoIds: { type: [{ type: objectId, ref: 'CatalogPhoto' }], default: undefined, immutable: true },
  photoDetails: { ...photoDetails, immutable: true },
  origin: { type: physicalOrigin, immutable: true },
  delivery: { type: physicalDelivery, immutable: true },
  verifiedDelivery: { type: verifiedPhysicalDelivery, immutable: true },
  packageContents: { type: physicalPackage, immutable: true },
  approval: {
    source: { type: String, enum: ['legacy_active', 'pilot_qc', 'apie_private', 'marketplace_qc'], required: true, immutable: true },
    policyVersion: { type: String, required: true, immutable: true },
    fingerprint: { type: String, required: true, immutable: true },
    decisionId: { type: objectId, ref: 'CatalogQcDecision', immutable: true },
  },
}, options);
listing.index({ offerId: 1, version: 1 }, { unique: true });

const offerRevision = new Schema({
  sellingPricePaise: { ...nonnegativeInteger, required: true },
  mrpPaise: optionalPaise,
  floorPricePaise: optionalFloor,
  stock: { ...nonnegativeInteger, required: true },
  baseStock: { ...nonnegativeInteger, required: true },
  returnWindowDays: { ...returnWindowDays, required: true },
}, { _id: false });

const draft = new Schema({
  sellerId: { type: objectId, ref: 'User', required: true, immutable: true },
  clientRequestId: { type: String, required: true, immutable: true },
  createFingerprint: { type: String, required: true, immutable: true, select: false },
  productId: ref('CatalogProduct'),
  apieSchemaId: { type: objectId, ref: 'CatalogSchemaVersion', immutable: true },
  apieCompilationId: { type: objectId, ref: 'CatalogCompilation' },
  apieAnalysisId: { type: objectId, ref: 'CatalogApieIntelligenceEvent' },
  variantId: { type: String, ref: 'CatalogVariant' },
  offerId: { type: String, ref: 'CatalogOffer' },
  requiresMeasurements: Boolean,
  variantAxes: { type: [variantAxis], default: undefined, validate: axes => axes.length <= MAX_VARIANT_AXES },
  variantOfferIds: { type: [{ type: String, ref: 'CatalogOffer' }], default: undefined, validate: ids => ids.length <= MAX_VARIANT_COMBINATIONS },
  slug: { type: String, required: true, immutable: true },
  status: { type: String, enum: ['draft', 'submitted', 'rejected', 'approved'], default: 'draft', required: true },
  searchKeywords: { type: [String], default: undefined, select: false },
  photoIds: { type: [{ type: objectId, ref: 'CatalogPhoto' }], default: undefined },
  photoDetails,
  variantGalleries,
  origin: physicalOrigin,
  delivery: physicalDelivery,
  packageContents: physicalPackage,
  listingId: { type: String, ref: 'CatalogListing' },
  listingIds: { type: [{ type: String, ref: 'CatalogListing' }], default: undefined, validate: ids => ids.length <= MAX_VARIANT_COMBINATIONS },
  offerRevision,
  publicationHoldDecisionId: { type: objectId, ref: 'CatalogQcDecision' },
  checkoutWriteVersion: nonnegativeInteger,
  lastDecisionId: { type: objectId, ref: 'CatalogQcDecision' },
  decisions: { type: [{
    _id: false,
    revision: { type: Number, required: true },
    reviewerId: { type: objectId, required: true },
    at: { type: Date, required: true },
    outcome: { type: String, enum: ['approved', 'rejected'], required: true },
    reason: String,
    compliance: String,
    complianceEvidence: String,
    qualityEvidence: String,
  }], immutable: true },
}, { ...options, versionKey: 'revision', optimisticConcurrency: true });
draft.index({ sellerId: 1, clientRequestId: 1 }, { unique: true });
draft.index({ sellerId: 1, _id: -1 });
draft.index({ sellerId: 1, status: 1, _id: -1 }, {
  name: 'catalog_apie_owned_approvals', partialFilterExpression: { apieSchemaId: { $type: 'objectId' } },
});
draft.index({ status: 1, _id: -1 });
draft.index({ productId: 1 }, { name: 'catalog_apie_reclaim_product' });
draft.index({ offerId: 1 }, { name: 'catalog_apie_reclaim_draft_offer' });
draft.index({ variantOfferIds: 1 }, { name: 'catalog_apie_reclaim_variant_offers' });
draft.index({ _id: -1, status: 1 }, { name: 'catalog_apie_commerce_discovery',
  partialFilterExpression: { status: 'approved', apieSchemaId: { $type: 'objectId' } } });
draft.index({ apieSchemaId: 1, status: 1, _id: 1 }, {
  name: 'catalog_apie_schema_drafts_cursor', partialFilterExpression: { apieSchemaId: { $type: 'objectId' } },
});

const eligibilitySource = new Schema({
  sourceRecordId: { type: objectId, required: true },
  sourceVersion: { type: String, required: true, match: /^[A-Za-z0-9_.:-]{1,80}$/ },
}, { _id: false });
const sellerEligibility = new Schema({
  result: { type: String, enum: ['verified'], required: true },
  applicationAttempt: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  applicationReviewedAt: { type: Date, required: true },
  accountCheckedAt: { type: Date, required: true },
  store: { type: eligibilitySource, required: true },
  payout: { type: eligibilitySource, required: true },
}, { _id: false });
const listingAccuracy = new Schema({
  ...reviewedMeasurements,
  title: { type: String, required: true, maxlength: 200 },
  description: { type: String, required: true, maxlength: 6000 },
  category: { type: String, required: true, maxlength: 80 },
  templateKey,
  categoryAttributes: categoryAttributesSchema,
  sellingPricePaise: { ...nonnegativeInteger, required: true },
  mrpPaise: optionalPaise,
  floorPricePaise: optionalFloor,
  stock: { ...nonnegativeInteger, required: true },
  sellerSku: { type: String, required: true, maxlength: 80 },
  returnWindowDays,
  variantOffers: variantOfferSnapshot,
  origin: physicalOrigin,
  delivery: physicalDelivery,
  packageContents: physicalPackage,
  photoIds: { type: [objectId], default: undefined },
  photoDetails,
  variantGalleries,
}, { _id: false });
const categoryCompliance = new Schema({
  listingVersion: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  checks: { type: [new Schema({
    category: { type: String, required: true, maxlength: 80 },
    variantKey: String,
    ruleId: { type: String, required: true },
    ruleVersion: { type: String, required: true },
    outcome: { type: String, required: true, enum: ['passed', 'not_applicable'] },
    rationale: { type: String, maxlength: 500 },
    evidenceRef: { type: String, match: /^[A-Za-z0-9_.:-]{1,120}$/ },
    validUntil: Date,
  }, { _id: false })], required: true, default: undefined },
}, { _id: false });
const originVerification = new Schema({
  listingVersion: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  sourceType: { type: String, required: true, enum: ORIGIN_SOURCE_TYPES },
  countryCode: { type: String, required: true, enum: ['IN'] },
  importedStock: { type: Boolean, required: true, validate: value => value === false },
  verifiedAt: { type: Date, required: true },
}, { _id: false });
const deliveryVerification = new Schema({
  listingVersion: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  sourceType: { type: String, required: true, enum: ['fulfillment_config'] },
  dispatchCountryCode: { type: String, required: true, enum: ['IN'] },
  destinationCountries: { type: [{ type: String, enum: ['IN'] }], required: true, validate: values => values.length === 1 },
  verifiedAt: { type: Date, required: true },
}, { _id: false });
const contentsVerification = new Schema({
  listingVersion: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  sourceType: { type: String, required: true, enum: CONTENTS_SOURCE_TYPES },
  packageContents: { type: physicalPackage, required: true },
  photoIds: { type: [{ type: objectId, ref: 'CatalogPhoto' }], default: undefined },
  verifiedAt: { type: Date, required: true },
}, { _id: false });
const evidenceSource = {
  kind: { type: String, required: true, enum: Object.values(EVIDENCE_FIELDS), immutable: true },
  sourceSystem: { type: String, required: true, enum: ['synthetic_fixture'], immutable: true },
  sourceRecordId: { type: String, required: true, match: /^[A-Za-z0-9_.:-]{1,120}$/, immutable: true },
  sourceVersion: { type: String, required: true, match: /^[A-Za-z0-9_.:-]{1,80}$/, immutable: true },
  sellerEligibility: { type: sellerEligibility, immutable: true },
  listingAccuracy: { type: listingAccuracy, immutable: true },
  categoryCompliance: { type: categoryCompliance, immutable: true },
  originVerification: { type: originVerification, immutable: true },
  deliveryVerification: { type: deliveryVerification, immutable: true },
  contentsVerification: { type: contentsVerification, immutable: true },
};
const qcDecision = new Schema({
  ...reviewedMeasurements,
  eventKey: { type: String, required: true, unique: true },
  scope: { type: String, enum: ['draft', 'legacy', 'marketplace'], required: true },
  marketplaceReview: { type: Schema.Types.Mixed, immutable: true },
  subjectId: { type: objectId, required: true },
  apieCompilationId: { type: objectId, ref: 'CatalogCompilation', immutable: true },
  apieSnapshotHash: { type: String, match: /^[a-f0-9]{64}$/, immutable: true },
  revision: Number,
  fingerprint: String,
  policyVersion: { type: String, required: true },
  actorRef: { type: String, required: true },
  outcome: { type: String, enum: ['approved', 'rejected', 'required'], required: true },
  reason: String,
  evidenceRef: String,
  templateKey,
  categoryAttributes: categoryAttributesSchema,
  variantOffers: variantOfferSnapshot,
  offerRevision,
  photoDetails,
  variantGalleries,
  photoIds: { type: [{ type: objectId, ref: 'CatalogPhoto' }], default: undefined },
  origin: physicalOrigin,
  originEvidence: String,
  delivery: physicalDelivery,
  deliveryEvidence: String,
  verifiedDelivery: { type: verifiedPhysicalDelivery, immutable: true },
  storeAndPayoutConfirmed: { type: Boolean, immutable: true },
  packageContents: physicalPackage,
  contentsEvidence: String,
  linkedEvidence: { type: [new Schema({
    ...evidenceSource,
    referenceId: { type: objectId, ref: 'CatalogEvidenceReference', required: true },
  }, { _id: false })], default: undefined },
  checks: [{
    _id: false,
    check: { type: String, enum: ['seller_store', 'listing_accuracy', 'product_identity', 'category_compliance'], required: true },
    outcome: { type: String, enum: ['passed', 'not_applicable', 'required'], required: true },
    evidenceRef: { type: String, required: true },
  }],
}, { ...options, timestamps: { createdAt: true, updatedAt: false } });
qcDecision.index({ scope: 1, subjectId: 1, createdAt: 1 });
qcDecision.index({ 'variantOffers.offerId': 1 }, { name: 'catalog_apie_reclaim_audited_offer' });
const denyQcMutation = () => { throw new Error('Catalog QC decisions are append-only.'); };
qcDecision.pre('save', function () { if (!this.isNew) denyQcMutation(); });
qcDecision.pre(['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace',
  'deleteOne', 'deleteMany', 'findOneAndDelete', 'bulkWrite'], denyQcMutation);
qcDecision.pre('deleteOne', { document: true, query: false }, denyQcMutation);

const photo = new Schema({
  draftId: { type: objectId, ref: 'CatalogDraft', required: true, immutable: true },
  sellerId: { type: objectId, ref: 'User', required: true, immutable: true },
  uploadKey: { type: String, required: true, immutable: true, select: false },
  mimeType: { type: String, enum: ['image/jpeg', 'image/png', 'image/webp'], required: true, immutable: true },
  byteSize: { type: Number, min: 1, required: true, immutable: true },
  sha256: { type: String, match: /^[a-f0-9]{64}$/, required: true, immutable: true, select: false },
  bytes: { type: Buffer, required: true, immutable: true, select: false },
}, options);
photo.index({ draftId: 1, uploadKey: 1 }, { unique: true });

const evidenceReference = new Schema({
  ...evidenceSource,
  draftId: { type: objectId, ref: 'CatalogDraft', required: true, immutable: true },
  revision: { type: Number, required: true, min: 0, validate: Number.isSafeInteger, immutable: true },
  label: { type: String, required: true, trim: true, maxlength: 120, immutable: true },
  apieExpiresAt: { type: Date, immutable: true },
  apieReview: { type: new Schema({
    sellerId: { type: objectId, required: true },
    claimId: { type: objectId, required: true },
    sourceHash: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
    status: { type: String, required: true, enum: ['accepted', 'rejected', 'revoked', 'pending'] },
    reviewerId: objectId,
    reviewedAt: Date,
    expiresAt: Date,
  }, { _id: false }), immutable: true },
}, options);
evidenceReference.index({ draftId: 1, revision: 1, kind: 1 }, { unique: true });

const promotionTerms = new Schema({
  name: { type: String, maxlength: 80 },
  kind: { type: String, enum: ['percent', 'amount'], required: true },
  value: { ...nonnegativeInteger, min: 1, required: true },
  minimumBasisPoints: { ...nonnegativeInteger, max: 10000 },
  commissionBasisPoints: { ...nonnegativeInteger, max: 10000 },
  states: [{ type: String, enum: deliveryStates }],
  startsAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
}, { _id: false });
const regionalPromotion = new Schema({
  _id: { type: String, required: true },
  revision: { ...nonnegativeInteger, min: 1, required: true },
  terms: { type: promotionTerms, default: null },
  acceptedCampaignRevision: { ...nonnegativeInteger, min: 1 },
}, options);

const checkoutPricing = new Schema({
  fingerprint: { type: String, match: /^[a-f0-9]{64}$/, required: true },
  baseUnitPricePaise: { ...nonnegativeInteger, required: true },
  campaignCommissionBasisPoints: { ...nonnegativeInteger, max: 10000 },
  discountBreakdown: [{
    _id: false,
    source: { type: String, enum: ['sellerCoupon', 'platformEvent'], required: true },
    unitDiscountPaise: { ...nonnegativeInteger, min: 1, required: true },
    revision: { ...nonnegativeInteger, min: 1, required: true },
  }],
}, { _id: false });

const sandboxEarning = new Schema({
  sellerId: { type: objectId, ref: 'User', required: true },
  grossPaise: { ...nonnegativeInteger, required: true },
  sellerDiscountPaise: { ...nonnegativeInteger, required: true },
  eventDiscountPaise: { ...nonnegativeInteger, required: true },
  eventCommissionPaise: { ...nonnegativeInteger, required: true },
  platformFeePaise: { ...nonnegativeInteger, required: true },
  gatewayFeePaise: { ...nonnegativeInteger, required: true },
  netPaise: { ...nonnegativeInteger, required: true },
  postedAt: Date,
  reversedAt: Date,
}, { _id: false });

const checkout = new Schema({
  commerceSource: { type: String, enum: ['apie'], immutable: true },
  orderLine: { type: new Schema({
    productId: { type: String, required: true },
    variantId: { type: String, required: true },
    title: { type: String, required: true },
    options: Schema.Types.Mixed,
    sellerName: { type: String, required: true },
    returnWindowDays,
    currency: { type: String, enum: ['INR'], required: true },
    approvalHash: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
    totalPaise: { ...nonnegativeInteger, required: true },
    deliveryMethod: { type: String, enum: ['seller_managed'], required: true },
  }, { _id: false }), immutable: true },
  buyerId: { type: objectId, ref: 'User', required: true, immutable: true },
  requestId: { type: String, required: true, immutable: true },
  fingerprint: { type: String, required: true, immutable: true, select: false },
  cartSelectionId: { type: String, immutable: true },
  offerId: ref('CatalogOffer'),
  listingId: ref('CatalogListing'),
  publicOfferId: { type: String, required: true, immutable: true },
  publicListingId: { type: String, required: true, immutable: true },
  destinationPincode: { type: String, required: true, match: OFFER_PINCODE, immutable: true, select: false },
  destinationRegion: { type: new Schema({
    state: { type: String, enum: deliveryStates, required: true },
    district: { type: String, maxlength: 100 },
    directoryVersion: { type: String, match: /^[a-f0-9]{64}$/, required: true },
    addressFingerprint: { type: String, match: /^[a-f0-9]{64}$/ },
  }, { _id: false }), immutable: true, select: false },
  partnerCoverageCheckedAt: { type: Date, select: false },
  quantity: { ...nonnegativeInteger, min: 1, required: true, immutable: true },
  unitPricePaise: { ...nonnegativeInteger, required: true, immutable: true },
  pricing: { type: checkoutPricing, immutable: true, select: false },
  status: { type: String, enum: ['reserved', 'completed', 'cancelled', 'failed', 'expired'], required: true },
  expiresAt: { type: Date, required: true, immutable: true },
  sandboxPayment: { type: new Schema({
    startedAt: { type: Date, required: true },
    keyId: { type: String, required: true, match: /^rzp_test_[A-Za-z0-9]+$/ },
    orderId: { type: String, match: /^order_[A-Za-z0-9]+$/ },
    readyAt: Date,
    capturedPaymentId: { type: String, match: /^pay_[A-Za-z0-9]+$/ },
    earning: sandboxEarning,
  }, { _id: false }) },
}, options);
checkout.index({ buyerId: 1, requestId: 1 }, { unique: true });
checkout.index({ buyerId: 1, offerId: 1 }, { unique: true, partialFilterExpression: { status: 'reserved' } });
checkout.index({ status: 1, expiresAt: 1 });
checkout.index({ offerId: 1 }, { name: 'catalog_apie_reclaim_checkout' });
checkout.index({ commerceSource: 1, status: 1, expiresAt: 1 }, { name: 'catalog_apie_checkout_expiry',
  partialFilterExpression: { commerceSource: 'apie' } });
checkout.index({ 'sandboxPayment.orderId': 1 }, {
  unique: true, partialFilterExpression: { 'sandboxPayment.orderId': { $type: 'string' } },
});
checkout.index({ 'sandboxPayment.earning.sellerId': 1, 'sandboxPayment.earning.postedAt': -1, _id: -1 }, {
  partialFilterExpression: { 'sandboxPayment.earning.postedAt': { $type: 'date' } },
});

const cartSelection = new Schema({
  apieBuyerId: { type: objectId, ref: 'User', immutable: true },
  _id: { type: objectId, ref: 'User', required: true },
  selectionId: { type: String, required: true },
  listingId: { type: String, required: true },
  offerId: { type: String, required: true },
  title: { type: String, required: true, maxlength: 200 },
  quantity: { ...nonnegativeInteger, min: 1, max: 10, required: true },
  unitPricePaise: { ...nonnegativeInteger, required: true },
  lastCheckoutRequestId: String,
}, options);

cartSelection.index({ offerId: 1 }, { name: 'catalog_apie_reclaim_cart' });
cartSelection.index({ apieBuyerId: 1 }, { name: 'catalog_apie_cart_owner', unique: true,
  partialFilterExpression: { apieBuyerId: { $type: 'objectId' } } });

const baseModels = {
  CatalogProduct: model('CatalogProduct', product),
  CatalogVariant: model('CatalogVariant', variant),
  CatalogOffer: model('CatalogOffer', offer),
  LegacyCatalogLink: model('LegacyCatalogLink', legacyLink),
  CatalogListing: model('CatalogListing', listing),
  CatalogDraft: model('CatalogDraft', draft),
  CatalogQcDecision: model('CatalogQcDecision', qcDecision),
  CatalogPhoto: model('CatalogPhoto', photo),
  CatalogEvidenceReference: model('CatalogEvidenceReference', evidenceReference),
  CatalogRegionalPromotion: model('CatalogRegionalPromotion', regionalPromotion),
  CatalogCheckout: model('CatalogCheckout', checkout),
  CatalogCartSelection: model('CatalogCartSelection', cartSelection),
};

const fixed = type => ({ type, required: true, immutable: true });
const schemaVersion = new Schema({
  categoryKey: fixed(String),
  version: fixed(Number),
  payload: fixed(Schema.Types.Mixed),
  payloadHash: fixed(String),
}, options);
schemaVersion.index({ categoryKey: 1, version: 1 }, { unique: true });

const schemaHead = new Schema({
  _id: { type: String, required: true },
  schemaId: { type: objectId, required: true },
}, options);

// Separate keys fence schema activation and SKU maintenance. Pointer writes use separate roles.
const schemaFence = new Schema({
  _id: { type: String, required: true },
  fence: nonnegativeInteger,
}, options);

const schemaAuditEvent = new Schema({
  categoryKey: fixed(String),
  schemaId: fixed(objectId),
  previousSchemaId: { type: objectId, immutable: true },
  actorRef: fixed(String),
  affectedDrafts: fixed(Number),
  impactHash: { type: String, immutable: true },
  affectedSubmissions: { type: Number, immutable: true },
  affectedApprovals: { type: Number, immutable: true },
}, options);
schemaAuditEvent.index({ categoryKey: 1, _id: -1 });

const claim = new Schema({
  draftId: fixed(objectId),
  sellerId: fixed(objectId),
  schemaId: fixed(objectId),
  revision: fixed(Number),
  field: fixed(String),
  variantId: { type: String, immutable: true },
  source: { ...fixed(String), enum: ['seller_confirmed', 'document_supported', 'inferred'] },
  actorRef: fixed(String),
  value: { type: Schema.Types.Mixed, immutable: true },
  withdrawn: { type: Boolean, immutable: true },
  supersedes: { type: objectId, immutable: true },
  sourceHash: { type: String, immutable: true },
  sourceVersion: { type: String, immutable: true },
  sourceLocation: { type: String, immutable: true },
  evidenceId: { type: objectId, immutable: true },
  suggestionReview: { type: Schema.Types.Mixed, immutable: true },
}, options);
claim.index({ draftId: 1, sellerId: 1, revision: 1, _id: 1 });

const compilation = new Schema({
  draftId: fixed(objectId),
  sellerId: fixed(objectId),
  schemaId: fixed(objectId),
  draftRevision: fixed(Number),
  submittedRevision: fixed(Number),
  snapshotHash: fixed(String),
  result: fixed(Schema.Types.Mixed),
}, { ...options, minimize: false });
compilation.index({ draftId: 1, draftRevision: 1 }, { unique: true });

const mutation = new Schema({
  sellerId: fixed(objectId),
  resource: fixed(String),
  operation: fixed(String),
  requestId: fixed(String),
  payloadHash: fixed(String),
  result: fixed(Schema.Types.Mixed),
}, options);
mutation.index({ sellerId: 1, resource: 1, operation: 1, requestId: 1 }, { unique: true });

const skuCertification = new Schema({
  contract: fixed(String),
  runId: fixed(String),
  actorRef: fixed(String),
  outcome: { ...fixed(String), enum: ['maintenance', 'pending', 'verified', 'invalid'] },
  scanned: { type: Number, immutable: true },
  invalid: { type: Number, immutable: true },
  collectionId: { type: String, immutable: true },
}, options);
skuCertification.index({ contract: 1, _id: -1 });

const skuReadiness = new Schema({
  _id: { type: String, required: true },
  runId: { type: String, required: true },
  outcome: { type: String, required: true, enum: ['maintenance', 'pending', 'verified', 'invalid'] },
  collectionId: String,
  fenceProtocol: Number,
  provisioningId: String,
}, options);

const governanceJob = new Schema({
  _id: fixed(String),
  kind: { ...fixed(String), enum: ['schema', 'revoke', 'renew', 'revalidate'] },
  actorRef: fixed(String),
  reason: { type: String, immutable: true },
  schemaId: { type: objectId, immutable: true },
  draftId: { type: objectId, immutable: true },
  evidenceId: { type: objectId, immutable: true },
  validUntil: { type: Date, immutable: true },
  cursor: objectId,
  completedAt: Date,
}, options);
governanceJob.index({ completedAt: 1, _id: 1 });
governanceJob.index({ evidenceId: 1, kind: 1, validUntil: -1 });

const evidenceExpiry = new Schema({
  _id: fixed(String),
  draftId: fixed(objectId),
  evidenceId: fixed(objectId),
  dueAt: fixed(Date),
  completedAt: Date,
}, options);
evidenceExpiry.index({ completedAt: 1, dueAt: 1, _id: 1 });

const governanceCheck = new Schema({
  _id: fixed(String),
  jobId: fixed(String),
  draftId: fixed(objectId),
  snapshotHash: { type: String, immutable: true },
  activeSchemaId: { type: objectId, immutable: true },
  codes: { type: [String], required: true, immutable: true },
}, options);
governanceCheck.index({ draftId: 1, _id: 1 });

const intelligenceEvent = new Schema({
  kind: { ...fixed(String), enum: ['analysis', 'review'] },
  draftId: fixed(objectId),
  sellerId: fixed(objectId),
  schemaId: fixed(objectId),
  revision: fixed(Number),
  analysisId: { type: objectId, immutable: true },
  result: fixed(Schema.Types.Mixed),
}, { ...options, minimize: false });
intelligenceEvent.index({ sellerId: 1, draftId: 1, analysisId: 1, _id: 1 });

const offerReclamation = new Schema({
  _id: fixed(String),
  publicOfferId: fixed(String),
  productId: ref('CatalogProduct'),
  variantId: ref('CatalogVariant'),
  sellerId: fixed(objectId),
  draftId: fixed(objectId),
  planHash: fixed(String),
  actorRef: fixed(String),
  cutoff: fixed(Date),
  createdAt: fixed(Date),
}, options);
offerReclamation.index({ publicOfferId: 1 }, { unique: true });
offerReclamation.index({ sellerId: 1, productId: 1, variantId: 1 });
offerReclamation.index({ planHash: 1 });

module.exports = {
  ...baseModels,
  CatalogApieIntelligenceEvent: model('CatalogApieIntelligenceEvent', intelligenceEvent),
  CatalogGovernanceJob: model('CatalogGovernanceJob', governanceJob),
  CatalogApieEvidenceExpiry: model('CatalogApieEvidenceExpiry', evidenceExpiry),
  CatalogGovernanceCheck: model('CatalogGovernanceCheck', governanceCheck),
  CatalogSchemaVersion: model('CatalogSchemaVersion', schemaVersion),
  CatalogSchemaHead: model('CatalogSchemaHead', schemaHead),
  CatalogSchemaFence: model('CatalogSchemaFence', schemaFence),
  CatalogSchemaAuditEvent: model('CatalogSchemaAuditEvent', schemaAuditEvent),
  CatalogClaim: model('CatalogClaim', claim),
  CatalogCompilation: model('CatalogCompilation', compilation),
  CatalogApieMutation: model('CatalogApieMutation', mutation),
  CatalogSkuCertification: model('CatalogSkuCertification', skuCertification),
  CatalogSkuReadiness: model('CatalogSkuReadiness', skuReadiness),
  CatalogApieOfferReclamation: model('CatalogApieOfferReclamation', offerReclamation),
};
