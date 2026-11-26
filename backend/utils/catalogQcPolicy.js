const POLICY_VERSION = 'physical-qc-v1';
const PILOT_POLICY_VERSION = 'physical-qc-v15';
const MIN_RETURN_WINDOW_DAYS = 7;
const EVIDENCE_FIELDS = Object.freeze({
  sellerEvidence: 'seller_store', qualityEvidence: 'listing_accuracy', complianceEvidence: 'category_compliance',
  originEvidence: 'origin', deliveryEvidence: 'delivery', contentsEvidence: 'package_contents',
});
const MAX_CATALOG_PHOTOS = 8;
const MIN_WIZARD_PHOTOS = 2;
const MAX_WIZARD_OFFERS = 8;
const MAX_CATALOG_PHOTO_BYTES = 4 * 1024 * 1024;
const DELIVERY_SCOPES = Object.freeze(['domestic_only', 'includes_cross_border']);
const PACKAGE_KINDS = Object.freeze(['single', 'bundle']);
const MAX_BUNDLE_COMPONENTS = 20;
const ROLLOUT_CATEGORIES = Object.freeze(['Handmade and local goods', 'Books and stationery', 'Home decor']);
const isRolloutCategory = (category) => typeof category === 'string' &&
  ROLLOUT_CATEGORIES.some(label => label.toLowerCase() === category.trim().toLowerCase());
const isQcReference = (value) => typeof value === 'string' && /^[^\x00-\x1f\x7f]{1,200}$/.test(value) && Boolean(value.trim());

module.exports = {
  POLICY_VERSION, PILOT_POLICY_VERSION, DELIVERY_SCOPES, PACKAGE_KINDS, MAX_BUNDLE_COMPONENTS, MAX_CATALOG_PHOTOS, MAX_CATALOG_PHOTO_BYTES,
  MIN_WIZARD_PHOTOS, MAX_WIZARD_OFFERS, ROLLOUT_CATEGORIES, EVIDENCE_FIELDS, MIN_RETURN_WINDOW_DAYS, isRolloutCategory, isQcReference,
};
