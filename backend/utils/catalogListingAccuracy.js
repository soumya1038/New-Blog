const { createHash } = require('node:crypto');
const { optionsForStorage } = require('./catalogVariantOptions');
const { measurementFields } = require('./catalogMeasurements');

const packageContentsSnapshot = ({ kind, components }) => ({
  kind,
  components: (components || []).map(({ name, category, quantity, countryCode, importedStock }) => ({
    name, category, quantity, countryCode, importedStock,
  })),
});

const variantOfferSnapshots = rows => rows?.map(({ offerId, variantId, key, options, sellerSku, sellingPricePaise, mrpPaise, floorPricePaise,
  stock, returnWindowDays, itemMeasurements, packageMeasurements, customOptionLabels }) => ({
  offerId, variantId, key, options: optionsForStorage(options),
  ...(customOptionLabels?.length && { customOptionLabels: customOptionLabels.map(({ key, label }) => ({ key, label }))
    .sort((left, right) => (left.key > right.key) - (left.key < right.key)) }),
  sellerSku, sellingPricePaise, mrpPaise: mrpPaise ?? null, stock, returnWindowDays,
  ...(floorPricePaise != null && { floorPricePaise }),
  ...measurementFields({ itemMeasurements, packageMeasurements }),
}));

const listingAccuracySnapshot = ({ title, description, category, sellingPricePaise, mrpPaise, floorPricePaise, stock, sellerSku,
  returnWindowDays, origin, delivery, packageContents, photoIds, photoDetails, variantGalleries, templateKey, categoryAttributes, variantOffers, itemMeasurements, packageMeasurements }) => {
  const values = categoryAttributes?.toObject?.() ?? categoryAttributes;
  const attributes = Object.keys(values || {}).sort().map(key => [key, values[key]]);
  return {
    title, description, category, sellingPricePaise, mrpPaise: mrpPaise ?? null, stock, sellerSku,
    returnWindowDays,
    origin: origin && { countryCode: origin.countryCode, importedStock: origin.importedStock },
    delivery: delivery && {
      dispatchCountryCode: delivery.dispatchCountryCode, scope: delivery.scope,
      ...(delivery.method && { method: delivery.method, dispatchPincode: delivery.dispatchPincode,
        destinationPincodes: delivery.destinationPincodes }),
      ...(delivery.sellingStates?.length && { sellingStates: [...delivery.sellingStates].sort() }),
    },
    packageContents: packageContents && packageContentsSnapshot(packageContents),
    photoIds: (photoIds || []).map(String),
    ...(variantGalleries !== undefined && { variantGalleries: variantGalleries.map(({ variantKey, photoIds }) => ({
      variantKey, photoIds: photoIds.map(String),
    })).sort((left, right) => (left.variantKey > right.variantKey) - (left.variantKey < right.variantKey)) }),
    ...(floorPricePaise != null && { floorPricePaise }),
    ...(photoDetails !== undefined && { photoDetails: photoDetails.map(({ photoId, alt, variantKeys }) => ({
      photoId: String(photoId), alt, variantKeys: [...(variantKeys || [])].sort(),
    })) }),
    ...(templateKey && { templateKey }),
    ...measurementFields({ itemMeasurements, packageMeasurements }),
    // Keep the original digest for evidence recorded without specifications.
    ...(attributes.length && { categoryAttributes: Object.fromEntries(attributes) }),
    ...(variantOffers?.length && { variantOffers: variantOfferSnapshots(variantOffers) }),
  };
};

const listingAccuracyVersion = (draftId, revision, fields) => createHash('sha256')
  .update(JSON.stringify([String(draftId), revision, listingAccuracySnapshot(fields)])).digest('hex');

module.exports = { listingAccuracySnapshot, listingAccuracyVersion, packageContentsSnapshot, variantOfferSnapshots };
