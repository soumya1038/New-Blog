import { MAX_BULLET_POINTS, MIN_PHYSICAL_RETURN_WINDOW_DAYS } from './constants';

export const createDefaultForm = () => ({
  // basic
  type: '',
  title: '',
  description: '',
  specifications: [{ key: '', value: '' }],
  category: [],
  templateKey: '',

  // attributes (Amazon-style item specifics)
  brand: '',
  manufacturer: '',
  modelNumber: '',
  bulletPoints: [''],
  identifierType: 'None',
  identifierValue: '',
  searchKeywords: '',
  condition: 'New',
  warranty: '',
  countryOfOrigin: 'India',
  safetyWarning: '',

  // pricing
  price: '',
  compareAtPrice: '',
  currency: 'INR',
  isFree: false,

  // marketing
  seoTitle: '',
  seoDescription: '',
  promoBanner: '',
  badges: [],
  faqs: [],

  // digital
  maxDownloads: 5,

  // physical
  stock: '',
  minimumOrderQuantity: 1,
  sku: '',
  weight: '',
  dimensionL: '',
  dimensionW: '',
  dimensionH: '',
  estimatedDeliveryDays: 7,
  returnWindowDays: MIN_PHYSICAL_RETURN_WINDOW_DAYS,
  shippingZones: ['India'],

  // variants (physical only)
  variantsEnabled: false,
  variantAttributes: [],
  variantCombinations: [],

  // service
  deliveryDays: 3,
  revisions: 1,
  includes: '',
  excludes: '',

  // external
  externalUrl: '',
  externalPlatform: 'Other',

  // A+ content
  aplusTier: 'basic',
  aplusModules: [],
});

export const createPreviewImage = (file) => ({
  file,
  preview: URL.createObjectURL(file),
});

// After restoring File objects from IndexedDB, blob: preview URLs need to be
// regenerated (they don't survive a page/session boundary).
export const rehydrateImageList = (images) =>
  (images || []).map((image) =>
    (isBlobLike(image?.file) && !image.preview) ? { file: image.file, preview: URL.createObjectURL(image.file) } : image
  );

export const isBlobLike = (value) => typeof Blob !== 'undefined' && value instanceof Blob;

export const hasText = (value) => String(value || '').trim().length > 0;

const normalizeSpecKey = (value) => String(value || '').trim().toLowerCase();

export const templateFieldLabel = (field) =>
  field?.unit ? `${field.label} (${field.unit})` : String(field?.label || '');

export const findTemplateSpecIndices = (specifications, fields) => {
  const rows = Array.isArray(specifications) ? specifications : [];
  const fieldList = Array.isArray(fields) ? fields : [];
  const indices = fieldList.map(() => -1);
  const used = new Set();

  const assign = (predicate) => {
    fieldList.forEach((field, fieldIndex) => {
      if (indices[fieldIndex] !== -1) return;
      const rowIndex = rows.findIndex((row, index) => !used.has(index) && row && predicate(row, field));
      if (rowIndex !== -1) {
        indices[fieldIndex] = rowIndex;
        used.add(rowIndex);
      }
    });
  };

  assign((row, field) => Boolean(row.templateField) && row.templateField === field.key);
  assign((row, field) => {
    const key = normalizeSpecKey(row.key);
    const fullLabel = normalizeSpecKey(templateFieldLabel(field));
    return Boolean(fullLabel) && key === fullLabel;
  });
  assign((row, field) => {
    const key = normalizeSpecKey(row.key);
    const baseLabel = normalizeSpecKey(field.label);
    return Boolean(baseLabel) && key === baseLabel;
  });
  assign((row, field) => {
    const key = normalizeSpecKey(row.key);
    const machineKey = normalizeSpecKey(field.key);
    return Boolean(machineKey) && key === machineKey;
  });

  return indices;
};

export const templateNumberError = (field, value) => {
  if (field.type !== 'number' || !String(value ?? '').trim()) return '';
  const number = Number(value);
  const hasMin = typeof field.min === 'number' && Number.isFinite(field.min);
  const hasMax = typeof field.max === 'number' && Number.isFinite(field.max);
  if (Number.isSafeInteger(number) && (!hasMin || number >= field.min) && (!hasMax || number <= field.max)) {
    return '';
  }
  if (hasMin && hasMax) return `${field.label} must be a whole number from ${field.min} to ${field.max}.`;
  if (hasMin) return `${field.label} must be a whole number of at least ${field.min}.`;
  if (hasMax) return `${field.label} must be a whole number of at most ${field.max}.`;
  return `${field.label} must be a whole number.`;
};

export const templateFieldError = (field, value) => {
  if (!field) return '';
  const trimmed = String(value ?? '').trim();
  if (!trimmed) {
    return field.required ? `${field.label} is required.` : '';
  }
  if (field.type === 'number') return templateNumberError(field, trimmed);
  if (field.type === 'enum') {
    if (Array.isArray(field.values) && !field.values.includes(trimmed)) {
      return `Choose a valid option for ${field.label}.`;
    }
    return '';
  }
  if (field.type === 'boolean') {
    return trimmed === 'Yes' || trimmed === 'No'
      ? ''
      : `Choose Yes or No for ${field.label}.`;
  }
  if (field.type === 'text') {
    if (typeof field.maxLength === 'number' && Number.isFinite(field.maxLength) && trimmed.length > field.maxLength) {
      return `${field.label} must be ${field.maxLength} characters or fewer.`;
    }
  }
  return '';
};

