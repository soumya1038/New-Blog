export const measureFields = [['weightGrams', 'Weight (g)'], ['lengthMm', 'Length (mm)'], ['widthMm', 'Width (mm)'], ['heightMm', 'Height (mm)']];
export const fieldKey = (field, variantId) => variantId ? `${variantId}:${field}` : field;
export const fieldAnchor = (field, variantId) => `apie-edit-${fieldKey(field, variantId)}`;
const decimal = value => value == null ? '' : (value / 100).toFixed(2).replace(/\.00$/, '');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const stringValues = fields => Object.fromEntries(Object.entries(fields || {}).map(([key, value]) => [key, String(value)]));

export const activeSellerClaims = claims => {
  const superseded = new Set(claims.map(claim => claim.supersedes).filter(Boolean));
  return claims.filter(claim => claim.source === 'seller_confirmed' && !claim.withdrawn && !superseded.has(claim.id));
};

export const newOffer = (returnWindow, id = globalThis.crypto.randomUUID()) => ({
  id, options: {}, sellerSku: '', sellingPrice: '', mrp: '', floorPrice: '', stock: '', returnWindowDays: String(returnWindow),
  itemMeasurements: {}, packageMeasurements: {},
});

export const listingForm = (draft, limits) => {
  const { listing, claims } = draft;
  return {
    facts: Object.fromEntries(activeSellerClaims(claims).map(claim => [fieldKey(claim.field, claim.variantId), String(claim.value)])),
    axes: (listing.variantAxes || []).map(axis => axis.key),
    offers: listing.offers.length ? listing.offers.map(offer => ({
      ...newOffer(limits.minReturnWindowDays, offer.variantId), key: offer.key, variantId: offer.variantId,
      options: stringValues(offer.options), sellerSku: offer.sellerSku, stock: String(offer.stock),
      sellingPrice: decimal(offer.sellingPricePaise), mrp: decimal(offer.mrpPaise), floorPrice: decimal(offer.floorPricePaise),
      returnWindowDays: String(offer.returnWindowDays), itemMeasurements: stringValues(offer.itemMeasurements),
      packageMeasurements: stringValues(offer.packageMeasurements),
    })) : [newOffer(limits.minReturnWindowDays, 'default')],
    origin: { countryCode: listing.origin?.countryCode || '',
      importedStock: listing.origin?.importedStock == null ? '' : String(listing.origin.importedStock) },
    delivery: { ...listing.delivery, dispatchCountryCode: listing.delivery?.dispatchCountryCode || '', scope: listing.delivery?.scope || '',
      method: listing.delivery?.method || '', dispatchPincode: listing.delivery?.dispatchPincode || '',
      destinationPincodes: (listing.delivery?.destinationPincodes || []).join(', ') },
    packageKind: listing.packageContents?.kind || '',
    tags: (listing.searchKeywords || []).join(', '),
    photos: listing.photos.map(({ photoId, alt, variantKeys }) => ({ photoId, alt, variantKeys: variantKeys || [] })),
    galleries: listing.variantGalleries || [],
  };
};

export const restoreListingEdits = ({ form, baseline }, latest) => {
  if (!baseline) return form;
  const restored = { ...latest, facts: { ...latest.facts } };
  for (const [key, value] of Object.entries(form.facts)) {
    if (value !== baseline.facts[key]) restored.facts[key] = value;
  }
  for (const [key, value] of Object.entries(form)) {
    if (key !== 'facts' && !same(value, baseline[key])) restored[key] = value;
  }
  return restored;
};

const invalid = (field, message) => { throw Object.assign(new Error(message), { field }); };
export const paise = (text, field) => {
  if (!/^\d+(?:\.\d{1,2})?$/.test(text.trim())) invalid(field, 'Enter a rupee amount with up to two decimal places.');
  const [rupees, fraction = ''] = text.trim().split('.');
  const amount = Number(rupees) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(amount)) invalid(field, 'Enter a smaller rupee amount.');
  return amount;
};

const whole = (text, field, minimum) => {
  const number = Number(text);
  if (!/^\d+$/.test(text.trim()) || !Number.isSafeInteger(number) || number < minimum) {
    invalid(field, `Enter a whole number of at least ${minimum}.`);
  }
  return number;
};

const offerPayload = row => {
  const id = row.variantId;
  if (!row.sellerSku.trim()) invalid(fieldKey('sellerSku', id), 'Enter a seller SKU.');
  const optionalPrice = key => row[key].trim() ? paise(row[key], fieldKey(key, id)) : null;
  const measures = key => Object.fromEntries(Object.entries(row[key]).filter(([, value]) => value.trim())
    .map(([field, value]) => [field, whole(value, fieldKey(key, id), 1)]));
  return {
    sellerSku: row.sellerSku.trim(), sellingPricePaise: paise(row.sellingPrice, fieldKey('sellingPrice', id)),
    mrpPaise: optionalPrice('mrp'), floorPricePaise: optionalPrice('floorPrice'), stock: whole(row.stock, fieldKey('stock', id), 0),
    returnWindowDays: whole(row.returnWindowDays, fieldKey('returnWindowDays', id), 1),
    itemMeasurements: measures('itemMeasurements'), packageMeasurements: measures('packageMeasurements'),
  };
};

