// Development marketplace only. The isolated catalog pilot has its own allowlist.
const { isRolloutCategory } = require('./catalogQcPolicy');
const { canonicalHash, fail, isObject, qualityIssue } = require('./catalogSchemaRules');

const rules = {
  Electronics: {
    version: 'marketplace-electronics-v1',
    fields: {
      model: 'Manufacturer and model or board identifier',
      power: 'Power source and marked electrical ratings',
      compatibility: 'Compatible devices and connection type',
      safety: 'Battery, wireless and other safety information',
      warranty: 'Warranty coverage or explicit exclusions',
    },
    review: 'Match the model and ratings to the markings. Check battery and radio features, applicable safety documentation and warranty.',
  },
  Clothing: {
    version: 'marketplace-clothing-v1',
    fields: {
      material: 'Fibre composition', fit: 'Label size, fit and garment measurements',
      care: 'Care instructions', label: 'Manufacturer and garment label details',
    },
    review: 'Match composition, size, measurements, care instructions and manufacturer to the garment label.',
  },
  Footwear: {
    version: 'marketplace-footwear-v1',
    fields: {
      material: 'Upper material', sole: 'Sole material', fit: 'Size system, size and fit',
      label: 'Manufacturer and style identifier',
    },
    review: 'Match the style, materials and size markings. Verify the applicable product requirements and any protective claims.',
  },
};

// Other never grants eligibility. An old Technology tag is only a prompt for
// the seller to explicitly classify a physical item before submitting it.
function categoryPlan(categories, legacy = false) {
  if (!Array.isArray(categories) || !categories.length) return null;
  const labels = categories.map(value => typeof value === 'string' ? value.trim().toLowerCase() : '');
  if (labels.every(isRolloutCategory)) return { category: categories[0] };
  if (legacy && labels.includes('technology') && labels.every(k => ['technology', 'other'].includes(k)))
    return { category: 'Electronics', reclassify: true };
  const category = Object.keys(rules).find(name => name.toLowerCase() === labels[0]);
  return category && labels.length === 1 ? { category } : null;
}

function details(value) {
  if (value == null) return undefined;
  if (!isObject(value)) fail(400, 'Invalid category details.');
  const keys = new Set(Object.values(rules).flatMap(r => Object.keys(r.fields)));
  return Object.fromEntries(Object.entries(value).map(([key, text]) => {
    if (!keys.has(key) || typeof text !== 'string' || text.length > 240 || /[\x00-\x1f\x7f]/.test(text))
      fail(400, 'Use the listed category fields and up to 240 characters per field.');
    return [key, text.trim()];
  }));
}

// Older product imports use "Not specified" for missing specifications.
// A copied placeholder is neither a declaration nor a review source.
const missingCategoryValue = /^(?:n\/?a|none|tbd|unknown|pending|not\s+(?:applicable|specified|provided|available)|other)[.!]?$/i;
function placeholder(text) {
  return qualityIssue({ key: 'description' }, text) || missingCategoryValue.test(text.trim());
}

function requireDetails(rule, offer) {
  const values = offer?.categoryDetails;
  if (!isObject(values) || Object.keys(values).some(k => !Object.hasOwn(rule.fields, k)))
    fail(400, 'Complete the category details for each enabled offer.');
  for (const [key, label] of Object.entries(rule.fields)) {
    const text = values[key];
    if (typeof text !== 'string' || text.trim().length < 2 || placeholder(text))
      fail(400, 'Check ' + label + ' for ' + offer.id + '.');
  }
}

function categoryProof(rule, confirmation) {
  const reference = confirmation.categoryReference;
  if (confirmation.result !== 'verified' || confirmation.ruleVersion !== rule.version ||
      confirmation.categoryConfirmed !== true || typeof reference !== 'string' ||
      reference.trim().length < 6 || reference.length > 160 || /[\x00-\x1f\x7f]|synthetic|fixture/i.test(reference) ||
      placeholder(reference))
    fail(400, 'Verify the current category rule and record an independent source for every offer.');
  return { categoryReference: reference.trim(), categoryConfirmed: true };
}

function matchesRule(snapshot, evidence) {
  const name = categoryPlan(snapshot.product.category)?.category;
  if (!name) return false;
  const rule = Object.hasOwn(rules, name) && rules[name];
  if (!rule) return !snapshot.categoryRule;
  if (canonicalHash(snapshot.categoryRule || null) !== canonicalHash(rule)) return false;
  if (!evidence) return true;
  const offers = snapshot.compilation.listing.offers;
  return evidence.verifiedOffers?.length === offers.length && offers.every((offer, i) => {
    const row = evidence.verifiedOffers[i];
    return row?.variantId === offer.variantId && row.ruleVersion === rule.version &&
      row.result === 'verified' && row.categoryConfirmed === true && !!row.categoryReference &&
      row.termsHash === canonicalHash(offer);
  });
}

module.exports = { rules, missingCategoryValue, categoryPlan, details, requireDetails, categoryProof, matchesRule };
