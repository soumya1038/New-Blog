const { CatalogDraft, CatalogSchemaVersion, CatalogSchemaAuditEvent, CatalogSchemaHead, CatalogSchemaFence } = require('../models/catalogFoundation');
const { runCatalogTransaction, QUERY_TIMEOUT_MS } = require('./catalogFoundationService');
const { BOOKMARK, bookmarkPayload, canonicalHash, orderedFields, fail } = require('../utils/catalogSchemaRules');

const query = (read, session) => read.lean().session(session ?? null).maxTimeMS(QUERY_TIMEOUT_MS);
const assertCategory = key => {
  if (key !== BOOKMARK) fail(404, 'Listing category unavailable.');
};

const checkedSchema = schema => {
  if (!schema || canonicalHash(schema.payload) !== schema.payloadHash) fail(503, 'Listing schema unavailable.');
  orderedFields(schema.payload);
  return schema;
};

const pinnedSchema = async (schemaId, session) =>
  checkedSchema(await query(CatalogSchemaVersion.findById(schemaId), session));

const activeSchema = async (key, session) => {
  assertCategory(key);
  const head = await query(CatalogSchemaHead.findById(key), session);
  if (!head) fail(404, 'Listing category unavailable.');
  const schema = await pinnedSchema(head.schemaId, session);
  if (schema.categoryKey !== key) fail(503, 'Listing schema unavailable.');
  return schema;
};

const schemaView = ({ categoryKey, version, payload }) => ({ categoryKey, version, ...payload });

const registerBookmark = (version = 1, payload = bookmarkPayload) => {
  if (!Number.isSafeInteger(version) || version < 1) fail(400, 'Invalid schema version.');
  orderedFields(payload);
  // The first rollout preserves the host's physical bookmark contract.
  for (const requirement of bookmarkPayload.fields) {
    const field = payload.fields.find(item => item.key === requirement.key);
    if (!field || canonicalHash(field) !== canonicalHash(requirement)) fail(400, 'Bookmark v1 field rules must be preserved.');
  }
  if (canonicalHash(payload.axes) !== canonicalHash(bookmarkPayload.axes) || payload.policyVersion !== bookmarkPayload.policyVersion) {
    fail(400, 'Bookmark catalog policy and axes must be preserved.');
  }
  const identity = { categoryKey: BOOKMARK, version };
  const payloadHash = canonicalHash(payload);
  return runCatalogTransaction(async session => {
    const existing = await query(CatalogSchemaVersion.findOne(identity), session);
    if (!existing) return (await new CatalogSchemaVersion({ ...identity, payload, payloadHash }).save({ session })).toObject();
    if (existing.payloadHash !== payloadHash) fail(409, 'This schema version has a different immutable payload.');
    return checkedSchema(existing);
  });
};

const activationImpact = async (version, session) => {
  const target = await query(CatalogSchemaVersion.findOne({ categoryKey: BOOKMARK, version }), session);
  if (!target) fail(404, 'Register the schema version before activation.');
  checkedSchema(target);
  const head = await query(CatalogSchemaHead.findById(BOOKMARK), session);
  const current = head ? await pinnedSchema(head.schemaId, session) : null;
  const affectedDrafts = current && current.version !== version
    ? await CatalogDraft.countDocuments({ apieSchemaId: current._id, status: 'draft' }).session(session ?? null).maxTimeMS(QUERY_TIMEOUT_MS)
    : 0;
  return { target, current, affectedDrafts };
};

const previewActivation = version => runCatalogTransaction(async session => {
  const { current, affectedDrafts } = await activationImpact(version, session);
  return { categoryKey: BOOKMARK, currentVersion: current?.version ?? 0, targetVersion: version, affectedDrafts };
});

const activateBookmark = ({ version, expectedVersion, actorRef, expectedAffectedDrafts = 0 }) => {
  if (typeof actorRef !== 'string' || !/^[\w.@-]{1,80}$/.test(actorRef) ||
    !Number.isSafeInteger(expectedVersion) || expectedVersion < 0 ||
    !Number.isSafeInteger(expectedAffectedDrafts) || expectedAffectedDrafts < 0) fail(400, 'Invalid activation approval.');
  return runCatalogTransaction(async session => {
    const { target, current, affectedDrafts } = await activationImpact(version, session);
    if (current?.version === version) {
      // Adds the fence to an existing Phase 1 pointer without reopening its activation history.
      await CatalogSchemaFence.updateOne({ _id: BOOKMARK }, { $setOnInsert: { fence: 0 } }, { upsert: true, session });
      return schemaView(target);
    }
    if ((current?.version ?? 0) !== expectedVersion || version <= expectedVersion || affectedDrafts !== expectedAffectedDrafts) {
      fail(409, 'Active schema or activation impact changed. Review it before activating.');
    }
    await CatalogSchemaFence.updateOne({ _id: BOOKMARK }, { $inc: { fence: 1 } }, { upsert: true, session });
    if (current) {
      const result = await CatalogSchemaHead.updateOne({ _id: BOOKMARK, schemaId: current._id },
        { $set: { schemaId: target._id } }, { session });
      if (!result.modifiedCount) fail(409, 'Active schema changed. Review it before activating.');
    } else {
      await new CatalogSchemaHead({ _id: BOOKMARK, schemaId: target._id }).save({ session });
    }
    await new CatalogSchemaAuditEvent({ categoryKey: BOOKMARK, schemaId: target._id, previousSchemaId: current?._id,
      actorRef, affectedDrafts }).save({ session });
    return schemaView(target);
  });
};

const fenceActiveSchema = async (schema, session) => {
  const head = await query(CatalogSchemaHead.findById(schema.categoryKey), session);
  if (String(head?.schemaId) !== String(schema._id)) fail(409, 'This draft uses a retired schema version.');
  const result = await CatalogSchemaFence.updateOne({ _id: schema.categoryKey }, { $inc: { fence: 1 } }, { session });
  if (!result.modifiedCount) fail(503, 'The schema coordination record is unavailable.');
};

module.exports = { activeSchema, pinnedSchema, schemaView, registerBookmark, previewActivation, activateBookmark, fenceActiveSchema };
