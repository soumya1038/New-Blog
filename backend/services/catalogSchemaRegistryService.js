const { CatalogDraft, CatalogSchemaVersion, CatalogSchemaAuditEvent, CatalogSchemaHead, CatalogSchemaFence,
  CatalogGovernanceJob } = require('../models/catalogFoundation');
const { runCatalogTransaction, QUERY_TIMEOUT_MS } = require('./catalogFoundationService');
const { BOOKMARK, categories, hostTemplate, categoryPayload, canonicalHash, orderedFields, fail } = require('../utils/catalogSchemaRules');

const query = (read, session) => read.lean().session(session ?? null).maxTimeMS(QUERY_TIMEOUT_MS);
const checkedSchema = schema => {
  if (!schema || canonicalHash(schema.payload) !== schema.payloadHash) fail(503, 'Listing schema unavailable.');
  orderedFields(schema.payload);
  return schema;
};
const pinnedSchema = async (schemaId, session) =>
  checkedSchema(await query(CatalogSchemaVersion.findById(schemaId), session));

const activeSchema = async (key, session) => {
  hostTemplate(key);
  const head = await query(CatalogSchemaHead.findById(key), session);
  if (!head) fail(404, 'Listing category unavailable.');
  const schema = await pinnedSchema(head.schemaId, session);
  if (schema.categoryKey !== key) fail(503, 'Listing schema unavailable.');
  return schema;
};
const activeCategories = async () => {
  const heads = await query(CatalogSchemaHead.find({ _id: { $in: [...categories.keys()] } }));
  return heads.map(head => ({ categoryKey: head._id, label: hostTemplate(head._id).label }));
};
const schemaView = ({ categoryKey, version, payload }) => ({ categoryKey, version, ...payload });

const registerSchema = (categoryKey, version = 1, payload = categoryPayload(hostTemplate(categoryKey))) => {
  if (!Number.isSafeInteger(version) || version < 1) fail(400, 'Invalid schema version.');
  orderedFields(payload);
  const baseline = categoryPayload(hostTemplate(categoryKey));
  for (const requirement of baseline.fields) {
    const field = payload.fields.find(item => item.key === requirement.key);
    // Governing rules can require an existing optional field or its proof. The host data contract stays fixed.
    if (!field || (requirement.required && !field.required) ||
      canonicalHash({ ...field, required: requirement.required, evidenceRequired: undefined }) !== canonicalHash(requirement)) {
      fail(400, 'The approved host field contract must be preserved.');
    }
  }
  if (canonicalHash(payload.axes) !== canonicalHash(baseline.axes) || payload.policyVersion !== baseline.policyVersion) {
    fail(400, 'The approved physical catalog policy and axes must be preserved.');
  }
  const identity = { categoryKey, version };
  const payloadHash = canonicalHash(payload);
  return runCatalogTransaction(async session => {
    const existing = await query(CatalogSchemaVersion.findOne(identity), session);
    if (!existing) return (await new CatalogSchemaVersion({ ...identity, payload, payloadHash }).save({ session })).toObject();
    if (existing.payloadHash !== payloadHash) fail(409, 'This schema version has a different immutable payload.');
    return checkedSchema(existing);
  });
};

const activationImpact = async (categoryKey, version, session) => {
  hostTemplate(categoryKey);
  if (!Number.isSafeInteger(version) || version < 1) fail(400, 'Invalid schema version.');
  const target = await query(CatalogSchemaVersion.findOne({ categoryKey, version }), session);
  if (!target) fail(404, 'Register the schema version before activation.');
  checkedSchema(target);
  const head = await query(CatalogSchemaHead.findById(categoryKey), session);
  const current = head ? await pinnedSchema(head.schemaId, session) : null;
  const count = status => current && current.version !== version
    ? CatalogDraft.countDocuments({ apieSchemaId: { $eq: current._id, $type: 'objectId' }, status })
      .session(session).maxTimeMS(QUERY_TIMEOUT_MS) : 0;
  const previous = new Map(current?.payload.fields.map(field => [field.key, canonicalHash(field)]));
  const next = new Map(target.payload.fields.map(field => [field.key, canonicalHash(field)]));
  const impact = { categoryKey, currentVersion: current?.version ?? 0, targetVersion: version,
    currentHash: current?.payloadHash ?? null, targetHash: target.payloadHash,
    changedFields: [...new Set([...previous.keys(), ...next.keys()])].filter(key => previous.get(key) !== next.get(key)),
    affectedDrafts: await count('draft'), affectedSubmissions: await count('submitted'), affectedApprovals: await count('approved') };
  return { target, current, impact: { ...impact, impactHash: canonicalHash(impact) } };
};
const previewSchemaActivation = (categoryKey, version) => runCatalogTransaction(async session =>
  (await activationImpact(categoryKey, version, session)).impact);

