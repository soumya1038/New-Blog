const { physicalTemplates, getPhysicalTemplate, normalizeCategoryAttribute } = require('./catalogCategoryAttributes');
const { ROLLOUT_CATEGORIES } = require('./catalogQcPolicy');
const { rules } = require('./marketplaceCategoryQc');

// The versioned type key pins the complete path. A change to a path or its
// required facts gets a new key so a saved revision keeps its original meaning.
const departments = {
  Electronics: 'Tech',
  Clothing: 'Fashion',
  Footwear: 'Fashion',
  'Books and stationery': 'Books and crafts',
  'Handmade and local goods': 'Books and crafts',
  'Home decor': 'Home and living',
};
const subcategories = {
  'gaming-mouse-v1': 'Computer accessories',
  'keyboard-v1': 'Computer accessories',
  'charging-module-v1': 'Electronic components',
  'motor-controller-v1': 'Electronic components',
  'rechargeable-torch-v1': 'Lighting',
  'headphones-v1': 'Audio',
  'shirt-v1': 'Tops',
  'trousers-v1': 'Bottoms',
  'sneakers-v1': 'Shoes',
  'sandals-v1': 'Open footwear',
  'bookmark-v1': 'Reading accessories',
  'wallet-v1': 'Personal accessories',
  'notebook-v1': 'Stationery',
  'printed-book-v1': 'Books',
  'cushion-cover-v1': 'Soft furnishings',
};

const parents = [...ROLLOUT_CATEGORIES, ...Object.keys(rules)];
const templates = Object.entries(physicalTemplates).map(([key, { category, label, fields }]) => {
  const primary = parents.find(name => name.toLowerCase() === category);
  if (!departments[primary] || !subcategories[key]) throw new Error('Missing catalogue path for ' + key);
  return { key, category, primary, department: departments[primary], subcategory: subcategories[key],
    label, fields, singleCategory: Object.hasOwn(rules, primary) };
});

function invalid(message, field = 'specifications') {
  throw Object.assign(new Error(message), { statusCode: 400, field });
}

const folded = value => value.trim().normalize('NFC').toLowerCase();
const fieldLabel = field => field.unit ? field.label + ' (' + field.unit + ')' : field.label;
function matchingRows(specifications, field) {
  const names = new Set([field.key, field.label, fieldLabel(field)].map(folded));
  return specifications.filter(row => typeof row?.key === 'string' && names.has(folded(row.key)));
}

// Never infer a selection from titles, search tags or a nearby category.
function legacyTemplates(primary, specifications, storedKey) {
  return templates.filter(t => t.category === folded(primary) && (!storedKey || t.key === storedKey))
    .map(t => {
      const savedValues = {};
      for (const field of t.fields) {
        const rows = matchingRows(specifications, field);
        if (rows.length === 1 && typeof rows[0].value === 'string') savedValues[field.key] = rows[0].value;
      }
      return { ...t, savedValues };
    });
}

// Only the private, version-bound proposal is editable. Keep other facts and
// refuse ambiguous aliases instead of choosing one or silently deleting it.
function proposeLegacyType(product, key, supplied, storedKey) {
  if (supplied !== undefined) {
    if (!key || storedKey || !supplied || Object.getPrototypeOf(supplied) !== Object.prototype)
      invalid('Only add specifications for a newly selected product type.');
    const { fields } = getPhysicalTemplate(product.category[0], key);
    for (const [name, raw] of Object.entries(supplied)) {
      const field = fields.find(f => f.key === name);
      if (!field || typeof raw !== 'string' || !raw.trim() || raw.length > 500)
        invalid('Enter a valid value for each listed specification.');
      const rows = matchingRows(product.specifications, field);
      if (rows.length > 1) invalid('Resolve duplicate ' + field.label + ' values in the listing first.');
      const row = { key: fieldLabel(field), value: raw.trim() };
      if (rows.length) Object.assign(rows[0], row);
      else product.specifications.push(row);
    }
  }
  product.catalogue = key ? classify(product.category, key, product.specifications) : null;
}

function classify(categories, key, specifications, draft = false) {
  if (!Array.isArray(categories) || categories.some(c => typeof c !== 'string' || !c.trim())) {
    invalid('Choose a valid category.', 'category');
  }
  if (!categories.length) invalid('Select a primary category first.', 'category');
  if (new Set(categories.map(folded)).size !== categories.length)
    invalid('Select each category only once.', 'category');
  const template = getPhysicalTemplate(categories[0], key);
  const path = templates.find(t => t.key === key);
  if (!path || !template) invalid('Choose a listed product type.', 'templateKey');
  if (categories.length > 1 && (path.singleCategory ||
      categories.some(c => !ROLLOUT_CATEGORIES.some(label => folded(label) === folded(c))))) {
    invalid('Choose only compatible categories for this product type.', 'category');
  }

  if (!Array.isArray(specifications)) invalid('Use a list of specifications.');
  const attributes = {};
  for (const field of template.fields) {
    const rows = matchingRows(specifications, field);
    if (rows.length > 1) invalid('Enter ' + field.label + ' only once.');
    if (rows.length && typeof rows[0].value !== 'string') invalid('Check ' + field.label + '.');
    const value = rows[0]?.value.trim();
    if (!value) {
      if (!draft && field.required) invalid('Complete ' + field.label + ' for ' + template.label + '.');
      continue;
    }
    let typed = value;
    if (field.type === 'number') {
      if (!/^\d+$/.test(value)) invalid('Enter a whole number for ' + field.label + '.');
      typed = Number(value);
    }
    if (field.type === 'boolean') typed = new Map([['yes', true], ['no', false]]).get(folded(value));
    try {
      attributes[field.key] = normalizeCategoryAttribute(field, typed);
    } catch (error) {
      if (error.statusCode === 400) invalid(error.message);
      throw error;
    }
  }
  return { templateKey: key, department: path.department, category: path.primary,
    subcategory: path.subcategory, productType: template.label, attributes };
}

module.exports = { templates, classify, legacyTemplates, proposeLegacyType };
