// Operator-only maintenance. Never imported by the server. Supply a short-lived
// index-only connection after confirming backup coverage and stopping other DDL.
const assert = require('node:assert/strict');
const { assertMessageRetentionIndexes } = require('../utils/messageRetentionIndexes');

function inspect(indexes) {
  const ttl = indexes.filter(index => Object.hasOwn(index, 'expireAfterSeconds'));
  const remaining = indexes.filter(index => !ttl.includes(index));
  assertMessageRetentionIndexes(remaining);
  if (!ttl.length) return false;
  const [index] = ttl;
  assert.equal(ttl.length, 1);
  assert.equal(index.name, 'createdAt_1');
  assert.deepEqual(index.key, { createdAt: 1 });
  assert.equal(index.expireAfterSeconds, 2592000);
  assert.ok(Object.keys(index).every(key =>
    ['v', 'name', 'key', 'expireAfterSeconds', 'background'].includes(key)), 'Unexpected TTL options');
  return true;
}

async function retire(db, { backupConfirmed = false, apply = false } = {}) {
  assert.equal(db.databaseName, 'modern-blog');
  const collection = db.collection('messages');
  const inventory = () => collection.listIndexes({ maxTimeMS: 5000 }).toArray();
  const before = await inventory();
  if (!inspect(before)) return 'already-clean';
  if (!apply) return 'legacy-ttl';
  assert.equal(backupConfirmed, true, 'Verified backup required');
  assert.deepEqual(await inventory(), before, 'Index list changed during review');
  await collection.dropIndex('createdAt_1', { maxTimeMS: 15000, writeConcern: { w: 'majority' } });
  const after = await inventory();
  assert.equal(inspect(after), false);
  const ordered = indexes => [...indexes].sort((a, b) => a.name.localeCompare(b.name));
  assert.deepEqual(ordered(after), ordered(before.filter(index => index.name !== 'createdAt_1')));
  return 'retired';
}

module.exports = { inspect, retire };
