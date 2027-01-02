const text = (key, label, maxLength) => ({ key, label, type: 'text', maxLength });
const material = text('material', 'Material', 120);

const categoryAttributeTemplates = {
  'handmade and local goods': [material],
  'books and stationery': [
    text('isbn', 'ISBN', 32),
    text('author', 'Author', 120),
    text('publisher', 'Publisher', 120),
    text('edition', 'Edition', 80),
    text('language', 'Language', 80),
    { key: 'pageCount', label: 'Page count', type: 'number', min: 1, max: 100000 },
  ],
  'home decor': [material, text('roomType', 'Room type', 80)],
};

const choice = (key, label, presets) => ({ ...text(key, label, 48), presets });
const whole = (key, label, min, max, unit) => ({ key, label, type: 'number', min, max, ...(unit && { unit }) });
const yesNo = (key, label) => ({ key, label, type: 'boolean' });
const requiredChoice = (key, label, values) => ({ key, label, type: 'enum', values, required: true });
const connection = requiredChoice('connection', 'Connection', ['Wired', 'Wireless', 'Wired and wireless']);
const garmentFabric = requiredChoice('fabricGroup', 'Main fabric', ['Cotton', 'Linen', 'Wool', 'Silk', 'Synthetic', 'Blend', 'Other']);
const shoeClosure = requiredChoice('fastening', 'Fastening', ['Lace-up', 'Slip-on', 'Strap', 'Buckle', 'Zip', 'Other']);
const axis = (key, label, presets, type = 'text', min = 1, max = 100) => ({
  key, label, presets, type, ...(type === 'number' && { min, max }),
});
const color = axis('color', 'Color', ['Black', 'White', 'Blue', 'Brown', 'Green', 'Red']);
const pack = axis('packQuantity', 'Pack quantity', ['1', '2', '3', '5', '10'], 'number');
const dimension = axis('size', 'Size', ['Small', 'Medium', 'Large']);
const layout = choice('pageLayout', 'Page layout', ['Ruled', 'Plain', 'Dotted', 'Grid']);
const closure = choice('closure', 'Closure', ['Zip', 'Snap', 'Open fold']);
const walletMaterial = choice('material', 'Outer material', ['Leather', 'Canvas', 'Synthetic']);
const slots = whole('cardSlots', 'Card slots', 0, 40);
const pockets = whole('pocketCount', 'Other pockets', 0, 30);

// Keep an existing key and its fields available when introducing a new version.
const physicalTemplates = {
  'gaming-mouse-v1': {
    category: 'electronics', label: 'Gaming mouse',
    fields: [connection, whole('maxDpi', 'Maximum sensitivity', 1, 100000, 'DPI'),
      whole('buttonCount', 'Button count', 1, 64), yesNo('leftHanded', 'Left-handed mode')],
    axes: [color],
  },
  'keyboard-v1': {
    category: 'electronics', label: 'Keyboard',
    fields: [connection, requiredChoice('keyboardSwitch', 'Switch type', ['Mechanical', 'Membrane', 'Optical', 'Other']),
      whole('keyCount', 'Key count', 1, 250)],
    axes: [color],
  },
  'charging-module-v1': {
    category: 'electronics', label: 'Charging module',
    fields: [requiredChoice('inputPort', 'Input port', ['USB-C', 'Micro USB', 'DC jack', 'Solder pads', 'Other']),
      whole('outputPowerMw', 'Rated output power', 1, 1000000, 'mW')],
    axes: [pack],
  },
  'motor-controller-v1': {
    category: 'electronics', label: 'Motor speed controller',
    fields: [requiredChoice('motorType', 'Supported motor type', ['Brushed DC', 'Brushless DC', 'AC', 'Stepper', 'Other']),
      whole('maxCurrentMa', 'Maximum rated current', 1, 1000000, 'mA')],
    axes: [pack],
  },
  'rechargeable-torch-v1': {
    category: 'electronics', label: 'Rechargeable torch',
    fields: [requiredChoice('chargeMethod', 'Charging method', ['USB', 'Mains plug', 'Charging dock', 'External charger', 'Other']),
      yesNo('replaceableBattery', 'Replaceable battery')],
    axes: [color],
  },
  'headphones-v1': {
    category: 'electronics', label: 'Headphones',
    fields: [connection, requiredChoice('earFit', 'Wearing style', ['In-ear', 'On-ear', 'Over-ear', 'Open-ear']),
      yesNo('microphone', 'Built-in microphone')],
    axes: [color],
  },
  'shirt-v1': {
    category: 'clothing', label: 'Shirt',
    fields: [garmentFabric, requiredChoice('sleeveLength', 'Sleeve length', ['Sleeveless', 'Short', 'Three-quarter', 'Long'])],
    axes: [dimension, color],
  },
  'trousers-v1': {
    category: 'clothing', label: 'Trousers',
    fields: [garmentFabric, requiredChoice('legCut', 'Leg cut', ['Straight', 'Slim', 'Wide', 'Tapered', 'Other'])],
    axes: [dimension, color],
  },
  'sneakers-v1': {
    category: 'footwear', label: 'Sneakers',
    fields: [shoeClosure, requiredChoice('shoeUse', 'Intended use', ['Everyday', 'Walking', 'Running', 'Training', 'Other'])],
    axes: [dimension, color],
  },
  'sandals-v1': {
    category: 'footwear', label: 'Sandals',
    fields: [shoeClosure, yesNo('heelStrap', 'Heel strap')],
    axes: [dimension, color],
  },
  'bookmark-v1': {
    category: 'handmade and local goods', label: 'Handmade bookmark',
    fields: [
      choice('material', 'Material', ['Paper', 'Wood', 'Fabric', 'Leather']),
      choice('craftTechnique', 'Craft technique', ['Hand-painted', 'Printed', 'Embroidered']),
      choice('finish', 'Finish', ['Matte', 'Glossy', 'Natural']),
      whole('lengthMm', 'Length', 1, 500, 'mm'), whole('widthMm', 'Width', 1, 500, 'mm'),
      text('care', 'Care instructions', 240),
    ],
    axes: [axis('design', 'Design', ['Plain', 'Floral', 'Geometric']), dimension, color, pack],
  },
  'printed-book-v1': {
    category: 'books and stationery', label: 'Printed book',
    fields: [...categoryAttributeTemplates['books and stationery'], choice('binding', 'Binding', ['Paperback', 'Hardback'])],
    axes: [pack],
  },
  'notebook-v1': {
    category: 'books and stationery', label: 'Notebook',
    fields: [
      whole('pageCount', 'Page count', 1, 100000), whole('paperWeightGsm', 'Paper weight', 30, 300, 'g/m²'),
      layout, choice('coverType', 'Cover type', ['Softcover', 'Hardcover']),
      whole('widthMm', 'Width', 1, 500, 'mm'), whole('heightMm', 'Height', 1, 600, 'mm'),
    ],
    axes: [axis('size', 'Size', ['A4', 'A5', 'A6', 'B5']), { ...layout, maxLength: undefined }, color, pack],
  },
  'cushion-cover-v1': {
    category: 'home decor', label: 'Cushion cover',
    fields: [
      choice('material', 'Fabric', ['Cotton', 'Linen', 'Polyester']),
      choice('shape', 'Shape', ['Square', 'Rectangle', 'Round']),
      choice('size', 'Fits cushion size', ['40 × 40 cm', '45 × 45 cm', '50 × 50 cm']),
      choice('closure', 'Closure', ['Zip', 'Envelope', 'Buttons']),
      text('care', 'Care instructions', 240), yesNo('insertIncluded', 'Insert included'),
    ],
    axes: [axis('size', 'Fit size', ['40 × 40 cm', '45 × 45 cm', '50 × 50 cm']), color,
      axis('pattern', 'Pattern', ['Solid', 'Striped', 'Floral'])],
  },
  'wallet-v1': {
    category: 'handmade and local goods', label: 'Wallet',
    fields: [
      walletMaterial, choice('liningMaterial', 'Lining material', ['Cotton', 'Polyester', 'Leather', 'Unlined']),
      closure, slots, pockets, yesNo('idWindow', 'ID window'), yesNo('rfidProtection', 'RFID protection'),
    ],
    axes: [axis(walletMaterial.key, walletMaterial.label, walletMaterial.presets),
      axis(closure.key, closure.label, closure.presets), color, axis('size', 'Fit', ['Compact', 'Standard', 'Long']),
      { ...slots, presets: ['2', '4', '6', '8', '10'] }, { ...pockets, presets: ['0', '1', '2', '3', '4'] }],
  },
};

