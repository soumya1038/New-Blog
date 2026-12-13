const { createHash } = require('node:crypto');
const { Types } = require('mongoose');
const { CatalogDraft, CatalogCompilation, CatalogEvidenceReference, CatalogOffer } = require('../models/catalogFoundation');
const User = require('../models/User');
const { reviewFields } = require('../services/catalogApieWorkspaceService');
const { isCatalogRehearsalUri } = require('../utils/catalogStorage');
const { listingAccuracyVersion } = require('../utils/catalogListingAccuracy');
const { complianceTargets, FIXTURE_RULE_VERSION, fixtureRuleFor } = require('../utils/catalogCategoryCompliance');
const registerSeller = require('./catalogSellerEligibilityFixture');
const registerAccuracy = require('./catalogListingAccuracyFixture');
const registerCompliance = require('./catalogCategoryComplianceFixture');
const { registerOriginFixture, registerDeliveryFixture, registerContentsFixture } = require('./catalogPhysicalEvidenceFixture');

async function stageApiePhase2Evidence(db, uri, id) {
  if (process.env.NODE_ENV !== 'test' || !isCatalogRehearsalUri(uri) || db.databaseName !== 'lekhon_catalog_rehearsal') {
    throw new Error('APIE evidence fixtures require a disposable loopback test database.');
  }
  const draftId = new Types.ObjectId(id);
  const row = await db.collection(CatalogDraft.collection.name).findOne({ _id: draftId, status: 'submitted' });
  if (!row?.apieCompilationId || !row.apieSchemaId) throw new Error('Submit the synthetic APIE draft first.');
  const compiled = await db.collection(CatalogCompilation.collection.name).findOne({ _id: row.apieCompilationId, draftId,
    submittedRevision: row.revision });
  const account = await db.collection(User.collection.name).findOne({ _id: row.sellerId });
  if (!compiled || !account?.username?.startsWith('apie-fixture-')) throw new Error('Only known synthetic sellers can receive test evidence.');
  const reviewed = { ...reviewFields(CatalogDraft.hydrate(row), compiled), id: String(draftId), revision: row.revision, status: 'submitted' };
  const registry = db.collection(CatalogEvidenceReference.collection.name);
  const checkedAt = compiled.createdAt;
  const listingVersion = listingAccuracyVersion(draftId, row.revision, reviewed);
  const offerIds = row.variantOfferIds?.length ? row.variantOfferIds : [row.offerId];
  const offers = await db.collection(CatalogOffer.collection.name).find({ _id: { $in: offerIds } }).toArray();
  const sourceId = name => new Types.ObjectId(createHash('sha256').update(`${row.sellerId}:${name}`).digest('hex').slice(0, 24));
  const source = name => ({ ...{ _id: sourceId(name), status: 'verified', sellerId: row.sellerId }, version: 'synthetic-v1' });
  const physical = kind => ({ status: 'verified', listingVersion, verifiedAt: checkedAt,
    sourceRecordId: `synthetic-${kind}-${draftId}`, sourceVersion: `r${row.revision}` });
  const records = await Promise.all([
    registerSeller(registry, { draft: row, account, variantOffers: offers, offer: offers[0],
      application: { _id: sourceId('application'), userId: row.sellerId, status: 'approved', attemptNumber: 1, reviewedAt: checkedAt },
      store: source('store'), payout: source('payout'), checkedAt }),
    registerAccuracy(registry, reviewed),
    registerCompliance(registry, reviewed, complianceTargets(reviewed).map(target => ({
      ...target, ruleId: fixtureRuleFor(target.category), ruleVersion: FIXTURE_RULE_VERSION,
      outcome: 'not_applicable', rationale: 'This is a synthetic review fixture for a paper bookmark.',
    }))),
    registerOriginFixture(registry, reviewed, { ...physical('origin'), sourceType: 'batch_record', countryCode: 'IN', importedStock: false }),
    registerDeliveryFixture(registry, reviewed, { ...physical('delivery'), sourceType: 'fulfillment_config', dispatchCountryCode: 'IN',
      destinationCountries: ['IN'] }),
    registerContentsFixture(registry, reviewed, { ...physical('package'), sourceType: 'pack_photos',
      packageContents: { kind: 'single', components: [] }, photoIds: reviewed.photoIds.slice(0, 1) }),
  ]);
  if (records.some(record => !record)) throw new Error('The synthetic evidence does not match this submitted revision.');
  return records.length;
}

module.exports = { stageApiePhase2Evidence };
