// Operator command only. Never import runtime credentials, call syncIndexes,
// or drop indexes. Stop for review on any drift, even in a different collection.
const { isDeepStrictEqual } = require('node:util');
const { MongoClient } = require('mongoose').mongo;
const { fulfillmentKeys } = require('../utils/mongoStartup');
const { simulationIndexes } = require('../utils/simulationIndexes');
const { searchDefinition, matchesSearchIndex } = require('../utils/searchIndexBootstrap');
const { messageRetentionIndexes, assertNoMessageTtlIndexes } = require('../utils/messageRetentionIndexes');

function definitions() {
  const entries = fulfillmentKeys().map(([model, key]) => [model.collection.name, key, { unique: true }]);
  entries.push(
    ['orders', ...require('../utils/couponHistoryIndex')()],
    ['orders', { status: 1, 'shipping.shippedAt': 1, _id: 1 }],
    ['sellerearnings', { status: 1, holdUntil: 1, _id: 1 }],
    ['adPreviewCampaigns', { placement: 1, status: 1, endsAt: 1 }],
    ['adPreviewCampaigns', { sellerId: 1, _id: 1 }],
    ...messageRetentionIndexes.map(({ key, options }) => ['messages', key, options])
  );
  for (const model of [require('../models/Blog'), require('../models/Article')]) {
    const [key, { name, weights, default_language }] = searchDefinition(model);
    entries.push([model.collection.name, key, { name, weights, default_language }]);
  }
  return entries;
}

async function plan(db, entries) {
  const loaded = new Map();
  const result = [];
  for (const [collection, key, options = {}] of entries) {
    if (!loaded.has(collection)) {
      try {
        const indexes = await db.collection(collection).listIndexes({ maxTimeMS: 5000 }).toArray();
        if (collection === 'messages') assertNoMessageTtlIndexes(indexes);
        loaded.set(collection, indexes);
      } catch (error) {
        if (error.code === 26) loaded.set(collection, []);
        else if (error.code === 13 || error.code === 8000) loaded.set(collection, null);
        else throw error;
      }
    }
    const name = options.name || Object.entries(key).flat().join('_');
    if (loaded.get(collection) === null) {
      result.push({ collection, name, status: 'unverified' });
      continue;
    }
    const sameKey = row => JSON.stringify(row.key) === JSON.stringify(key);
    const rows = loaded.get(collection).filter(row => row.name === name || sameKey(row) ||
      (options.weights && Object.values(row.key).includes('text')));
    const matches = rows.some(row => options.weights ? matchesSearchIndex(row, key, options) :
      sameKey(row) && !row.hidden && !row.sparse && !row.collation && row.expireAfterSeconds === undefined &&
      Boolean(row.unique) === Boolean(options.unique) &&
      isDeepStrictEqual(row.partialFilterExpression, options.partialFilterExpression));
    result.push({ collection, key, options, name, status: matches ? 'ready' : rows.length ? 'conflict' : 'missing' });
  }
  return result;
}

async function provisionSet(db, apply, entries) {
  const inventory = await plan(db, entries);
  if (!apply) return inventory;
  if (inventory.some(row => row.status === 'unverified')) throw Error('INDEX_UNVERIFIED');
  if (inventory.some(row => row.status === 'conflict')) throw Error('INDEX_CONFLICT');
  for (const { collection, key, options, status } of inventory) {
    if (status === 'missing') await db.collection(collection).createIndex(key, {
      ...options, maxTimeMS: 60000, writeConcern: { w: 'majority' },
    });
  }
  return plan(db, entries);
}

const provision = (db, apply = false) => provisionSet(db, apply, definitions());
const provisionSimulation = (db, apply = false) => provisionSet(db, apply, simulationIndexes());

async function main() {
  const args = process.argv.slice(2);
  const { MONGODB_SCHEMA_URI: uri, MONGODB_SCHEMA_DATABASE: name } = process.env;
  const apply = args.length === 2 && args[0] === '--apply' && args[1] === name;
  if (!uri || !name || !/^[\w-]+$/.test(name) || ['admin', 'local', 'config'].includes(name) ||
      (args.length && !apply) || (apply && uri === process.env.MONGODB_URI)) throw Error('INVALID_SETUP');
  const client = new MongoClient(uri, { maxPoolSize: 1, serverSelectionTimeoutMS: 10000 });
  try {
    const db = client.db();
    if (db.databaseName !== name) throw Error('DATABASE_MISMATCH');
    const rows = await provision(db, apply);
    console.table(rows.map(({ collection, name, status }) => ({ collection, name, status })));
    if (rows.some(row => row.status !== 'ready')) process.exitCode = 2;
  } finally { await client.close(); }
}

if (require.main === module) main().catch(error => {
  const reason = ['INVALID_SETUP', 'INDEX_CONFLICT', 'INDEX_UNVERIFIED', 'DATABASE_MISMATCH'].includes(error.message)
    ? error.message : Number(error.code) || 'CHECK_FAILED';
  console.error('[operations-indexes]', reason);
  process.exitCode = 1;
});
module.exports = { provision, provisionSimulation };
