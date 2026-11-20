const ORIGIN_SOURCE_TYPES = Object.freeze(['maker_record', 'supplier_record', 'batch_record']);

const matchesVerifiedOrigin = (origin, listingVersion, verification, now) =>
  verification?.listingVersion === listingVersion && ORIGIN_SOURCE_TYPES.includes(verification.sourceType) &&
  verification.verifiedAt instanceof Date && verification.verifiedAt <= now &&
  verification.countryCode === 'IN' && verification.importedStock === false &&
  origin?.countryCode === verification.countryCode && origin.importedStock === verification.importedStock;

module.exports = { ORIGIN_SOURCE_TYPES, matchesVerifiedOrigin };
