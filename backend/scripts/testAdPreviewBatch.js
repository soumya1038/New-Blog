const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { storefrontCards } = require('../services/adPreview');
const { withReplica } = require('./runRazorpayTestReplica');
const { MongoClient } = require('mongoose').mongo;

test('mixed empty storefront traffic shares one fresh read per batch without losing deadlines', async () => {
  assert.equal(process.env.NODE_ENV, 'test');
  await withReplica(async uri => {
    const client = await MongoClient.connect(uri, { monitorCommands: true });
    try {
      const db = client.db('ad_preview_test');
      await db.createCollection('adPreviewCampaigns');
      let reads = 0, writes = 0, latency = 150;
      client.on('commandStarted', ({ commandName }) => {
        if (commandName === 'find') reads++;
        if (['update', 'insert', 'delete'].includes(commandName)) writes++;
      });
      // Delay delivery of real cursor results without holding the event loop.
      const collection = db.collection('adPreviewCampaigns');
      const find = collection.find.bind(collection);
      db.collection = name => {
        assert.equal(name, 'adPreviewCampaigns');
        return { find(...args) {
          const cursor = find(...args);
          const read = cursor.toArray.bind(cursor);
          cursor.toArray = async () => {
            const result = await read();
            await delay(latency);
            return result;
          };
          return cursor;
        } };
      };
      const productId = '0123456789abcdef01234567';
      const pages = [
        { placement: 'search', query: 'mug', slots: 3 },
        { placement: 'category_browse', category: 'Kitchen', slots: 3 },
        { placement: 'pdp_banner', productId, slots: 1 },
        { placement: 'pdp_related', productId, slots: 4 },
      ];
      for (let i = 1; i <= 3; i++) {
        const start = performance.now();
        const results = await Promise.all(pages.map(page => storefrontCards(db, page)));
        console.log({ reads, ms: Math.round(performance.now() - start), outcomes: results.map(r => r.status) });
        assert.ok(results.every(r => r.status === 'empty' && !r.sponsored.length));
        assert.equal(reads, i);
      }
      latency = 320;
      const slow = await storefrontCards(db, pages[0]);
      assert.deepEqual(slow, { status: 'timeout', sponsored: [] });
      latency = 0;
      assert.equal((await storefrontCards(db, pages[0])).status, 'empty');
      assert.equal(writes, 0);
    } finally { await client.close(); }
  }, { compactCache: true });
});

