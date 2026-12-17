const models = require('../models/catalogFoundation');

const rehearsalDb = 'lekhon_catalog_rehearsal';
const isCatalogPilotEnabled = (connection) => process.env.CATALOG_PHYSICAL_PILOT_ENABLED === 'true' &&
  ['development', 'test'].includes(process.env.NODE_ENV) && connection.host === '127.0.0.1' && connection.name === rehearsalDb;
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

const requireCatalogIndexes = async (db) => {
  for (const model of Object.values(models)) {
    const collection = model.collection.name;
    const actual = await db.collection(collection).listIndexes({ timeoutMS: 5000 }).toArray().catch(error => {
      if (error.code === 26) return [];
      throw error;
    });
    const expected = [[{ _id: 1 }, {}], ...model.schema.indexes()];
    for (const [keys, options] of expected) {
      if (!actual.some(index => JSON.stringify(index.key) === JSON.stringify(keys) &&
        Boolean(index.unique) === Boolean(options.unique) && !index.sparse &&
        JSON.stringify(index.partialFilterExpression) === JSON.stringify(options.partialFilterExpression) &&
        (!options.name || index.name === options.name) && !index.collation && !index.hidden)) {
        throw new Error(`Missing required catalog index on ${collection} (${Object.keys(keys).join(', ')}).`);
      }
    }
  }
};

module.exports = { rehearsalDb, isCatalogRehearsalUri, isCatalogPilotEnabled, requireReplicaSetPrimary, requireCatalogIndexes };
