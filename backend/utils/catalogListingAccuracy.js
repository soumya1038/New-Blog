const { createHash } = require('node:crypto');

const listingAccuracySnapshot = ({ title, description, category, sellingPricePaise, mrpPaise, stock, sellerSku,
  origin, delivery, packageContents, photoIds }) => ({
  title, description, category, sellingPricePaise, mrpPaise: mrpPaise ?? null, stock, sellerSku,
  origin: origin && { countryCode: origin.countryCode, importedStock: origin.importedStock },
  delivery: delivery && { dispatchCountryCode: delivery.dispatchCountryCode, scope: delivery.scope },
  packageContents: packageContents && {
    kind: packageContents.kind,
    components: (packageContents.components || []).map(({ name, category, quantity, countryCode, importedStock }) => ({
      name, category, quantity, countryCode, importedStock,
    })),
  },
  photoIds: (photoIds || []).map(String),
});

const listingAccuracyVersion = (draftId, revision, fields) => createHash('sha256')
  .update(JSON.stringify([String(draftId), revision, listingAccuracySnapshot(fields)])).digest('hex');

module.exports = { listingAccuracySnapshot, listingAccuracyVersion };