const assertOperator = actorRef => {
  if (typeof actorRef !== 'string' || !/^[\w.@-]{1,80}$/.test(actorRef)) fail(400, 'Invalid governance operator.');
};

const activateSchema = ({ categoryKey, version, expectedVersion, actorRef, impactHash }) =>
  activate({ categoryKey, version, expectedVersion, actorRef, impactHash });

const activate = ({ categoryKey, version, expectedVersion, actorRef, impactHash, expectedAffectedDrafts }) => {
  assertOperator(actorRef);
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0 ||
    (expectedAffectedDrafts === undefined && !/^[a-f0-9]{64}$/.test(impactHash ?? ''))) fail(400, 'Invalid activation approval.');
  return runCatalogTransaction(async session => {
    const { target, current, impact } = await activationImpact(categoryKey, version, session);
    if (current?.version === version) {
      await CatalogSchemaFence.updateOne({ _id: categoryKey }, { $setOnInsert: { fence: 0 } }, { upsert: true, session });
      return schemaView(target);
    }
    const changed = expectedAffectedDrafts === undefined ? impactHash !== impact.impactHash :
      impact.affectedDrafts !== expectedAffectedDrafts || impact.affectedSubmissions > 0 || impact.affectedApprovals > 0;
    if (impact.currentVersion !== expectedVersion || version <= expectedVersion || changed) {
      fail(409, 'Active schema or activation impact changed. Review it before activating.');
    }
    await CatalogSchemaFence.updateOne({ _id: categoryKey }, { $inc: { fence: 1 } }, { upsert: true, session });
    if (current) {
      const result = await CatalogSchemaHead.updateOne({ _id: categoryKey, schemaId: current._id },
        { $set: { schemaId: target._id } }, { session });
      if (!result.modifiedCount) fail(409, 'Active schema changed. Review it before activating.');
      if (impact.affectedApprovals) await new CatalogGovernanceJob({ _id: 'schema:' + target._id,
        kind: 'schema', schemaId: current._id, actorRef }).save({ session });
    } else {
      await new CatalogSchemaHead({ _id: categoryKey, schemaId: target._id }).save({ session });
    }
    const { affectedDrafts, affectedSubmissions, affectedApprovals } = impact;
    await new CatalogSchemaAuditEvent({ categoryKey, schemaId: target._id, previousSchemaId: current?._id, actorRef,
      affectedDrafts, affectedSubmissions, affectedApprovals, impactHash: impact.impactHash }).save({ session });
    return schemaView(target);
  });
};

const touchSchemaFence = async (categoryKey, session) => {
  const result = await CatalogSchemaFence.updateOne({ _id: categoryKey }, { $inc: { fence: 1 } }, { session });
  if (!result.modifiedCount) fail(503, 'The schema coordination record is unavailable.');
};
const fenceActiveSchema = async (schema, session) => {
  const head = await query(CatalogSchemaHead.findById(schema.categoryKey), session);
  if (String(head?.schemaId) !== String(schema._id)) fail(409, 'This draft uses a retired schema version.');
  await touchSchemaFence(schema.categoryKey, session);
};

// Keep the original bookmark seed and fixture entry points working.
const registerBookmark = (version, payload) => registerSchema(BOOKMARK, version, payload);
const previewActivation = version => previewSchemaActivation(BOOKMARK, version);
const activateBookmark = ({ version, expectedVersion, actorRef, expectedAffectedDrafts = 0 }) =>
  activate({ categoryKey: BOOKMARK, version, expectedVersion, actorRef, expectedAffectedDrafts });

module.exports = { activeSchema, activeCategories, pinnedSchema, schemaView, registerSchema, previewSchemaActivation, activateSchema,
  registerBookmark, previewActivation, activateBookmark, fenceActiveSchema, touchSchemaFence, assertOperator };
