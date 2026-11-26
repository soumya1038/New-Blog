const { createHash } = require('node:crypto');

const packageContentsSnapshot = ({ kind, components }) => ({
  kind,
  components: (components || []).map(({ name, category, quantity, countryCode, importedStock }) => ({
    name, category, quantity, countryCode, importedStock,
  })),
});

const listingAccuracySnapshot = ({ title, description, category, sellingPricePaise, mrpPaise, stock, sellerSku,
  returnWindowDays, origin, delivery, packageContents, photoIds, categoryAttributes }) => {
  const values = categoryAttributes?.toObject?.() ?? categoryAttributes;
  const attributes = Object.keys(values || {}).sort().map(key => [key, values[key]]);
  return {
    title, description, category, sellingPricePaise, mrpPaise: mrpPaise ?? null, stock, sellerSku,
    returnWindowDays,
    origin: origin && { countryCode: origin.countryCode, importedStock: origin.importedStock },
    delivery: delivery && { dispatchCountryCode: delivery.dispatchCountryCode, scope: delivery.scope },
    packageContents: packageContents && packageContentsSnapshot(packageContents),
    photoIds: (photoIds || []).map(String),
    // Keep the original digest for evidence recorded without specifications.
    ...(attributes.length && { categoryAttributes: Object.fromEntries(attributes) }),
  };
};

const listingAccuracyVersion = (draftId, revision, fields) => createHash('sha256')
  .update(JSON.stringify([String(draftId), revision, listingAccuracySnapshot(fields)])).digest('hex');

module.exports = { listingAccuracySnapshot, listingAccuracyVersion, packageContentsSnapshot };
