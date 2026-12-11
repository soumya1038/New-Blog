const { Types } = require('mongoose');
const { CatalogEvidenceReference, CatalogGovernanceJob, CatalogApieEvidenceExpiry } = require('../models/catalogFoundation');
const { QUERY_TIMEOUT_MS } = require('./catalogFoundationService');
const { EVIDENCE_FIELDS } = require('../utils/catalogQcPolicy');

const read = (query, session) => query.lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
const renewableDeadline = record => earliest([record.apieExpiresAt, record.apieReview?.expiresAt]);
const earliest = dates => dates.filter(Boolean).reduce((min, date) => !min || date < min ? date : min, null);
const hardDeadline = record => earliest((record.categoryCompliance?.checks || [])
  .filter(check => check.outcome === 'passed').map(check => check.validUntil));

const evidenceStates = async (draftId, ids, asOf, session) => {
  if (!ids.length) return new Map();
  const records = await read(CatalogEvidenceReference.find({ _id: { $in: ids }, draftId, sourceSystem: 'synthetic_fixture' })
    .select('kind revision sourceVersion apieReview apieExpiresAt categoryCompliance.checks.outcome categoryCompliance.checks.validUntil'),
  session);
  const events = await CatalogGovernanceJob.aggregate([
    { $match: { evidenceId: { $in: ids.map(id => new Types.ObjectId(String(id))) }, kind: { $in: ['revoke', 'renew'] } } },
    { $group: { _id: { evidenceId: '$evidenceId', kind: '$kind' }, deadline: { $max: '$validUntil' } } },
  ]).session(session).option({ maxTimeMS: QUERY_TIMEOUT_MS });
  const history = new Map(events.map(({ _id, deadline }) => [String(_id.evidenceId) + ':' + _id.kind, deadline]));
  return new Map(records.map(record => {
    const id = String(record._id);
    const renewable = history.get(id + ':renew') || renewableDeadline(record);
    const expiresAt = earliest([renewable, hardDeadline(record)]);
    const revoked = history.has(id + ':revoke') || record.apieReview?.status === 'revoked';
    const expired = Boolean(expiresAt && expiresAt <= asOf);
    return [id, { record, renewable, expiresAt, code: revoked ? 'EVIDENCE_REVOKED' : expired ? 'EVIDENCE_EXPIRED' : null }];
  }));
};

const scheduleExpiry = async (draftId, evidenceId, dueAt, session) => {
  const id = String(evidenceId) + ':' + dueAt.toISOString();
  // Runtime has insert-only access. The approval transaction and operator retries share this key.
  if (!await read(CatalogApieEvidenceExpiry.findById(id).select('_id'), session)) {
    await new CatalogApieEvidenceExpiry({ _id: id, draftId, evidenceId, dueAt }).save({ session });
  }
};

const approvedEvidence = async (draft, compiled, audit, asOf, session) => {
  const qc = audit.linkedEvidence || [];
  const claims = compiled.result.snapshot.resolvedFacts.flatMap(fact => fact.provenance.filter(claim =>
    claim.source === 'document_supported' && claim.review?.status === 'accepted'));
  const ids = [...new Set([...qc.map(item => String(item.referenceId)), ...claims.map(claim => claim.evidenceId)])];
  const states = await evidenceStates(draft._id, ids, asOf, session);
  const status = (id, matches) => {
    const state = states.get(String(id));
    return !state || !matches(state.record) ? 'EVIDENCE_REQUIRED' : state.code;
  };
  const requiredKinds = Object.values(EVIDENCE_FIELDS);
  const complete = qc.length === requiredKinds.length && requiredKinds.every(kind => qc.some(link => link.kind === kind));
  const codes = [
    ...(!complete ? ['EVIDENCE_REQUIRED'] : []),
    ...qc.map(link => status(link.referenceId, record => record.kind === link.kind &&
      record.revision === compiled.submittedRevision && record.sourceVersion === link.sourceVersion)),
    ...claims.map(claim => status(claim.evidenceId, record => record.revision === compiled.draftRevision &&
      record.sourceVersion === claim.sourceVersion && String(record.apieReview?.sellerId) === String(draft.sellerId) &&
      String(record.apieReview?.claimId) === claim.id && record.apieReview?.sourceHash === claim.sourceHash &&
      record.apieReview?.status === 'accepted' && String(record.apieReview?.reviewerId) === claim.review.reviewerId)),
  ].filter(Boolean);
  return { states, ids, codes: [...new Set(codes)] };
};

module.exports = { evidenceStates, scheduleExpiry, approvedEvidence };
