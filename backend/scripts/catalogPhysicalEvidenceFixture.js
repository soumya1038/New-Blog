const { isObjectIdOrHexString } = require('mongoose');
const { CatalogEvidenceReference } = require('../models/catalogFoundation');
const { listingAccuracyVersion } = require('../utils/catalogListingAccuracy');
const { matchesVerifiedOrigin, matchesVerifiedDelivery } = require('../utils/catalogPhysicalVerification');

async function registerPhysicalFixture(registry, reviewedDraft, source, { kind, field, label, verification, matches }) {
  const { id, revision, status } = reviewedDraft;
  if (status !== 'submitted' || !isObjectIdOrHexString(id) || !Number.isSafeInteger(revision) || revision < 0) return null;
  if (source?.status !== 'verified') return null;
  const { sourceRecordId, sourceVersion } = source;
  if (typeof sourceRecordId !== 'string' || typeof sourceVersion !== 'string') return null;
  const reviewedVersion = listingAccuracyVersion(id, revision, reviewedDraft);
  const now = new Date();
  if (!matches(reviewedDraft, reviewedVersion, verification, now)) return null;

  const registration = new CatalogEvidenceReference({
    draftId: id, revision, kind, sourceSystem: 'synthetic_fixture',
    sourceRecordId, sourceVersion, label, [field]: verification,
  });
  await registration.validate();
  const { _id, draftId, kind: recordedKind, revision: recordedRevision, ...evidence } = registration.toObject();
  const saved = await registry.findOneAndUpdate({ draftId, kind: recordedKind, revision: recordedRevision }, { $setOnInsert: evidence }, {
    upsert: true, returnDocument: 'after',
  });
  return saved.sourceRecordId === sourceRecordId && saved.sourceVersion === sourceVersion &&
    matches(reviewedDraft, reviewedVersion, saved[field], now) ? saved : null;
}

const registerOriginFixture = (registry, draft, source) => {
  const { listingVersion, sourceType, countryCode, importedStock, verifiedAt } = source ?? {};
  return registerPhysicalFixture(registry, draft, source, {
    kind: 'origin', field: 'originVerification', label: 'Verified synthetic origin and import status',
    verification: { listingVersion, sourceType, countryCode, importedStock, verifiedAt }, matches: matchesVerifiedOrigin,
  });
};

const registerDeliveryFixture = (registry, draft, source) => {
  const { listingVersion, sourceType, dispatchCountryCode, destinationCountries, verifiedAt } = source ?? {};
  return registerPhysicalFixture(registry, draft, source, {
    kind: 'delivery', field: 'deliveryVerification', label: 'Verified synthetic delivery coverage',
    verification: { listingVersion, sourceType, dispatchCountryCode, destinationCountries, verifiedAt }, matches: matchesVerifiedDelivery,
  });
};

module.exports = { registerOriginFixture, registerDeliveryFixture };
