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
