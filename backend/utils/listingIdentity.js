const limits = { brand: 100, manufacturer: 150, modelNumber: 120, condition: 80, safetyWarning: 2000 };
const conditions = new Set(['', 'New', 'Renewed / Refurbished', 'Used - Like New', 'Used - Good']);
const codes = new Set(['None', 'UPC', 'EAN', 'ISBN', 'GTIN']);

function invalid(field, message) {
  throw Object.assign(new Error(message), { field, statusCode: 400 });
}

function text(value, field, max) {
  if (typeof value !== 'string' || /[\p{Cs}\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value)) {
    invalid(field, 'Enter plain text.');
  }
  const clean = value.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (clean.length > max) invalid(field, `Use at most ${max} characters.`);
  return clean;
}

// Only accept the public form fields. Never merge arbitrary client objects into a reviewed product.
function listingIdentity(body, current) {
  const result = { ...(current?.toObject?.() || current) };
  for (const [field, max] of Object.entries(limits)) {
    if (body[field] === undefined) continue;
    const value = text(body[field], field, max);
    if (field === 'condition' && !conditions.has(value)) invalid(field, 'Choose a listed condition.');
    result[field] = value;
  }
  if (body.identifiers !== undefined) {
    let id = body.identifiers;
    if (typeof id === 'string') {
      try { id = JSON.parse(id); } catch { invalid('identifiers', 'Check the product identifier.'); }
    }
    if (!codes.has(id?.type)) invalid('identifiers', 'Choose a supported identifier type.');
    const value = id.type === 'None' ? '' : text(id.value, 'identifierValue', 100);
    result.identifier = { type: id.type, value };
  }
  const id = result.identifier;
  if (id?.type && id.type !== 'None' && !id.value && body.status !== 'draft') {
    invalid('identifierValue', 'Enter the product identifier or select None.');
  }
  return Object.keys(result).length ? result : undefined;
}

module.exports = { listingIdentity };