const templateError = (message, field = 'templateKey') => Object.assign(new Error(message), { statusCode: 400, field });

const getPhysicalTemplate = (category, key) => {
  if (key == null) return undefined;
  const template = typeof key === 'string' && Object.hasOwn(physicalTemplates, key) && physicalTemplates[key];
  if (!template || template.category !== category.trim().toLowerCase()) {
    throw templateError('Choose a product type that belongs to this category.');
  }
  return template;
};

const categoryFields = (category, templateKey) => {
  const template = getPhysicalTemplate(category, templateKey);
  if (template) return template.fields;
  const key = category.trim().toLowerCase();
  return Object.hasOwn(categoryAttributeTemplates, key) ? categoryAttributeTemplates[key] : [];
};

const normalizeCategoryAttribute = (field, value) => {
  const invalid = message => { throw templateError(message, `specification:${field.key}`); };
  if (field.type === 'enum') {
    if (!field.values.includes(value)) invalid(`Choose a listed value for ${field.label}.`);
    return value;
  }
  if (field.type === 'boolean') {
    if (typeof value !== 'boolean') invalid(`Choose Yes or No for ${field.label.toLowerCase()}.`);
    return value;
  }
  if (field.type === 'number') {
    if (!Number.isSafeInteger(value) || value < field.min || value > field.max) {
      invalid(`${field.label} must be a whole number from ${field.min} to ${field.max}.`);
    }
    return value;
  }
  const cleaned = typeof value === 'string' ? value.trim() : '';
  if (!cleaned || cleaned.length > field.maxLength || /[\x00-\x1f\x7f]/.test(cleaned)) {
    invalid(`${field.label} must contain 1 to ${field.maxLength} characters of text.`);
  }
  return cleaned;
};

const validateCategoryAttributes = (category, values, templateKey) => {
  if (values === undefined) return undefined;
  const invalid = (message, field) => { throw templateError(message, field ? `specification:${field}` : 'specifications'); };
  if (!values || Object.getPrototypeOf(values) !== Object.prototype) invalid('Enter category attributes as an object.');

  const fields = categoryFields(category, templateKey);
  for (const key of Object.keys(values)) {
    if (!fields.some(field => field.key === key)) invalid('This specification does not belong to the selected product type.');
  }
  return Object.fromEntries(fields.filter(({ key }) => Object.hasOwn(values, key))
    .map(field => [field.key, normalizeCategoryAttribute(field, values[field.key])]));
};

const categorySpecifications = (category, values, templateKey) => categoryFields(category, templateKey)
  .filter(({ key }) => values && Object.hasOwn(values, key))
  .map(({ key, label, unit }) => ({ key, label, value: values[key], ...(unit && { unit }) }));

module.exports = { categoryAttributeTemplates, physicalTemplates, getPhysicalTemplate, categorySpecifications,
  validateCategoryAttributes, normalizeCategoryAttribute };
