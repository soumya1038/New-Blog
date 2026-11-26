const { createHash } = require('node:crypto');
const { isObjectIdOrHexString } = require('mongoose');
const { CatalogEvidenceReference } = require('../models/catalogFoundation');

const sameId = (id, expected) => isObjectIdOrHexString(id) && String(id).toLowerCase() === expected;
const verifiedSource = (record, sellerId) => {
  if (record?.status !== 'verified' || !sameId(record.sellerId, sellerId) || !isObjectIdOrHexString(record._id)) return null;
  if (typeof record.version !== 'string' || !/^[A-Za-z0-9_.:-]{1,80}$/.test(record.version)) return null;
  return { sourceRecordId: String(record._id).toLowerCase(), sourceVersion: record.version };
};

// Synthetic fixture writer. The application runtime only reads this registry.
async function registerSellerEligibilityFixture(registry, { draft, offer, variantOffers, application, account, store, payout, checkedAt }) {
  if (!(checkedAt instanceof Date) || !Number.isFinite(checkedAt.getTime())) return null;
  if (draft?.status !== 'submitted' || !isObjectIdOrHexString(draft.sellerId)) return null;
  const sellerId = String(draft.sellerId).toLowerCase();
  const offerIds = draft.variantOfferIds?.length ? draft.variantOfferIds : [draft.offerId];
  const sourcedOffers = draft.variantOfferIds?.length ? variantOffers : [offer];
  const byId = new Map((sourcedOffers || []).filter(Boolean).map(row => [row._id, row]));
  if (byId.size !== offerIds.length || offerIds.some(id => typeof id !== 'string' || !sameId(byId.get(id)?.sellerId, sellerId))) return null;
  if (!sameId(account?._id, sellerId) || account.isSeller !== true || account.isActive !== true || account.isVerified !== true || account.isGuest !== false) return null;
  if (account.suspendedUntil != null && !(account.suspendedUntil instanceof Date && account.suspendedUntil <= checkedAt)) return null;
  if (application?.status !== 'approved' || !sameId(application.userId, sellerId) || !isObjectIdOrHexString(application._id)) return null;
  const { attemptNumber, reviewedAt } = application;
  if (!Number.isSafeInteger(attemptNumber) || attemptNumber < 1 || !(reviewedAt instanceof Date && reviewedAt <= checkedAt)) return null;
  const storeSource = verifiedSource(store, sellerId);
  const payoutSource = verifiedSource(payout, sellerId);
  if (!storeSource || !payoutSource) return null;

  const sourceRecordId = String(application._id).toLowerCase();
  const sourceVersion = createHash('sha256').update(JSON.stringify([
    sourceRecordId, attemptNumber, reviewedAt, storeSource, payoutSource,
  ])).digest('hex');
  const registration = new CatalogEvidenceReference({
    draftId: draft._id, revision: draft.revision, kind: 'seller_store', sourceSystem: 'synthetic_fixture',
    sourceRecordId, sourceVersion, label: 'Verified synthetic seller eligibility',
    sellerEligibility: {
      result: 'verified', applicationAttempt: attemptNumber, applicationReviewedAt: reviewedAt, accountCheckedAt: checkedAt,
      store: storeSource, payout: payoutSource,
    },
  });
  await registration.validate();
  const { _id, draftId, revision, kind, ...evidence } = registration.toObject();
  const saved = await registry.findOneAndUpdate({ draftId, revision, kind }, { $setOnInsert: evidence }, {
    upsert: true, returnDocument: 'after',
  });
  // shortcut: a changed source needs a fresh draft revision, revisit revocation before connecting live sources.
  return saved.sourceVersion === sourceVersion ? saved : null;
}

module.exports = registerSellerEligibilityFixture;