test('bulk auctions see same-size edits and revocations in the next snapshot', async () => {
  assert.equal(process.env.NODE_ENV, 'test');
  const { fixture, seed } = require('./smokeAdPreview');
  const { quotePreview } = require('../services/adPreview');
  await withReplica(async uri => {
    const client = await MongoClient.connect(uri);
    try {
      const db = client.db('ad_preview_test');
      const rows = Array.from({ length: 150 }, (_, i) => fixture(i + 1));
      await seed(db, rows);
      const target = rows[1];
      const organic = Object.freeze({ products: [] });
      const search = { placement: 'search', query: 'mug', slots: 1 };
      const winner = async (expected, ctx = search) => {
        const result = await quotePreview(db, ctx, organic);
        assert.equal(result.billingEnabled, false);
        assert.equal(result.organic, organic);
        assert.equal(result.status, 'ok');
        assert.equal(result.sponsored[0].offerId, expected);
        return result.quotes[0].estimatedCpcPaise;
      };
      const edit = async (name, fields, row = target) => {
        const result = await db.collection(name).updateOne({ _id: row[name]._id }, { $set: fields });
        assert.equal(result.modifiedCount, 1);
      };
      // Pause the first snapshot after its campaign cursor has returned.
      // A later request must see the edit, even while the first is running.
      const collection = db.collection.bind(db);
      const opened = Promise.withResolvers();
      const release = Promise.withResolvers();
      db.collection = name => {
        const coll = collection(name);
        if (name === 'adPreviewCampaigns') {
          db.collection = collection;
          const find = coll.find.bind(coll);
          coll.find = (...args) => {
            const cursor = find(...args);
            const read = cursor.toArray.bind(cursor);
            cursor.toArray = async () => {
              const data = await read();
              opened.resolve();
              await release.promise;
              return data;
            };
            return cursor;
          };
        }
        return coll;
      };
      const earlier = winner('offer-2');
      await Promise.race([opened.promise, earlier.then(() => assert.fail('Missing campaign read'))]);
      let later;
      try {
        await edit('adPreviewCampaigns', { reviewHold: true });
        later = winner('offer-1');
      } finally { release.resolve(); }
      await Promise.all([earlier, later]);
      await edit('adPreviewCampaigns', { reviewHold: false });
      const original = await winner('offer-2');
      assert.equal(await winner('offer-2'), original);
      // Same BSON length, position and ID. An ID or length comparison alone
      // would keep the old winner, or charge against a stale price setter.
      await edit('adPreviewCampaigns', { defaultBidPaise: 400 }, rows[0]);
      assert.ok(await winner('offer-2') > original);
      await edit('adPreviewCampaigns', { defaultBidPaise: 100 });
      await winner('offer-1');
      await edit('adPreviewCampaigns', { defaultBidPaise: 600 });
      await winner('offer-2');
      await edit('adPreviewSellers', { gstVerified: false });
      await winner('offer-1');
      await edit('adPreviewSellers', { gstVerified: true });
      await winner('offer-2');
      await edit('products', { title: 'Cup 2' });
      await winner('offer-1');
      await winner('offer-2', { ...search, query: 'cup' });
      await edit('products', { title: 'Mug 2' });
      await winner('offer-2');
      await edit('catalogoffers', { stock: 0 });
      await winner('offer-1');
      await edit('catalogoffers', { stock: 5 });
      await winner('offer-2');
      await edit('users', { isActive: false });
      await winner('offer-1');
      // Insufficient funds must skip the whole product read, but never
      // persist across a top-up or hide a lower-cost keyword.
      await db.collection('adPreviewSellers').updateMany({}, { $set: { availablePaise: 99 } });
      let productReads = 0;
      db.collection = name => {
        if (name === 'products') productReads++;
        return collection(name);
      };
      try {
        assert.equal((await quotePreview(db, search, organic)).status, 'empty');
        assert.equal(productReads, 0);
        await edit('adPreviewSellers', { availablePaise: 150 }, rows[0]);
        await edit('adPreviewCampaigns', { campaignType: 'manual',
          keywords: [{ term: 'mug', bidPaise: 300 }, { term: 'kitchen', bidPaise: 150 }] }, rows[0]);
        assert.equal((await quotePreview(db, search, organic)).status, 'empty');
        assert.equal(await winner('offer-1', { ...search, query: 'Kitchen' }), 100);
        assert.equal(productReads, 1);
      } finally { db.collection = collection; }
      await db.collection('adPreviewCampaigns').deleteMany({});
      const empty = await quotePreview(db, search, organic);
      assert.equal(empty.status, 'empty');
      assert.deepEqual(empty.sponsored, []);
    } finally { await client.close(); }
  }, { compactCache: true });
});

test('the sustained monitor fails on a write, closed cursor or lost history, including the last poll', async () => {
  const { monitorPreviewWrites } = require('./smokeAdPreview');
  for (const failure of ['write', 'closed', 'history', 'late', 'none']) {
    let reads = 0;
    const stream = {
      closed: false,
      async tryNext() {
        await delay(1);
        reads++;
        if (failure === 'history') throw Object.assign(Error('History lost'), { code: 286 });
        if (failure === 'closed') this.closed = true;
        if (failure === 'write' || (failure === 'late' && reads === 2)) return { operationType: 'insert' };
        return null;
      },
    };
    const finish = monitorPreviewWrites(stream);
    if (failure === 'none') {
      await finish();
      assert.equal(reads, 2);
    } else if (failure === 'history') await assert.rejects(finish(), { code: 286 });
    else await assert.rejects(finish(), /closed|database change/);
  }
});

test('the sustained monitor detects a real committed preview write between polls', async () => {
  assert.equal(process.env.NODE_ENV, 'test');
  const { monitorPreviewWrites } = require('./smokeAdPreview');
  await withReplica(async uri => {
    const client = await MongoClient.connect(uri);
    const db = client.db('ad_preview_test');
    const changes = db.watch([], { maxAwaitTimeMS: 100 });
    try {
      assert.equal(await changes.tryNext(), null);
      const finish = monitorPreviewWrites(changes);
      await db.collection('adPreviewCampaigns').insertOne({ diagnostic: true }, { writeConcern: { w: 'majority' } });
      await assert.rejects(finish(), /database change/);
    } finally {
      await changes.close();
      await client.close();
    }
  }, { compactCache: true });
});
