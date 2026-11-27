const { CatalogVariant, CatalogOffer } = require('../models/catalogFoundation');
const { newIdentity, QUERY_TIMEOUT_MS } = require('./catalogFoundationService');
const { buildCatalogVariantOptions, normalizeVariantAxes, isCustomOptionKey, optionsForStorage, DEFAULT_VARIANT_KEY, MAX_PRODUCT_VARIANTS } = require('../utils/catalogVariantOptions');
const { MIN_RETURN_WINDOW_DAYS } = require('../utils/catalogQcPolicy');
const { normalizeSellerSku, offerWithSkuReservation } = require('../utils/catalogSellerSku');

const fail = (statusCode, message) => { throw Object.assign(new Error(message), { statusCode }); };
const { measurementFields } = require('../utils/catalogMeasurements');
const { validateCatalogPriceOrder } = require('../utils/catalogOfferPricing');

const byKey = (a, b) => (a.key > b.key) - (a.key < b.key);

const parseVariantOffers = (category, axes, offers, parseOffer, templateKey) => {
  const normalizedAxes = normalizeVariantAxes(category, axes, templateKey);
  const matrix = buildCatalogVariantOptions(category, normalizedAxes, templateKey);
  const explicit = Array.isArray(axes) && axes.length > 0;
  if (!explicit) {
    if (offers !== undefined) fail(400, 'Choose variant options before supplying variant offers.');
    return undefined;
  }
  if (!Array.isArray(offers) || !offers.length || offers.length > matrix.length) {
    fail(400, 'Supply an offer for at least one enabled combination.');
  }
  const combinations = new Map(matrix.map(row => [row.key, row]));
  const seen = new Set();
  const skus = new Set();
  const rows = Array.from(offers, row => {
    const options = row?.options;
    if (!options || Object.getPrototypeOf(options) !== Object.prototype || Object.keys(options).length !== axes.length) {
      fail(400, 'An offer must specify values for every selected variant option.');
    }
    const [candidate] = buildCatalogVariantOptions(category, normalizedAxes.map(axis => ({ ...axis, values: [options[axis.key]] })), templateKey);
    const combination = combinations.get(candidate.key);
    if (!combination || seen.has(candidate.key)) fail(400, 'Choose a distinct enabled combination from the variant options.');
    const { itemMeasurements, ...offer } = parseOffer(row);
    const sku = normalizeSellerSku(offer.sellerSku);
    if (skus.has(sku)) fail(400, 'Enter a different SKU for each enabled combination.');
    seen.add(candidate.key);
    skus.add(sku);
    return { ...combination, offer, ...(itemMeasurements !== undefined && { itemMeasurements }) };
  }).sort(byKey);
  return { axes: normalizedAxes, rows };
};

const saveVariantOffers = async (draft, { axes, rows }, session) => {
  const { productId, sellerId } = draft;
  const filter = { productId, key: { $in: rows.map(row => row.key) } };
  const variants = await CatalogVariant.find(filter).session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  const byVariantKey = new Map(variants.map(variant => [variant.key, variant]));
  const newVariants = rows.filter(row => !byVariantKey.has(row.key)).map(row => ({
    ...newIdentity('LKV'), productId, key: row.key, optionValues: optionsForStorage(row.options), itemMeasurements: row.itemMeasurements,
  }));
  if (newVariants.length) {
    const existingCount = await CatalogVariant.countDocuments({ productId, key: { $ne: DEFAULT_VARIANT_KEY } })
      .session(session).maxTimeMS(QUERY_TIMEOUT_MS);
    if (existingCount + newVariants.length > MAX_PRODUCT_VARIANTS) {
      fail(409, `This pilot product has reached its ${MAX_PRODUCT_VARIANTS} saved variant limit. Reuse existing options.`);
    }
    await CatalogVariant.insertMany(newVariants, { session });
  }
  const updates = rows.filter(row => row.itemMeasurements !== undefined && byVariantKey.has(row.key)).map(row => ({
    updateOne: { filter: { _id: byVariantKey.get(row.key)._id, productId }, update: { $set: { itemMeasurements: row.itemMeasurements } } },
  }));
  if (updates.length) await CatalogVariant.bulkWrite(updates, { session });
  for (const variant of newVariants) byVariantKey.set(variant.key, variant);

  const variantIds = [...byVariantKey.values()].map(variant => variant._id);
  const existing = await CatalogOffer.find({ productId, sellerId, variantId: { $in: variantIds } })
    .session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  const byVariantId = new Map(existing.map(offer => [offer.variantId, offer]));
  const ids = [];
  const operations = rows.map(row => {
    const variantId = byVariantKey.get(row.key)._id;
    const current = byVariantId.get(variantId);
    validateCatalogPriceOrder({
      ...row.offer, floorPricePaise: Object.hasOwn(row.offer, 'floorPricePaise') ? row.offer.floorPricePaise : current?.floorPricePaise,
    });
    const offer = offerWithSkuReservation({
      ...row.offer, returnWindowDays: row.offer.returnWindowDays ?? current?.returnWindowDays ?? MIN_RETURN_WINDOW_DAYS,
    });
    if (current) {
      ids.push(current._id);
      return { updateOne: { filter: { _id: current._id, sellerId }, update: { $set: offer } } };
    }
    const identity = newIdentity('LKO');
    ids.push(identity._id);
    return { insertOne: { document: { ...identity, ...offer, productId, sellerId, variantId } } };
  });
  await CatalogOffer.bulkWrite(operations, { session });
  draft.variantAxes = axes;
  draft.variantOfferIds = ids;
};

const readVariantOffers = async (draft, category, session, templateKey) => {
  if (!draft.variantOfferIds?.length) return undefined;
  const matrix = new Map(buildCatalogVariantOptions(category, draft.variantAxes, templateKey).map(row => [row.key, row.options]));
  const customOptionLabels = draft.variantAxes.filter(axis => isCustomOptionKey(axis.key)).map(({ key, label }) => ({ key, label }));
  const offers = await CatalogOffer.find({ _id: { $in: draft.variantOfferIds }, productId: draft.productId, sellerId: draft.sellerId })
    .session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  const variants = await CatalogVariant.find({ _id: { $in: offers.map(offer => offer.variantId) }, productId: draft.productId })
    .session(session).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  const byId = new Map(variants.map(variant => [variant._id, variant]));
  if (offers.length !== draft.variantOfferIds.length || variants.length !== offers.length) {
    throw new Error('Catalog variant offer reference is missing.');
  }
  return offers.map(offer => {
    const variant = byId.get(offer.variantId);
    const options = matrix.get(variant.key);
    if (!options) throw new Error('Catalog variant no longer matches the draft options.');
    return {
      offerId: offer._id, variantId: variant._id, key: variant.key, options, lvid: variant.publicId, loid: offer.publicId,
      ...(customOptionLabels.length && { customOptionLabels }),
      ...measurementFields(variant, offer),
      sellerSku: offer.sellerSku, sellingPricePaise: offer.sellingPricePaise, mrpPaise: offer.mrpPaise ?? null,
      ...(offer.floorPricePaise != null && { floorPricePaise: offer.floorPricePaise }),
      stock: offer.stock, returnWindowDays: offer.returnWindowDays ?? MIN_RETURN_WINDOW_DAYS,
    };
  }).sort(byKey);
};

module.exports = { parseVariantOffers, saveVariantOffers, readVariantOffers };
