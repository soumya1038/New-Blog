const { isObjectIdOrHexString } = require('mongoose');
const { CatalogDraft, CatalogQcDecision, CatalogGovernanceJob, CatalogGovernanceCheck,
  CatalogApieEvidenceExpiry, CatalogEvidenceReference } = require('../models/catalogFoundation');
const { runCatalogTransaction } = require('./catalogFoundationService');
const { query, submittedCompilation } = require('./catalogApieDraftService');
const { activeSchema, pinnedSchema, touchSchemaFence, assertOperator } = require('./catalogSchemaRegistryService');
const { approvedEvidence, evidenceStates, scheduleExpiry } = require('./catalogApieEvidenceService');
const { fail } = require('../utils/catalogSchemaRules');
const { loadProof } = require('./catalogClaimService');
const { compileListing } = require('./catalogListingCompiler');

const APPROVAL_BATCH = 5;
const approvedDecision = (draft, compiled, session) => query(CatalogQcDecision.findOne({
  _id: draft.lastDecisionId, subjectId: draft._id, scope: 'draft', outcome: 'approved',
  revision: compiled.submittedRevision, apieCompilationId: compiled._id, apieSnapshotHash: compiled.snapshotHash,
}), session);

const assessApproval = async (draft, compiled, audit, asOf, session, readActiveSchema = activeSchema) => {
  const schema = await readActiveSchema(compiled.result.snapshot.categoryKey, session);
  const { states, ids, codes } = await approvedEvidence(draft, compiled, audit, asOf, session);
  if (String(schema._id) !== String(compiled.schemaId)) codes.unshift('SCHEMA_OUTDATED');
  return { states, ids, codes, schema };
};

const requireId = value => {
  if (!isObjectIdOrHexString(value)) fail(400, 'Invalid governance record ID.');
  return String(value).toLowerCase();
};
const changeEvidence = ({ evidenceId, actorRef, reason, validUntil }) => {
  const id = requireId(evidenceId);
  assertOperator(actorRef);
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 320) fail(400, 'Enter a governance reason.');
  if (validUntil !== undefined && (!(validUntil instanceof Date) || !Number.isFinite(validUntil.getTime()))) {
    fail(400, 'Enter a valid renewal deadline.');
  }
  const kind = validUntil ? 'renew' : 'revoke';
  const jobId = kind + ':' + id + (validUntil ? ':' + validUntil.toISOString() : '');
  return runCatalogTransaction(async session => {
    const prior = await query(CatalogGovernanceJob.findById(jobId), session);
    if (prior) {
      if (prior.actorRef !== actorRef || prior.reason !== reason.trim()) fail(409, 'This evidence decision is already recorded.');
      return { jobId };
    }
    const record = await query(CatalogEvidenceReference.findById(id).select('draftId'), session);
    const draft = record && await query(CatalogDraft.findOne({ _id: record.draftId, apieSchemaId: { $type: 'objectId' } })
      .select('apieSchemaId'), session);
    if (!draft) fail(404, 'APIE evidence is unavailable.');
    const schema = await pinnedSchema(draft.apieSchemaId, session);
    // Approval uses the same fence even when this record is absent from the final evidence selections.
    await touchSchemaFence(schema.categoryKey, session);
    const now = new Date();
    const state = (await evidenceStates(draft._id, [id], now, session)).get(id);
    if (!state) fail(404, 'APIE evidence is unavailable.');
    if (validUntil && (validUntil <= now || !state.renewable || validUntil <= state.renewable ||
      state.code === 'EVIDENCE_REVOKED' || (state.record.apieReview && state.record.apieReview.status !== 'accepted'))) {
      fail(409, 'This evidence cannot be renewed. A later deadline and current review of the same source are required.');
    }
    await new CatalogGovernanceJob({ _id: jobId, kind, actorRef, reason: reason.trim(),
      draftId: draft._id, evidenceId: id, validUntil }).save({ session });
    if (validUntil) await scheduleExpiry(draft._id, id, validUntil, session);
    return { jobId };
  });
};

const enqueueRevalidation = ({ draftId, actorRef, requestId }) => {
  const id = requireId(draftId);
  assertOperator(actorRef);
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(requestId)) fail(400, 'Invalid revalidation request ID.');
  const jobId = 'revalidate:' + id + ':' + requestId;
  return runCatalogTransaction(async session => {
    const draft = await query(CatalogDraft.findOne({ _id: id, apieSchemaId: { $type: 'objectId' }, status: 'approved' })
      .select('_id'), session);
    if (!draft) fail(404, 'APIE approval is unavailable.');
    const prior = await query(CatalogGovernanceJob.findById(jobId), session);
    if (prior && prior.actorRef !== actorRef) fail(409, 'This revalidation is already recorded.');
    if (!prior) await new CatalogGovernanceJob({ _id: jobId, kind: 'revalidate', actorRef, draftId: id }).save({ session });
    return { jobId };
  });
};

