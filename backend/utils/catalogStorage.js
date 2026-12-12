const models = require('../models/catalogFoundation');

const rehearsalDb = 'lekhon_catalog_rehearsal';
const isCatalogRehearsalConnection = connection =>
  ['development', 'test'].includes(process.env.NODE_ENV) && connection.host === '127.0.0.1' && connection.name === rehearsalDb;
const isCatalogPilotEnabled = connection =>
  process.env.CATALOG_PHYSICAL_PILOT_ENABLED === 'true' && isCatalogRehearsalConnection(connection);
const isApieEnabled = connection => process.env.CATALOG_APIE_ENABLED === 'true' &&
  isCatalogRehearsalConnection(connection) && connection.getClient()?.options.directConnection === true;
const isApieCommerceEnabled = connection => process.env.CATALOG_APIE_COMMERCE_ENABLED === 'true' && isApieEnabled(connection);
const isCatalogRehearsalUri = (uri) => {
  if (!uri) return false;
  try {
    const url = new URL(uri);
    const options = [...url.searchParams.keys()];
    return url.protocol === 'mongodb:' && url.hostname === '127.0.0.1' && /^\d+$/.test(url.port) &&
      url.pathname === `/${rehearsalDb}` && !url.hash && url.searchParams.get('directConnection') === 'true' &&
      new Set(options).size === options.length && options.every(key => ['directConnection', 'authSource'].includes(key));
  } catch {
    return false;
  }
};

const requireReplicaSetPrimary = async (db) => {
  const topology = await db.admin().command({ hello: 1 }, { timeoutMS: 5000 });
  if (!topology.setName || !topology.isWritablePrimary) throw new Error('Catalog requires a replica-set primary.');
};

const apieModels = new Set([models.CatalogSchemaVersion, models.CatalogSchemaHead, models.CatalogSchemaAuditEvent,
  models.CatalogSchemaFence, models.CatalogClaim, models.CatalogCompilation, models.CatalogApieMutation,
  models.CatalogSkuCertification, models.CatalogSkuReadiness,
  models.CatalogGovernanceJob, models.CatalogApieEvidenceExpiry, models.CatalogGovernanceCheck, models.CatalogApieIntelligenceEvent,
  models.CatalogApieOfferReclamation]);
const isApieModel = model => apieModels.has(model);
const catalogIndexes = (model, includeApie) => model.schema.indexes()
  .filter(([, opts]) => includeApie || !opts.name?.startsWith('catalog_apie_'));
const requireCatalogModelIndexes = async (db, model, includeApie) => {
  const collection = model.collection.name;
  const actual = await db.collection(collection).listIndexes({ timeoutMS: 5000 }).toArray().catch(error => {
    if (error.code === 26) return [];
    throw error;
  });
  const expected = [[{ _id: 1 }, {}], ...catalogIndexes(model, includeApie)];
  for (const [keys, options] of expected) {
    if (!actual.some(index => JSON.stringify(index.key) === JSON.stringify(keys) &&
      Boolean(index.unique) === Boolean(options.unique) && !index.sparse &&
      JSON.stringify(index.partialFilterExpression) === JSON.stringify(options.partialFilterExpression) &&
      (!options.name || index.name === options.name) && !index.collation && !index.hidden)) {
      throw new Error(`Missing required catalog index on ${collection} (${Object.keys(keys).join(', ')}).`);
    }
  }
};
const requireCatalogIndexes = async (db, { includeApie = false } = {}) => {
  for (const model of Object.values(models).filter(model => includeApie || !isApieModel(model))) {
    await requireCatalogModelIndexes(db, model, includeApie);
  }
};

module.exports = { rehearsalDb, isCatalogRehearsalUri, isCatalogPilotEnabled, requireReplicaSetPrimary, requireCatalogIndexes,
  isApieModel, catalogIndexes, requireCatalogModelIndexes, isCatalogRehearsalConnection, isApieEnabled, isApieCommerceEnabled };
