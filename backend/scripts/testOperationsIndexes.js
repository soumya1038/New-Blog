const test = require('node:test');
const assert = require('node:assert/strict');
const { MongoClient } = require('mongoose').mongo;
const { withReplica } = require('./runRazorpayTestReplica');
const { provision, provisionSimulation } = require('./provisionOperationsIndexes');

test('insufficient inspection rights cannot authorize partial provisioning', async () => {
  const db = { collection: name => ({
    listIndexes: () => ({ toArray: async () => {
      if (name === 'adPreviewCampaigns') throw Object.assign(Error('denied'), { code: 8000 });
      return [];
    } }),
    createIndex: () => assert.fail('unexpected write'),
  }) };
  const inventory = await provision(db);
  assert.equal(inventory.filter(row => row.status === 'unverified').length, 2);
  await assert.rejects(provision(db, true), /INDEX_UNVERIFIED/);
  await assert.rejects(provisionSimulation(db, true), /INDEX_UNVERIFIED/);
});

test('inventory, conflict refusal, additive repair and repeat provisioning on a private replica', async () => {
  assert.equal(process.env.NODE_ENV, 'test');
  await withReplica(async uri => {
    const client = await MongoClient.connect(uri, { monitorCommands: true });
    try {
      const db = client.db('operations_schema_test');
      const ddl = [];
      client.on('commandStarted', ({ commandName }) => {
        if (['create', 'createIndexes', 'collMod', 'drop', 'dropIndexes'].includes(commandName)) ddl.push(commandName);
      });
      const empty = await provision(db);
      assert.equal(empty.length, 11);
      assert.ok(empty.every(row => row.status === 'missing'));
      assert.deepEqual(ddl, []);
      const orders = db.collection('orders');
      await orders.createIndex({ status: 1, 'shipping.shippedAt': 1, _id: 1 }, { sparse: true, name: 'conflict' });
      ddl.length = 0;
      await assert.rejects(provision(db, true), /INDEX_CONFLICT/);
      assert.deepEqual(ddl, []);
      await orders.dropIndex('conflict');
      await orders.insertOne({ status: 'shipped' });
      ddl.length = 0;
      const applied = await provision(db, true);
      assert.deepEqual(applied.filter(row => row.status !== 'ready'), []);
      assert.equal(ddl.length, 11);
      assert.ok(ddl.every(name => name === 'createIndexes'));
      ddl.length = 0;
      assert.deepEqual(await provision(db, true), applied);
      assert.deepEqual(ddl, []);
      assert.equal(await orders.countDocuments(), 1);
      const sim = await provisionSimulation(db, true);
      assert.equal(sim.length, 7);
      assert.ok(sim.every(row => row.status === 'ready' && !row.options.expireAfterSeconds));
      assert.deepEqual(ddl, Array(5).fill('createIndexes'));
      ddl.length = 0;
      assert.deepEqual(await provisionSimulation(db, true), sim);
      assert.deepEqual(ddl, []);
      await db.collection('messages').createIndex({ createdAt: 1 }, { expireAfterSeconds: 60 });
      ddl.length = 0;
      await assert.rejects(provision(db, true), { code: 'MESSAGE_TTL_CONFLICT' });
      assert.deepEqual(ddl, []);
    } finally { await client.close(); }
  }, { compactCache: true });
});
