const { Types, isObjectIdOrHexString } = require('mongoose');
const { CatalogClaim } = require('../models/catalogFoundation');
const { QUERY_TIMEOUT_MS } = require('./catalogFoundationService');
const { canonicalHash, only, fail } = require('../utils/catalogSchemaRules');
const { evidenceStates } = require('./catalogApieEvidenceService');

const MAX_CLAIM_HISTORY = 512;
// At most one repair withdrawal per claim in the original bounded ledger.
const MAX_REPAIR_HISTORY = MAX_CLAIM_HISTORY * 2;
const MAX_CLAIM_MUTATIONS = 16;

const claimView = claim => ({
  id: String(claim._id), field: claim.field, variantId: claim.variantId, value: claim.value, source: claim.source,
  actorRef: claim.actorRef, revision: claim.revision, ...(claim.withdrawn && { withdrawn: true }),
  ...(claim.supersedes && { supersedes: String(claim.supersedes) }),
  ...(claim.sourceHash && { sourceHash: claim.sourceHash }),
  ...(claim.sourceVersion && { sourceVersion: claim.sourceVersion }),
  ...(claim.sourceLocation && { sourceLocation: claim.sourceLocation }),
  ...(claim.evidenceId && { evidenceId: String(claim.evidenceId) }),
  ...(claim.suggestionReview && { suggestionReview: claim.suggestionReview }),
});

const currentClaims = history => {
  const replaced = new Set(history.filter(claim => claim.supersedes).map(claim => claim.supersedes));
  return history.filter(claim => !claim.withdrawn && !replaced.has(claim.id));
};

const loadHistory = async (draft, session) => {
  const records = await CatalogClaim.find({ draftId: draft._id, sellerId: draft.sellerId, schemaId: draft.apieSchemaId })
    .sort({ revision: 1, _id: 1 }).limit(MAX_REPAIR_HISTORY + 1).lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (records.length > MAX_REPAIR_HISTORY) fail(503, 'Claim history exceeds the supported listing limit.');
  return records.map(claimView);
};

const appendClaims = async (draft, fields, history, changes, availableVariantIds, session, repairing, suggestionConfirmations = new Map()) => {
  if (!Array.isArray(changes) || changes.length > MAX_CLAIM_MUTATIONS) fail(400, 'Send up to 16 claim changes per save.');
  const historyLimit = repairing ? MAX_REPAIR_HISTORY : MAX_CLAIM_HISTORY;
  if (changes.length && history.length + changes.length > historyLimit) fail(409, 'This draft has reached its claim history limit.');
  const active = new Map(currentClaims(history).map(claim => [claim.id, claim]));
  const catalogFields = new Map(fields.map(field => [field.key, field]));
  const rows = changes.map(change => {
    only(change, ['field', 'variantId', 'value', 'supersedes', 'withdraw'], 'claim');
    const field = catalogFields.get(change.field);
    if (!field || (field.scope === 'product' && change.variantId !== undefined) ||
      (field.scope === 'variant' && !availableVariantIds.has(change.variantId))) fail(400, 'Claim field or scope is unavailable.');
    if (change.withdraw !== undefined && typeof change.withdraw !== 'boolean') fail(400, 'Invalid claim withdrawal.');
    if (change.supersedes !== undefined &&
      (typeof change.supersedes !== 'string' || !isObjectIdOrHexString(change.supersedes))) fail(400, 'Invalid claim ID.');
    const supersedes = change.supersedes?.toLowerCase();
    const previous = active.get(supersedes);
    if (supersedes && (!previous || previous.source !== 'seller_confirmed' || previous.field !== change.field ||
      previous.variantId !== change.variantId)) fail(409, 'Only an active seller claim in the same field and scope can be replaced.');
    if (change.withdraw && (!supersedes || Object.hasOwn(change, 'value'))) fail(400, 'A withdrawal must identify the previous claim.');
    const value = change.value;
    // Keep reviewable invalid scalar assertions. The compiler supplies the blocking reason.
    if ((!change.withdraw && !['string', 'number', 'boolean'].includes(typeof value)) ||
      (typeof value === 'string' && value.length > 6000) ||
      (typeof value === 'number' && !Number.isFinite(value))) fail(400, 'A claim must have a bounded scalar value.');
    if (supersedes) active.delete(supersedes);
    return {
      _id: new Types.ObjectId(), draftId: draft._id, sellerId: draft.sellerId, schemaId: draft.apieSchemaId,
      revision: draft.revision + 1, field: change.field, variantId: change.variantId, source: 'seller_confirmed',
      actorRef: String(draft.sellerId), value, supersedes, withdrawn: change.withdraw === true,
      ...(value !== undefined && { sourceHash: canonicalHash(value) }),
      ...(!change.withdraw && !change.variantId && suggestionConfirmations.has(field.key) && {
        suggestionReview: suggestionConfirmations.get(field.key),
      }),
    };
  });
  if (rows.length) await CatalogClaim.insertMany(rows, { session, ordered: true });
  return [...history, ...rows.map(claimView)];
};

const loadProof = async (draft, claims, session, revision, asOf) => {
  const ids = claims.filter(claim => claim.source === 'document_supported' && claim.evidenceId).map(claim => claim.evidenceId);
  const states = await evidenceStates(draft._id, [...new Set(ids)], asOf, session);
  const proof = new Map();
  for (const [id, { record, expiresAt, code }] of states) {
    const { sourceVersion, apieReview: review } = record;
    if (!review || record.revision !== revision || String(review.sellerId) !== String(draft.sellerId) ||
      String(review.reviewerId) === String(draft.sellerId)) continue;
    proof.set(id, { sourceVersion, claimId: String(review.claimId), sourceHash: review.sourceHash,
      status: review.status, revoked: code === 'EVIDENCE_REVOKED',
      reviewerId: review.reviewerId && String(review.reviewerId), reviewedAt: review.reviewedAt, expiresAt: expiresAt || undefined });
  }
  return proof;
};

module.exports = { currentClaims, loadHistory, appendClaims, loadProof };
