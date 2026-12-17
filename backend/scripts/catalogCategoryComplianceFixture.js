const { isObjectIdOrHexString } = require('mongoose');
const { CatalogEvidenceReference } = require('../models/catalogFoundation');
const { listingAccuracyVersion } = require('../utils/catalogListingAccuracy');
const { categoryComplianceOutcome, categoryComplianceVersion } = require('../utils/catalogCategoryCompliance');

async function registerCategoryComplianceFixture(registry, reviewedDraft, checks) {
  const { id, revision, status } = reviewedDraft;
  if (status !== 'submitted' || !isObjectIdOrHexString(id) || !Number.isSafeInteger(revision) || revision < 0) return null;
  const outcome = categoryComplianceOutcome(reviewedDraft, checks, new Date());
  if (!outcome) return null;

  const registration = new CatalogEvidenceReference({
    draftId: id, revision, kind: 'category_compliance', sourceSystem: 'synthetic_fixture',
    sourceRecordId: `fixture-category_compliance-${id}`,
    label: outcome === 'passed' ? 'Synthetic category checks passed' : 'No synthetic category rule applies',
    categoryCompliance: { listingVersion: listingAccuracyVersion(id, revision, reviewedDraft), checks },
  });
  registration.sourceVersion = categoryComplianceVersion(registration.categoryCompliance);
  await registration.validate();
  const { _id, draftId, kind, revision: recordedRevision, ...evidence } = registration.toObject();
  const saved = await registry.findOneAndUpdate({ draftId, kind, revision: recordedRevision }, { $setOnInsert: evidence }, {
    upsert: true, returnDocument: 'after',
  });
  return saved.sourceVersion === evidence.sourceVersion ? saved : null;
}

module.exports = registerCategoryComplianceFixture;
