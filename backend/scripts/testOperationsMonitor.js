const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createMonitor } = require('../jobs/operationsMonitor');
const { inspect, retire } = require('./retireLegacyMessageTtl');
const { messageRetentionIndexes } = require('../utils/messageRetentionIndexes');

test('stalled scheduler reads stay bounded, expire and recover without leaking errors', async () => {
  let time = 0, finish;
  const transitions = [];
  const monitor = createMonitor(() => time, checks => transitions.push(checks));
  assert.equal(monitor.snapshot().ready, false);
  monitor.recordCleanup('ok');
  await monitor.poll(() => true);
  assert.equal(monitor.snapshot().ready, true);
  const pending = monitor.poll(() => new Promise(resolve => { finish = resolve; }));
  await Promise.resolve();
  time += 90000;
  assert.equal(monitor.poll(() => assert.fail()), pending);
  assert.equal(monitor.snapshot().checks.orderScheduler, 'stale');
  finish(true);
  await pending;
  assert.equal(monitor.snapshot().ready, false);
  await monitor.poll(() => { throw Error('private'); });
  await monitor.poll(() => false);
  assert.equal(transitions.filter(x => x.orderScheduler === 'unavailable').length, 1);
  assert.ok(!JSON.stringify(transitions).includes('private'));
  await monitor.poll(() => true);
  assert.equal(monitor.snapshot().ready, true);
  time += 75 * 60000;
  await monitor.poll(() => true);
  assert.equal(monitor.snapshot().checks.messageRetention, 'stale');
  for (const state of ['disabled', 'ttl', 'indexes', 'failed']) {
    monitor.recordCleanup(state);
    assert.equal(monitor.snapshot().ready, false);
  }
  monitor.recordCleanup('ok');
  assert.equal(monitor.snapshot().ready, true);
});

test('retention repair refuses changed or incomplete inventory, other databases and missing backup', async () => {
  const base = messageRetentionIndexes.map(({ key, options }) => ({ key, ...options }));
  const ttl = { name: 'createdAt_1', key: { createdAt: 1 }, expireAfterSeconds: 2592000 };
  for (const change of [{ name: 'other' }, { key: { expiresAt: 1 } }, { expireAfterSeconds: 0 },
    { partialFilterExpression: {} }, { unique: true }]) {
    assert.throws(() => inspect([...base, { ...ttl, ...change }]));
  }
  assert.throws(() => inspect([ttl]));
  assert.throws(() => inspect([...base, ttl, ttl]));
  let reads = 0;
  const db = { databaseName: 'modern-blog', collection: () => ({
    listIndexes: () => ({ toArray: () => ++reads <= 3 ? [...base, ttl] : base }),
    dropIndex: () => assert.fail('unexpected drop'),
  }) };
  await assert.rejects(retire({ ...db, databaseName: 'other' }));
  assert.equal(await retire(db), 'legacy-ttl');
  await assert.rejects(retire(db, { apply: true }), /backup/);
  await assert.rejects(retire(db, { apply: true, backupConfirmed: true }), /changed/);
});

test('retiring only the legacy TTL preserves records and supports retry on a disposable replica',
  { skip: process.env.NODE_ENV !== 'test' || !process.env.CATALOG_APIE_TEST_MONGOD }, async () => {
    const { MongoClient } = require('mongoose').mongo;
    const { withReplica } = require('./runRazorpayTestReplica');
    await withReplica(async uri => {
      const client = new MongoClient(uri);
      try {
        const db = client.db('modern-blog');
        const messages = db.collection('messages');
        await messages.insertOne({ createdAt: new Date(), fixture: true });
        for (const { key, options } of messageRetentionIndexes) await messages.createIndex(key, options);
        await messages.createIndex({ createdAt: 1 }, { expireAfterSeconds: 2592000 });
        const approved = { apply: true, backupConfirmed: true };
        assert.equal(await retire(db), 'legacy-ttl');
        assert.equal(await retire(db, approved), 'retired');
        assert.equal(await retire(db, approved), 'already-clean');
        assert.equal(await messages.countDocuments({ fixture: true }), 1);
      } finally {
        await client.close();
      }
    }, { compactCache: true });
  });

test('only known scheduler reasons reach the public probe and none count as healthy', async () => {
  const monitor = createMonitor(() => 0, () => {}, () => {});
  monitor.recordCleanup('ok');
  for (const state of ['local-only', 'retrying', 'conflict']) {
    await monitor.poll(() => state);
    assert.equal(monitor.snapshot().checks.orderScheduler, state);
    assert.equal(monitor.snapshot().ready, false);
  }
  await monitor.poll(() => 'private failure');
  assert.equal(monitor.snapshot().checks.orderScheduler, 'unavailable');
  await monitor.poll(() => true);
  assert.equal(monitor.snapshot().ready, true);
});
