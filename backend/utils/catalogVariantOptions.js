const { getPhysicalTemplate } = require('./catalogCategoryAttributes');

const DEFAULT_VARIANT_KEY = 'default';
const MAX_VARIANT_AXES = 2;
const MAX_VARIANT_COMBINATIONS = 24;
const MAX_PRODUCT_VARIANTS = 96;
const MAX_OPTION_LENGTH = 48;

const size = { key: 'size', label: 'Size', type: 'text' };
const color = { key: 'color', label: 'Color', type: 'text' };
const categoryVariantOptions = {
  'handmade and local goods': [size, color],
  'books and stationery': [{ key: 'packQuantity', label: 'Pack quantity', type: 'number' }],
  'home decor': [size, color],
};

const invalid = message => { throw Object.assign(new Error(message), { statusCode: 400 }); };

const normalizeOption = (field, value) => {
  if (field.type === 'number') {
    const min = field.min ?? 1;
    if (!Number.isSafeInteger(value) || value < min || value > (field.max ?? Number.MAX_SAFE_INTEGER)) {
      invalid(field.max === undefined ? `${field.label} must be a positive whole number.`
        : `${field.label} must be a whole number from ${min} to ${field.max}.`);
    }
    return value;
  }
  if (typeof value !== 'string' || /[\x00-\x1f\x7f-\x9f]|[\uD800-\uDFFF]/u.test(value)) {
    invalid(`${field.label} must be text without control characters.`);
  }
  const normalized = value.trim().normalize('NFC');
  if (!normalized || normalized.length > MAX_OPTION_LENGTH) {
    invalid(`${field.label} must contain 1 to ${MAX_OPTION_LENGTH} characters.`);
  }
  return normalized;
};

const identityValue = value => typeof value === 'string' ? value.toLowerCase().normalize('NFC') : value;

const buildCatalogVariantOptions = (category, axes = [], templateKey) => {
  if (!Array.isArray(axes) || axes.length > MAX_VARIANT_AXES) {
    invalid(`Choose up to ${MAX_VARIANT_AXES} variant options.`);
  }
  if (axes.length === 0) return [{ key: DEFAULT_VARIANT_KEY, options: {} }];

  const categoryKey = typeof category === 'string' ? category.trim().toLowerCase() : '';
  const template = getPhysicalTemplate(category, templateKey);
  const allowed = template?.axes ?? (Object.hasOwn(categoryVariantOptions, categoryKey) ? categoryVariantOptions[categoryKey] : []);
  const seen = new Set();
  let combinationCount = 1;
  const normalizedAxes = Array.from(axes, axis => {
    const field = allowed.find(option => option.key === axis?.key);
    if (!field || seen.has(field.key)) invalid('Choose distinct variant options for the primary category.');
    seen.add(field.key);
    if (!Array.isArray(axis.values) || !axis.values.length) invalid(`Enter at least one value for ${field.label}.`);
    combinationCount *= axis.values.length;
    if (combinationCount > MAX_VARIANT_COMBINATIONS) invalid(`Choose up to ${MAX_VARIANT_COMBINATIONS} combinations.`);
    const values = Array.from(axis.values, value => normalizeOption(field, value));
    if (new Set(values.map(identityValue)).size !== values.length) invalid(`Enter distinct values for ${field.label}.`);
    return [field.key, values];
  });

  // Sort identity pairs so axis or value display order cannot change an existing key.
  const combinations = normalizedAxes.reduce((rows, [key, values]) =>
    rows.flatMap(row => values.map(value => [...row, [key, value]])), [[]]);
  return combinations.map(row => ({
    key: JSON.stringify(row.map(([key, value]) => [key, identityValue(value)]).sort(([a], [b]) => (a < b ? -1 : 1))),
    options: Object.fromEntries(row),
  }));
};

module.exports = {
  DEFAULT_VARIANT_KEY, MAX_VARIANT_AXES, MAX_VARIANT_COMBINATIONS, MAX_PRODUCT_VARIANTS, MAX_OPTION_LENGTH,
  categoryVariantOptions, buildCatalogVariantOptions,
};
