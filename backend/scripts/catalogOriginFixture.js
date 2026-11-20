const { isObjectIdOrHexString } = require('mongoose');
const { CatalogEvidenceReference } = require('../models/catalogFoundation');
const { listingAccuracyVersion } = require('../utils/catalogListingAccuracy');
const { matchesVerifiedOrigin } = require('../utils/catalogOriginVerification');

async function registerOriginFixture(registry, reviewedDraft, source) {
  const { id, revision, status } = reviewedDraft;
  if (status !== 'submitted' || !isObjectIdOrHexString(id) || !Number.isSafeInteger(revision) || revision < 0) return null;
  if (source?.status !== 'verified') return null;
  const { listingVersion, sourceType, countryCode, importedStock, verifiedAt, sourceRecordId, sourceVersion } = source;
  if (typeof sourceRecordId !== 'string' || typeof sourceVersion !== 'string') return null;
  const originVerification = { listingVersion, sourceType, countryCode, importedStock, verifiedAt };
  const reviewedVersion = listingAccuracyVersion(id, revision, reviewedDraft);
  if (!matchesVerifiedOrigin(reviewedDraft.origin, reviewedVersion, originVerification, new Date())) return null;

  const registration = new CatalogEvidenceReference({
    draftId: id, revision, kind: 'origin', sourceSystem: 'synthetic_fixture',
    sourceRecordId, sourceVersion, label: 'Verified synthetic origin and import status', originVerification,
  });
  await registration.validate();
  const { _id, draftId, kind, revision: recordedRevision, ...evidence } = registration.toObject();
  const saved = await registry.findOneAndUpdate({ draftId, kind, revision: recordedRevision }, { $setOnInsert: evidence }, {
    upsert: true, returnDocument: 'after',
  });
  return saved.sourceRecordId === sourceRecordId && saved.sourceVersion === sourceVersion &&
    matchesVerifiedOrigin(reviewedDraft.origin, reviewedVersion, saved.originVerification, new Date()) ? saved : null;
}

module.exports = registerOriginFixture;