const recordCheck = async (jobId, draft, evidenceId, asOf, session, reschedule = false) => {
  const check = { _id: jobId + ':' + draft._id, jobId, draftId: draft._id, codes: ['APPROVAL_UNAVAILABLE'] };
  let compiled;
  try {
    compiled = await submittedCompilation(draft, session);
  } catch (error) {
    if (error.statusCode !== 503) throw error;
  }
  if (compiled) {
    check.snapshotHash = compiled.snapshotHash;
    const audit = await approvedDecision(draft, compiled, session);
    if (audit) {
      const { states, ids, codes, schema } = await assessApproval(draft, compiled, audit, asOf, session);
      if (evidenceId && !ids.includes(String(evidenceId))) return false;
      if (reschedule) for (const [id, { expiresAt }] of states) {
        if (expiresAt && expiresAt > asOf) await scheduleExpiry(draft._id, id, expiresAt, session);
      }
      if (codes.includes('SCHEMA_OUTDATED')) {
        // Compare the new rules against the facts actually used in the old approval.
        // Revalidation never substitutes new facts or rewrites the approved snapshot.
        const { listing, resolvedFacts } = compiled.result.snapshot;
        const claims = resolvedFacts.flatMap(fact => fact.provenance);
        const proof = await loadProof(draft, claims, session, compiled.draftRevision, asOf);
        const result = compileListing({ schema, current: true, asOf, claims, proof, listing,
          draftId: String(draft._id), revision: compiled.draftRevision });
        codes.push(...result.diagnostics.map(item => item.code));
      }
      check.activeSchemaId = schema._id;
      check.codes = [...new Set(codes)];
    }
  }
  await new CatalogGovernanceCheck(check).save({ session });
  return true;
};

const processJob = batchSize => runCatalogTransaction(async session => {
  const job = await query(CatalogGovernanceJob.findOne({ completedAt: null }).sort({ _id: 1 }), session);
  if (!job) return null;
  const target = job.kind === 'schema' ? { apieSchemaId: { $eq: job.schemaId, $type: 'objectId' },
    ...(job.cursor && { _id: { $gt: job.cursor } }) } :
    { _id: job.draftId, apieSchemaId: { $type: 'objectId' } };
  const drafts = await query(CatalogDraft.find({ ...target, status: 'approved' }).sort({ _id: 1 }).limit(batchSize), session);
  const now = new Date();
  const complete = job.kind !== 'schema' || drafts.length < batchSize;
  // The cursor write claims this exact batch in the same transaction as its checks.
  await CatalogGovernanceJob.updateOne({ _id: job._id },
    { $set: complete ? { completedAt: now } : { cursor: drafts.at(-1)._id } }, { session });
  let checked = 0;
  for (const draft of drafts) checked += Number(await recordCheck(job._id, draft, job.evidenceId, now, session, job.kind === 'revalidate'));
  return { jobId: job._id, checked, complete };
});

const processExpiry = () => runCatalogTransaction(async session => {
  const now = new Date();
  const expiry = await query(CatalogApieEvidenceExpiry.findOne({ completedAt: null, dueAt: { $lte: now } })
    .sort({ dueAt: 1, _id: 1 }), session);
  if (!expiry) return null;
  await CatalogApieEvidenceExpiry.updateOne({ _id: expiry._id }, { $set: { completedAt: now } }, { session });
  const draft = await query(CatalogDraft.findOne({ _id: expiry.draftId, apieSchemaId: { $type: 'objectId' },
    status: 'approved' }), session);
  const jobId = 'expire:' + expiry._id;
  const checked = draft ? Number(await recordCheck(jobId, draft, expiry.evidenceId, now, session)) : 0;
  return { jobId, checked, complete: true };
});

const processGovernanceBatch = async (batchSize = APPROVAL_BATCH) => {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > APPROVAL_BATCH) fail(400, 'Use a batch size from 1 to 5.');
  // One transaction per work item. A queued policy change cannot starve due expirations.
  const expiry = await processExpiry();
  const governance = await processJob(batchSize);
  return { expiry, governance };
};

const readGovernanceBacklog = async () => {
  const now = new Date();
  const pending = await query(CatalogGovernanceJob.exists({ completedAt: null }));
  const expiry = await query(CatalogApieEvidenceExpiry.findOne({ completedAt: null, dueAt: { $lte: now } })
    .sort({ dueAt: 1, _id: 1 }).select('dueAt -_id'));
  return { pendingGovernance: Boolean(pending), oldestOverdueEvidenceSeconds: expiry ? Math.floor((now - expiry.dueAt) / 1000) : null };
};

module.exports = { approvedDecision, assessApproval, changeEvidence, enqueueRevalidation, processGovernanceBatch, readGovernanceBacklog };
