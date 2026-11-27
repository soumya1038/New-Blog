const { createHash } = require('node:crypto');

const packageContentsSnapshot = ({ kind, components }) => ({
  kind,
  components: (components || []).map(({ name, category, quantity, countryCode, importedStock }) => ({
    name, category, quantity, countryCode, importedStock,
  })),
});

const variantOfferSnapshots = rows => rows?.map(({ offerId, variantId, key, options, sellerSku, sellingPricePaise, mrpPaise, floorPricePaise,
  stock, returnWindowDays }) => ({
  offerId, variantId, key, options: Object.fromEntries(Object.keys(options || {}).sort().map(name => [name, options[name]])),
  sellerSku, sellingPricePaise, mrpPaise: mrpPaise ?? null, stock, returnWindowDays,
  ...(floorPricePaise != null && { floorPricePaise }),
}));

const listingAccuracySnapshot = ({ title, description, category, sellingPricePaise, mrpPaise, floorPricePaise, stock, sellerSku,
  returnWindowDays, origin, delivery, packageContents, photoIds, photoDetails, templateKey, categoryAttributes, variantOffers }) => {
  const values = categoryAttributes?.toObject?.() ?? categoryAttributes;
  const attributes = Object.keys(values || {}).sort().map(key => [key, values[key]]);
  return {
    title, description, category, sellingPricePaise, mrpPaise: mrpPaise ?? null, stock, sellerSku,
    returnWindowDays,
    origin: origin && { countryCode: origin.countryCode, importedStock: origin.importedStock },
    delivery: delivery && { dispatchCountryCode: delivery.dispatchCountryCode, scope: delivery.scope },
    packageContents: packageContents && packageContentsSnapshot(packageContents),
    photoIds: (photoIds || []).map(String),
    ...(floorPricePaise != null && { floorPricePaise }),
    ...(photoDetails !== undefined && { photoDetails: photoDetails.map(({ photoId, alt, variantKeys }) => ({
      photoId: String(photoId), alt, variantKeys: [...(variantKeys || [])].sort(),
    })) }),
    ...(templateKey && { templateKey }),
    // Keep the original digest for evidence recorded without specifications.
    ...(attributes.length && { categoryAttributes: Object.fromEntries(attributes) }),
    ...(variantOffers?.length && { variantOffers: variantOfferSnapshots(variantOffers) }),
  };
};

const listingAccuracyVersion = (draftId, revision, fields) => createHash('sha256')
  .update(JSON.stringify([String(draftId), revision, listingAccuracySnapshot(fields)])).digest('hex');

module.exports = { listingAccuracySnapshot, listingAccuracyVersion, packageContentsSnapshot, variantOfferSnapshots };