const claimChanges = (form, baseline, draft) => {
  const claims = activeSellerClaims(draft.claims);
  return Object.entries(form.facts).flatMap(([key, value]) => {
    if (value === baseline.facts[key]) return [];
    const [variantId, field] = key.includes(':') ? key.split(':') : [undefined, key];
    if (variantId && !form.offers.some(offer => offer.variantId === variantId)) return [];
    const spec = draft.schema.fields.find(item => item.key === field);
    if (!spec) return [];
    const previous = claims.filter(claim => claim.field === field && claim.variantId === variantId);
    const target = { field, ...(variantId && { variantId }) };
    if (!value.trim()) return previous.map(claim => ({ ...target, supersedes: claim.id, withdraw: true }));
    const typed = spec.type === 'boolean' ? value === 'true' : spec.type === 'number' ? Number(value) : value;
    if (spec.type === 'number' && !Number.isSafeInteger(typed)) invalid(key, 'Enter a whole number.');
    const first = previous.at(-1);
    return [...previous.slice(0, -1).map(claim => ({ ...target, supersedes: claim.id, withdraw: true })),
      { ...target, value: typed, ...(first && { supersedes: first.id }) }];
  });
};

export const buildEdit = (form, baseline, draft) => {
  const body = {};
  const claims = claimChanges(form, baseline, draft);
  if (claims.length > 16) invalid('facts', 'Save up to 16 claim changes at a time.');
  if (claims.length) body.claims = claims;
  const offersChanged = !same(form.offers, baseline.offers) || !same(form.axes, baseline.axes);
  if (offersChanged) {
    if (form.axes.length) {
      const fields = draft.schema.axes.filter(axis => form.axes.includes(axis.key));
      const rows = form.offers.map(row => ({
        ...offerPayload(row),
        options: Object.fromEntries(fields.map(axis => {
          const value = row.options[axis.key]?.trim();
          if (!value) invalid('offers', `Enter ${axis.label} for every enabled variant.`);
          return [axis.key, axis.type === 'number' ? whole(value, 'offers', 1) : value];
        })),
      }));
      body.variantAxes = fields.map(({ key }) => ({ key, values: [...new Set(rows.map(row => row.options[key]))] }));
      body.variantOffers = rows;
    } else {
      body.offer = offerPayload(form.offers[0]);
    }
  }
  if (!same(form.origin, baseline.origin)) body.origin = {
    countryCode: form.origin.countryCode || null, importedStock: form.origin.importedStock === '' ? null : form.origin.importedStock === 'true',
  };
  if (!same(form.delivery, baseline.delivery)) {
    const { dispatchCountryCode, scope, method, dispatchPincode, destinationPincodes, sellingStates } = form.delivery;
    body.delivery = { dispatchCountryCode: dispatchCountryCode || null, scope: scope || null,
      ...(method && { method, dispatchPincode: dispatchPincode || undefined,
        ...(method === 'seller_managed' && { destinationPincodes: destinationPincodes.split(',').map(pin => pin.trim()).filter(Boolean) }),
        ...(sellingStates && { sellingStates }) }) };
  }
  if (form.packageKind !== baseline.packageKind && form.packageKind) body.packageContents = { kind: form.packageKind };
  if (form.tags !== baseline.tags) body.searchKeywords = form.tags.split(',').map(tag => tag.trim()).filter(Boolean);

  const currentKeys = form.axes.length ? form.offers.map(offer => offer.key).filter(Boolean) : [];
  const photos = form.photos.map(row => ({ ...row, variantKeys: row.variantKeys.filter(key => currentKeys.includes(key)) }));
  if (!same(photos, baseline.photos) || !same(form.galleries, baseline.galleries)) {
    body.photoIds = photos.map(row => row.photoId);
    body.photoDetails = photos;
    if (form.axes.length && currentKeys.length) {
      body.variantGalleries = currentKeys.map(variantKey => {
        const members = photos.filter(photo => photo.variantKeys.includes(variantKey)).map(row => row.photoId);
        const order = form.galleries.find(row => row.variantKey === variantKey)?.photoIds || [];
        return { variantKey, photoIds: [...order.filter(id => members.includes(id)), ...members.filter(id => !order.includes(id))] };
      });
    }
  }
  return body;
};
