const measurementKeys = ['weightGrams', 'lengthMm', 'widthMm', 'heightMm'];

const validMeasurement = value => Number.isSafeInteger(value) && value > 0;

const parseMeasurements = (value, field, label) => {
  if (value == null) return value;
  const invalid = message => { throw Object.assign(new Error(message), { statusCode: 400, field }); };
  if (Object.getPrototypeOf(value) !== Object.prototype || Object.keys(value).some(key => !measurementKeys.includes(key))) {
    invalid(`Use the weight, length, width and height fields for ${label.toLowerCase()} measurements.`);
  }
  const entries = measurementKeys.filter(key => Object.hasOwn(value, key)).map(key => {
    if (!validMeasurement(value[key])) {
      invalid(`${label} ${key.replace(/Grams$|Mm$/, '')} must be a positive whole number in ${key.endsWith('Mm') ? 'millimetres' : 'grams'}.`);
    }
    return [key, value[key]];
  });
  return entries.length ? Object.fromEntries(entries) : null;
};

const measurementFields = (variant, offer = variant) => {
  const result = {};
  for (const [key, value] of [['itemMeasurements', variant?.itemMeasurements], ['packageMeasurements', offer?.packageMeasurements]]) {
    if (!value) continue;
    const entries = measurementKeys.filter(field => value[field] !== undefined).map(field => [field, value[field]]);
    if (entries.length) result[key] = Object.fromEntries(entries);
  }
  return result;
};

const missingMeasurements = row => {
  for (const key of ['itemMeasurements', 'packageMeasurements']) {
    if (measurementKeys.some(field => !validMeasurement(row[key]?.[field]))) return key;
  }
  return null;
};

module.exports = { measurementKeys, validMeasurement, parseMeasurements, measurementFields, missingMeasurements };
