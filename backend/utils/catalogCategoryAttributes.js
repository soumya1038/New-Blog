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

const categoryFields = (category) => {
  const key = category.trim().toLowerCase();
  return Object.hasOwn(categoryAttributeTemplates, key) ? categoryAttributeTemplates[key] : [];
};

const validateCategoryAttributes = (category, values) => {
  if (values === undefined) return undefined;
  const invalid = message => { throw Object.assign(new Error(message), { statusCode: 400 }); };
  if (!values || Object.getPrototypeOf(values) !== Object.prototype) invalid('Enter category attributes as an object.');

  const fields = categoryFields(category);
  for (const key of Object.keys(values)) {
    if (!fields.some(field => field.key === key)) invalid('An attribute does not belong to this primary category.');
  }
  return Object.fromEntries(fields.filter(({ key }) => Object.hasOwn(values, key)).map(field => {
    const value = values[field.key];
    if (field.type === 'number') {
      if (!Number.isSafeInteger(value) || value < field.min || value > field.max) {
        invalid(`${field.label} must be a whole number from ${field.min} to ${field.max}.`);
      }
      return [field.key, value];
    }
    const cleaned = typeof value === 'string' ? value.trim() : '';
    if (!cleaned || cleaned.length > field.maxLength || /[\x00-\x1f\x7f]/.test(cleaned)) {
      invalid(`${field.label} must contain 1 to ${field.maxLength} characters of text.`);
    }
    return [field.key, cleaned];
  }));
};

const categorySpecifications = (category, values) => categoryFields(category)
  .filter(({ key }) => values && Object.hasOwn(values, key))
  .map(({ key, label }) => ({ key, label, value: values[key] }));

module.exports = { categoryAttributeTemplates, categorySpecifications, validateCategoryAttributes };
