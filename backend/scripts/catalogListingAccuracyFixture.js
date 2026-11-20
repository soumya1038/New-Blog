const { isObjectIdOrHexString } = require('mongoose');
const { CatalogEvidenceReference } = require('../models/catalogFoundation');
const { listingAccuracySnapshot, listingAccuracyVersion } = require('../utils/catalogListingAccuracy');

async function registerListingAccuracyFixture(registry, reviewedDraft) {
  const { id, revision, status } = reviewedDraft;
  if (status !== 'submitted' || !isObjectIdOrHexString(id) || !Number.isSafeInteger(revision) || revision < 0) return null;

  const listingAccuracy = listingAccuracySnapshot(reviewedDraft);
  const sourceVersion = listingAccuracyVersion(id, revision, listingAccuracy);
  const registration = new CatalogEvidenceReference({
    draftId: id, revision, kind: 'listing_accuracy', sourceSystem: 'synthetic_fixture',
    sourceRecordId: `fixture-listing_accuracy-${id}`, sourceVersion,
    label: 'Reviewed synthetic listing snapshot', listingAccuracy,
  });
  await registration.validate();
  const { _id, draftId, kind, revision: recordedRevision, ...evidence } = registration.toObject();
  const saved = await registry.findOneAndUpdate({ draftId, kind, revision: recordedRevision }, { $setOnInsert: evidence }, {
    upsert: true, returnDocument: 'after',
  });
  return saved.sourceVersion === sourceVersion ? saved : null;
}

module.exports = registerListingAccuracyFixture;
