const { getPhysicalTemplate, categoryAttributeTemplates } = require('./catalogCategoryAttributes');

const { isRolloutCategory } = require('./catalogQcPolicy');

const DEFAULT_VARIANT_KEY = 'default';
const MAX_VARIANT_AXES = 2;
const MAX_VARIANT_COMBINATIONS = 24;
const MAX_PRODUCT_VARIANTS = 96;
const MAX_OPTION_LENGTH = 48;
const MAX_CUSTOM_OPTION_NAME_LENGTH = 40;
const customOptionKeyPattern = /^custom_[a-f0-9]{32}$/;
const isCustomOptionKey = key => typeof key === 'string' && customOptionKeyPattern.test(key);

const size = { key: 'size', label: 'Size', type: 'text' };
const color = { key: 'color', label: 'Color', type: 'text' };
const categoryVariantOptions = {
  'handmade and local goods': [size, color],
  'books and stationery': [{ key: 'packQuantity', label: 'Pack quantity', type: 'number' }],
  'home decor': [size, color],
};

const invalid = message => { throw Object.assign(new Error(message), { statusCode: 400, field: 'variants' }); };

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

const normalizeVariantAxes = (category, axes = [], templateKey, marketplace = false) => {
  if (!Array.isArray(axes) || axes.length > MAX_VARIANT_AXES) {
    invalid(`Choose up to ${MAX_VARIANT_AXES} variant options.`);
  }
  if (axes.length === 0) return [];

  const categoryKey = typeof category === 'string' ? category.trim().toLowerCase() : '';
  const template = getPhysicalTemplate(category, templateKey);
  const allowed = template?.axes ?? (Object.hasOwn(categoryVariantOptions, categoryKey) ? categoryVariantOptions[categoryKey] : []);
  const seen = new Set();
  const reservedFields = template?.fields ?? (Object.hasOwn(categoryAttributeTemplates, categoryKey) ? categoryAttributeTemplates[categoryKey] : []);
  const usedNames = new Set([...allowed, ...reservedFields].flatMap(({ key, label }) => [identityValue(key), identityValue(label)]));
  let combinationCount = 1;
  return Array.from(axes, axis => {
    const key = axis?.key;
    const custom = isCustomOptionKey(key);
    let field = allowed.find(option => option.key === key);
    if (custom && (isRolloutCategory(category) || marketplace)) {
      if (typeof axis.label !== 'string' || /[\x00-\x1f\x7f-\x9f]|[\uD800-\uDFFF]/u.test(axis.label)) {
        invalid('Enter a custom option name without control characters.');
      }
      const label = axis.label.trim().replace(/\s+/gu, ' ').normalize('NFC');
      if (!label || label.length > MAX_CUSTOM_OPTION_NAME_LENGTH) {
        invalid(`Enter a custom option name of up to ${MAX_CUSTOM_OPTION_NAME_LENGTH} characters.`);
      }
      const name = identityValue(label);
      if (usedNames.has(name)) invalid('Use a custom name that differs from the listed specifications and other option names.');
      usedNames.add(name);
      field = { key, label, type: 'text' };
    }
    if (!field || seen.has(field.key)) invalid('Choose distinct variant options for the primary category.');
    seen.add(field.key);
    if (!Array.isArray(axis.values) || !axis.values.length) invalid(`Enter at least one value for ${field.label}.`);
    combinationCount *= axis.values.length;
    if (combinationCount > MAX_VARIANT_COMBINATIONS) invalid(`Choose up to ${MAX_VARIANT_COMBINATIONS} combinations.`);
    const values = Array.from(axis.values, value => normalizeOption(field, value));
    if (new Set(values.map(identityValue)).size !== values.length) invalid(`Enter distinct values for ${field.label}.`);
    return { key: field.key, values, ...(custom && { label: field.label }) };
  });
};

const buildCatalogVariantOptions = (category, axes, templateKey) => {
  const normalizedAxes = normalizeVariantAxes(category, axes, templateKey);
  if (!normalizedAxes.length) return [{ key: DEFAULT_VARIANT_KEY, options: {} }];

  // Sort identity pairs so axis or value display order cannot change an existing key.
  const combinations = normalizedAxes.reduce((rows, { key, values }) =>
    rows.flatMap(row => values.map(value => [...row, [key, value]])), [[]]);
  return combinations.map(row => ({
    key: JSON.stringify(row.map(([key, value]) => [key, identityValue(value)]).sort(([a], [b]) => (a < b ? -1 : 1))),
    options: Object.fromEntries(row),
  }));
};

const sortedEntries = options => Object.entries(options).sort(([left], [right]) => (left > right) - (left < right));

const optionsFromStorage = (options = {}) => {
  const { custom, ...standard } = options?.toObject?.() ?? options;
  return { ...standard, ...Object.fromEntries((custom || []).map(({ key, value }) => [key, value])) };
};

const optionsForStorage = options => {
  const entries = sortedEntries(optionsFromStorage(options));
  const custom = entries.filter(([key]) => isCustomOptionKey(key)).map(([key, value]) => ({ key, value }));
  return {
    ...Object.fromEntries(entries.filter(([key]) => !isCustomOptionKey(key))),
    ...(custom.length && { custom }),
  };
};

module.exports = {
  DEFAULT_VARIANT_KEY, MAX_VARIANT_AXES, MAX_VARIANT_COMBINATIONS, MAX_PRODUCT_VARIANTS, MAX_OPTION_LENGTH,
  MAX_CUSTOM_OPTION_NAME_LENGTH, customOptionKeyPattern, isCustomOptionKey,
  categoryVariantOptions, normalizeVariantAxes, buildCatalogVariantOptions, optionsFromStorage, optionsForStorage,
};
