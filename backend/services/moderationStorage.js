const mongoose = require('mongoose');
const moderation = require('../models/marketplaceModeration');
const {
  CatalogProduct,
  CatalogVariant,
  CatalogOffer,
  CatalogListing,
  CatalogQcDecision,
  CatalogRegionalPromotion,
} = require('../models/catalogFoundation');
const { requireReplicaSetPrimary } = require('../utils/catalogStorage');
const { fail } = require('../utils/catalogSchemaRules');
const Product = require('../models/Product');
const models = [
  ...Object.values(moderation),
  CatalogProduct,
  CatalogVariant,
  CatalogOffer,
  CatalogListing,
  CatalogQcDecision,
  CatalogRegionalPromotion,
];
const immutable = new Set([
  CatalogListing,
  CatalogQcDecision,
  moderation.ModerationEvent,
  moderation.ModerationPhoto,
]);
const registry = moderation.ModerationEvidence;
const name = (m) => m.collection.name;

// Roles cover the new catalog collections only. Existing host roles must be scoped separately.
function privileges(db, role) {
  const scopes = role === 'registrar' ? [registry] : models;
  const grants = scopes.map((model) => ({
    resource: { db, collection: name(model) },
    actions:
      role === 'registrar'
        ? ['insert']
        : role === 'setup'
          ? ['createCollection', 'createIndex', 'listIndexes']
          : model === CatalogRegionalPromotion
            ? ['find', 'listIndexes']
            : [
                'find',
                'listIndexes',
                ...(model === registry ? [] : ['insert']),
                ...(immutable.has(model) || model === registry ? [] : ['update']),
              ],
  }));
  if (role === 'setup')
    grants.push({ resource: { db, collection: name(Product) }, actions: ['createIndex', 'listIndexes'] });
  return grants;
}
async function verifyRole(connection, role) {
  const db = connection.db;
  const { authInfo } = await db.command({ connectionStatus: 1, showPrivileges: true });
  const grants = authInfo.authenticatedUserPrivileges;
  if (!authInfo.authenticatedUsers.length || !grants)
    fail(503, 'Database authentication required for moderation.');
  for (const { resource, actions } of privileges(db.databaseName, role)) {
    const actual = new Set(
      grants
        .filter(
          ({ resource: r }) =>
            r.anyResource ||
            ((r.db === db.databaseName || r.db === '') &&
              (r.collection === resource.collection || r.collection === ''))
        )
        .flatMap((g) => g.actions)
    );
    if (
      actions.some((a) => !actual.has(a)) ||
      [
        'insert',
        'remove',
        'update',
        'find',
        'dropCollection',
        'dropDatabase',
        'createIndex',
        'collMod',
        'bypassDocumentValidation',
        'anyAction',
      ].some((a) => actual.has(a) && !actions.includes(a))
    )
      fail(503, 'Incorrect moderation database permissions.');
  }
}
let checked;
async function requireStorage() {
  const connection = mongoose.connection;
  if (checked && checked.client === connection.client && Date.now() < checked.until) return checked.ready;
  let stage = 'primary';
  const ready = (async () => {
    await requireReplicaSetPrimary(connection.db);
    stage = 'runtime';
    await verifyRole(connection, 'runtime');
    stage = 'indexes';
    for (const model of models) {
      const found = await connection.db.collection(name(model)).listIndexes({ timeoutMS: 4000 }).toArray();
      for (const [fields, options] of model.schema.indexes()) {
        if (
          !found.some(
            (index) =>
              !index.hidden &&
              !index.sparse &&
              (fields.title === 'text'
                ? index.weights?.title === 1
                : JSON.stringify(index.key) === JSON.stringify(fields)) &&
              Boolean(options.unique) === Boolean(index.unique) &&
              JSON.stringify(index.partialFilterExpression) === JSON.stringify(options.partialFilterExpression)
          )
        )
          fail(503, 'Moderation indexes are incomplete.');
      }
    }
  })().catch(error => {
    console.warn('[moderation] Storage check failed', { stage, code: Number(error.code) || 0 });
    fail(503, 'Product review storage needs setup. Your listing has not been submitted.');
  });
  checked = { client: connection.client, until: Date.now() + 30000, ready };
  return ready;
}
const available = async () =>
  requireStorage().then(
    () => true,
    () => false
  );
const productIndex = { qcManaged: 1, qcBlocked: 1, qcValidUntil: 1 };
async function provision() {
  if (require('../utils/catalogStorage').isCatalogRehearsalConnection(mongoose.connection))
    fail(400, 'Provision the marketplace database separately from the rehearsal.');
  await requireReplicaSetPrimary(mongoose.connection.db);
  for (const model of models) {
    await model.createCollection();
    await model.createIndexes();
  }
  await Product.collection.createIndex(productIndex, { partialFilterExpression: { qcManaged: true } });
}
module.exports = { models, privileges, verifyRole, provision, available, requireStorage, productIndex };
