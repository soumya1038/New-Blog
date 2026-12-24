const assert = require('node:assert/strict');
const { test } = require('node:test');
const { schemaOptions } = require('../utils/mongoStartup');
const { ensureSearchIndexes } = require('../utils/searchIndexBootstrap');
const { coverage } = require('../jobs/operationsMonitor');
const { boundary, interval } = require('../jobs/orderCompletion');

test('provisioned schema mode is explicit and unknown modes fail closed', () => {
  assert.deepEqual(schemaOptions({}), {});
  assert.deepEqual(schemaOptions({ MONGODB_SCHEMA_MODE: 'provisioned' }),
    { autoIndex: false, autoCreate: false });
  assert.throws(() => schemaOptions({ MONGODB_SCHEMA_MODE: 'typo' }));
});

test('read-only search checks recover after timeout without replacing a mismatched index', async t => {
  let mode = 'timeout';
  for (const name of ['Article', 'Blog']) {
    const model = require('../models/' + name);
    const [, expected] = model.schema.indexes().find(([key]) => Object.values(key).includes('text'));
    for (const action of ['dropIndex', 'createIndex']) {
      t.mock.method(model.collection, action, () => assert.fail('runtime DDL'));
    }
    t.mock.method(model.collection, 'indexes', async options => {
      assert.ok(options.maxTimeMS > 0);
      if (mode === 'timeout') throw Error('checkout timeout');
      const row = { ...expected, key: { _fts: 'text', _ftsx: 1 } };
      if (mode === 'drift' && name === 'Blog') row.weights = { ...expected.weights, title: 1 };
      if (mode === 'hidden') row.hidden = true;
      return mode === 'missing' ? [] : [row];
    });
  }
  await assert.rejects(ensureSearchIndexes(), /checkout timeout/);
  for (mode of ['drift', 'hidden', 'missing']) {
    await assert.rejects(ensureSearchIndexes(), { code: 'SEARCH_INDEX_MISMATCH' });
  }
  mode = 'healthy';
  await ensureSearchIndexes();
});

test('last successful work, not just registration, must cover the current UTC slot', () => {
  const now = boundary(Date.now()).getTime() + 15000;
  const completion = { coveredThrough: boundary(now), lastCompletedAt: new Date(now) };
  const good = { completion, oldest: now - 300000 };
  assert.deepEqual(coverage(good, now), { orderCompletion: 'ready', reconciliation: 'ready' });
  assert.deepEqual(coverage(good, now + interval), { orderCompletion: 'overdue', reconciliation: 'stale' });
  assert.equal(coverage({ ...good, oldest: null }, now).reconciliation, 'stale');
  assert.equal(coverage({ ...good, oldest: now - 600000 }, now).reconciliation, 'stale');
  assert.equal(coverage({ ...good, completion: { ...completion, flagged: 1 } }, now).orderCompletion, 'failed');
  assert.equal(coverage({ oldest: now }, now).orderCompletion, 'overdue');
});
