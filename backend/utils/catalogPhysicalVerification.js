const { isDeepStrictEqual } = require('node:util');
const { packageContentsSnapshot } = require('./catalogListingAccuracy');

const ORIGIN_SOURCE_TYPES = Object.freeze(['maker_record', 'supplier_record', 'batch_record']);
const CONTENTS_SOURCE_TYPES = Object.freeze(['pack_specification', 'pack_photos']);

const matchesVerifiedOrigin = ({ origin }, listingVersion, verification, now) =>
  verification?.listingVersion === listingVersion && ORIGIN_SOURCE_TYPES.includes(verification.sourceType) &&
  verification.verifiedAt instanceof Date && verification.verifiedAt <= now &&
  verification.countryCode === 'IN' && verification.importedStock === false &&
  origin?.countryCode === verification.countryCode && origin.importedStock === verification.importedStock;

const matchesVerifiedDelivery = ({ delivery }, listingVersion, verification, now) =>
  verification?.listingVersion === listingVersion && verification.sourceType === 'fulfillment_config' &&
  verification.verifiedAt instanceof Date && verification.verifiedAt <= now &&
  verification.dispatchCountryCode === 'IN' && Array.isArray(verification.destinationCountries) &&
  verification.destinationCountries.length === 1 && verification.destinationCountries[0] === 'IN' &&
  delivery?.dispatchCountryCode === verification.dispatchCountryCode && delivery.scope === 'domestic_only';

const matchesVerifiedContents = ({ packageContents, photoIds }, listingVersion, verification, now) => {
  if (verification?.listingVersion !== listingVersion || !CONTENTS_SOURCE_TYPES.includes(verification.sourceType) ||
      !(verification.verifiedAt instanceof Date && verification.verifiedAt <= now) || !packageContents) return false;

  const observed = verification.packageContents;
  if (!Array.isArray(observed?.components) || observed.components.some(part => !part || typeof part !== 'object')) return false;
  if (observed.kind === 'single' ? observed.components.length !== 0 : observed.kind !== 'bundle' || !observed.components.length) return false;
  if (!isDeepStrictEqual(packageContentsSnapshot(packageContents), packageContentsSnapshot(observed))) return false;
  if (verification.sourceType === 'pack_specification') return verification.photoIds == null;

  if (!Array.isArray(verification.photoIds) || !verification.photoIds.length) return false;
  const referenced = verification.photoIds.map(String);
  return new Set(referenced).size === referenced.length && referenced.every(id => photoIds.includes(id));
};

module.exports = { ORIGIN_SOURCE_TYPES, CONTENTS_SOURCE_TYPES, matchesVerifiedOrigin, matchesVerifiedDelivery, matchesVerifiedContents };
