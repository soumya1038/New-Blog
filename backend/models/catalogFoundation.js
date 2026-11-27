const { Schema, model } = require('mongoose');
const { DELIVERY_SCOPES, PACKAGE_KINDS, MAX_BUNDLE_COMPONENTS, MAX_CATALOG_PHOTOS, EVIDENCE_FIELDS, MIN_RETURN_WINDOW_DAYS } = require('../utils/catalogQcPolicy');
const { ORIGIN_SOURCE_TYPES, CONTENTS_SOURCE_TYPES } = require('../utils/catalogPhysicalVerification');
const { categoryAttributeTemplates, physicalTemplates } = require('../utils/catalogCategoryAttributes');
const { categoryVariantOptions, MAX_CUSTOM_OPTION_NAME_LENGTH, customOptionKeyPattern, isCustomOptionKey, MAX_VARIANT_AXES, MAX_VARIANT_COMBINATIONS, MAX_OPTION_LENGTH } = require('../utils/catalogVariantOptions');
const { measurementKeys, validMeasurement } = require('../utils/catalogMeasurements');
const { SELLER_SKU_INDEX } = require('../utils/catalogSellerSku');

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
}, { _id: false });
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
    : field.type === 'boolean' ? Boolean : { type: String, minlength: 1, maxlength: field.maxLength },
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
  title: { type: String, required: true },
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
  packageContents: { type: physicalPackage, immutable: true },
  approval: {
    source: { type: String, enum: ['legacy_active', 'pilot_qc'], required: true, immutable: true },
    policyVersion: { type: String, required: true, immutable: true },
    fingerprint: { type: String, required: true, immutable: true },
    decisionId: { type: objectId, ref: 'CatalogQcDecision', immutable: true },
  },
}, options);
listing.index({ offerId: 1, version: 1 }, { unique: true });

const draft = new Schema({
  sellerId: { type: objectId, ref: 'User', required: true, immutable: true },
  clientRequestId: { type: String, required: true, immutable: true },
  createFingerprint: { type: String, required: true, immutable: true, select: false },
  productId: ref('CatalogProduct'),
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
draft.index({ status: 1, _id: -1 });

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
  scope: { type: String, enum: ['draft', 'legacy'], required: true },
  subjectId: { type: objectId, required: true },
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
  photoDetails,
  variantGalleries,
  photoIds: { type: [{ type: objectId, ref: 'CatalogPhoto' }], default: undefined },
  origin: physicalOrigin,
  originEvidence: String,
  delivery: physicalDelivery,
  deliveryEvidence: String,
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
}, options);
evidenceReference.index({ draftId: 1, revision: 1, kind: 1 }, { unique: true });

module.exports = {
  CatalogProduct: model('CatalogProduct', product),
  CatalogVariant: model('CatalogVariant', variant),
  CatalogOffer: model('CatalogOffer', offer),
  LegacyCatalogLink: model('LegacyCatalogLink', legacyLink),
  CatalogListing: model('CatalogListing', listing),
  CatalogDraft: model('CatalogDraft', draft),
  CatalogQcDecision: model('CatalogQcDecision', qcDecision),
  CatalogPhoto: model('CatalogPhoto', photo),
  CatalogEvidenceReference: model('CatalogEvidenceReference', evidenceReference),
};