export const specificationError = (template, specifications) => {
  const fields = Array.isArray(template?.fields) ? template.fields : [];
  if (!fields.length) return '';
  const rows = Array.isArray(specifications) ? specifications : [];
  const indices = findTemplateSpecIndices(rows, fields);
  for (let i = 0; i < fields.length; i += 1) {
    const index = indices[i];
    const message = templateFieldError(fields[i], index >= 0 ? rows[index]?.value : '');
    if (message) return message;
  }
  return '';
};

export const cleanSpecifications = (items) =>
  (items || [])
    .map((item) => ({ key: String(item.key || '').trim(), value: String(item.value || '').trim() }))
    .filter((item) => item.key || item.value);

export const cleanBulletPoints = (bullets) =>
  (bullets || [])
    .map((bullet) => String(bullet || '').trim())
    .filter(Boolean)
    .slice(0, MAX_BULLET_POINTS);

export const cleanFaqs = (faqs) =>
  (faqs || [])
    .map((faq) => ({ question: String(faq.question || '').trim(), answer: String(faq.answer || '').trim() }))
    .filter((faq) => faq.question && faq.answer);

export const getAPlusModules = (decoration) =>
  Array.isArray(decoration?.aPlusContent) ? decoration.aPlusContent : [];

export const getListingMetadata = (specifications) => {
  const metadata = (specifications || []).find((item) => item?.key === '__lekhon_listing_metadata')?.value;
  if (!metadata) return {};
  try {
    const parsed = JSON.parse(metadata);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

export const getFileSignature = (file) => {
  const source = file?.file || file;
  if (!isBlobLike(source)) return '';
  return [source.name || '', source.size || 0, source.type || '', source.lastModified || 0].join(':');
};

const cartesianProduct = (arrays) =>
  arrays.reduce((acc, curr) => acc.flatMap((prefix) => curr.map((value) => [...prefix, value])), [[]]);

// Rebuilds the variant combination matrix from the attribute/option list,
// preserving sku/price/stock/image overrides for combinations that still
// exist and dropping ones whose option values were removed.
export const buildVariantCombinations = (attributes, previousCombinations = []) => {
  const cleanedAttrs = (attributes || [])
    .map((attr) => ({
      name: String(attr.name || '').trim(),
      options: (attr.options || []).map((opt) => String(opt || '').trim()).filter(Boolean),
    }))
    .filter((attr) => attr.name && attr.options.length);

  if (!cleanedAttrs.length) return [];

  const combos = cartesianProduct(cleanedAttrs.map((attr) => attr.options));
  const previousByKey = new Map(
    (previousCombinations || []).map((combo) => [Object.values(combo.values || {}).join('__'), combo])
  );

  return combos.map((comboValues) => {
    const values = {};
    cleanedAttrs.forEach((attr, index) => { values[attr.name] = comboValues[index]; });
    const key = Object.values(values).join('__');
    const existing = previousByKey.get(key);

    return existing
      ? { ...existing, values }
      : {
          id: `var-${key}-${Math.random().toString(36).slice(2, 8)}`.replace(/\s+/g, '-'),
          values,
          sku: '',
          price: '',
          stock: '',
          images: [],
          active: true,
        };
  });
};

const hasProductWorkingInputDefaults = createDefaultForm();

export const hasProductWorkingInput = (form, images = [], digitalFile = null) => {
  if (images.length > 0 || digitalFile) return true;
  return Object.keys(hasProductWorkingInputDefaults).some(
    (key) => JSON.stringify(form[key] ?? '') !== JSON.stringify(hasProductWorkingInputDefaults[key] ?? '')
  );
};

export const serializeVariantsForUpload = (combinations, { price, compareAtPrice, isFree }) => {
  const files = [];
  const imageManifest = [];
  const listings = combinations.map(combo => {
    const variantImages = (combo.images || []).map(image => image.file).filter(isBlobLike);
    files.push(...variantImages);
    imageManifest.push({ variantId: combo.id, count: variantImages.length });
    return {
      id: combo.id,
      sku: combo.sku || '',
      price: isFree ? 0 : Number(combo.price === '' ? price : combo.price),
      compareAtPrice: isFree || !compareAtPrice ? null : Number(compareAtPrice),
      stock: parseInt(combo.stock, 10) || 0,
      active: Boolean(combo.active),
      values: combo.values,
    };
  });
  return { listings, imageManifest, files };
};

export const revokeVariantImages = (combinations) => {
  (combinations || []).forEach((combo) => (combo.images || []).forEach((image) => { if (image?.preview) URL.revokeObjectURL(image.preview); }));
};

export const getStepSignatures = (form, images = [], digitalFile = null) => ({
  category: JSON.stringify([form.category, form.templateKey]),
  basic: JSON.stringify({
    type: form.type,
    title: String(form.title || '').trim(),
    description: String(form.description || '').trim(),
    ...(form.type !== 'physical' && {
      specifications: cleanSpecifications(form.specifications),
      category: form.category || [],
    }),
  }),
  attributes: JSON.stringify({
    ...(form.type === 'physical' && { specifications: cleanSpecifications(form.specifications) }),
    brand: String(form.brand || '').trim(),
    manufacturer: String(form.manufacturer || '').trim(),
    modelNumber: String(form.modelNumber || '').trim(),
    bulletPoints: cleanBulletPoints(form.bulletPoints),
    identifierType: form.identifierType,
    identifierValue: String(form.identifierValue || '').trim(),
    ...(form.type !== 'physical' && { searchKeywords: String(form.searchKeywords || '').trim() }),
    condition: form.condition,
    warranty: String(form.warranty || '').trim(),
    countryOfOrigin: String(form.countryOfOrigin || '').trim(),
    safetyWarning: String(form.safetyWarning || '').trim(),
  }),
  images: images.map(getFileSignature).filter(Boolean).join('|'),
  variants: JSON.stringify({
    enabled: Boolean(form.variantsEnabled),
    attributes: form.variantAttributes || [],
    combinations: (form.variantCombinations || []).map((combo) => ({
      ...combo,
      images: (combo.images || []).map(getFileSignature).filter(Boolean),
    })),
  }),
  details: JSON.stringify({
    type: form.type,
    digitalFile: getFileSignature(digitalFile),
    stock: String(form.stock || '').trim(),
    minimumOrderQuantity: String(form.minimumOrderQuantity || '').trim(),
    sku: String(form.sku || '').trim(),
    weight: String(form.weight || '').trim(),
    dimensionL: String(form.dimensionL || '').trim(),
    dimensionW: String(form.dimensionW || '').trim(),
    dimensionH: String(form.dimensionH || '').trim(),
    estimatedDeliveryDays: String(form.estimatedDeliveryDays || '').trim(),
    returnWindowDays: String(form.returnWindowDays || '').trim(),
    shippingZones: form.shippingZones || [],
    deliveryDays: String(form.deliveryDays || '').trim(),
    revisions: String(form.revisions || '').trim(),
    includes: String(form.includes || '').trim(),
    excludes: String(form.excludes || '').trim(),
    externalUrl: String(form.externalUrl || '').trim(),
    externalPlatform: String(form.externalPlatform || '').trim(),
  }),
  pricing: JSON.stringify({
    isFree: Boolean(form.isFree),
    price: String(form.price || '').trim(),
    compareAtPrice: String(form.compareAtPrice || '').trim(),
    currency: form.currency,
  }),
  marketing: JSON.stringify({
    ...(form.type === 'physical' && { searchKeywords: form.searchKeywords }),
    seoTitle: String(form.seoTitle || '').trim(),
    seoDescription: String(form.seoDescription || '').trim(),
    promoBanner: String(form.promoBanner || '').trim(),
    badges: form.badges || [],
    faqs: cleanFaqs(form.faqs),
  }),
  aplus: JSON.stringify({
    tier: form.aplusTier,
    moduleCount: (form.aplusModules || []).length,
    modules: (form.aplusModules || []).map((module) => module.id),
  }),
});

export const getCompletedSteps = (form, images = [], digitalFile = null) => {
  const completed = [];
  if (form.type === 'physical' && form.category.length) completed.push('category');

  if (hasText(form.type) && hasText(form.title)) completed.push('basic');

  if (hasText(form.brand) || cleanBulletPoints(form.bulletPoints).length > 0 ||
    (form.type === 'physical' && cleanSpecifications(form.specifications).length)) {
    completed.push('attributes');
  }

  if (images.length > 0) completed.push('images');

  if (form.type === 'physical' && form.variantsEnabled && (form.variantCombinations || []).length > 0) {
    completed.push('variants');
  }

  if (form.type === 'digital' && isBlobLike(digitalFile)) completed.push('details');
  if (
    form.type === 'physical' &&
    hasText(form.weight) && hasText(form.dimensionL) && hasText(form.dimensionW) && hasText(form.dimensionH) &&
    (form.variantsEnabled ? (form.variantCombinations || []).length > 0 : hasText(form.stock))
  ) {
    completed.push('details');
  }
  if (form.type === 'service' && hasText(form.deliveryDays) && String(form.revisions ?? '').trim() !== '') {
    completed.push('details');
  }
  if (form.type === 'external' && hasText(form.externalUrl)) completed.push('details');

  if (form.isFree || hasText(form.price)) completed.push('pricing');

  if ((form.type === 'physical' && hasText(form.searchKeywords)) || hasText(form.promoBanner) || hasText(form.seoTitle) || hasText(form.seoDescription) || (form.badges || []).length > 0 || cleanFaqs(form.faqs).length > 0) {
    completed.push('marketing');
  }

  if ((form.aplusModules || []).length > 0) completed.push('aplus');

  return completed;
};
