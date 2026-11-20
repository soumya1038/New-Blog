const POLICY_VERSION = 'physical-qc-v1';
const PILOT_POLICY_VERSION = 'physical-qc-v3';
const DELIVERY_SCOPES = Object.freeze(['domestic_only', 'includes_cross_border']);
const ROLLOUT_CATEGORIES = Object.freeze(['Handmade and local goods', 'Books and stationery', 'Home decor']);
const isRolloutCategory = (category) => typeof category === 'string' &&
  ROLLOUT_CATEGORIES.some(label => label.toLowerCase() === category.trim().toLowerCase());
const isQcReference = (value) => typeof value === 'string' && /^[^\x00-\x1f\x7f]{1,200}$/.test(value) && Boolean(value.trim());

module.exports = { POLICY_VERSION, PILOT_POLICY_VERSION, DELIVERY_SCOPES, ROLLOUT_CATEGORIES, isRolloutCategory, isQcReference };
