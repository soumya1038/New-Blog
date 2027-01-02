// Disposable loopback HTTP + MongoDB replica. Compare real organic controller
// results while changing only campaign data. No buyer or provider credentials.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const mongoose = require('mongoose');
const express = require('express');
const { withReplica } = require('./runRazorpayTestReplica');
const { fixture, seed } = require('./smokeAdPreview');
const { getProducts, getProductBySlug } = require('../controllers/productController');
const { setup } = require('../services/adCampaignSimulation');

async function exercise(db, base) {
  const records = Array.from({ length: 6 }, (_, i) => fixture(i + 1));
  const viewed = String(records[0].products._id);
  const second = records[1];
  second.products.thumbnail = 'https://untrusted.invalid/pixel';
  second.products.variantListings = [{ id: 'blue', active: true, title: 'Blue mug', price: 101.25,
    stock: 5, images: ['https://res.cloudinary.com/test/blue.png'] }];
  second.moderationflags.snapshot.identities.variants[0].id = 'blue';
  second.moderationflags.snapshot.compilation.listing.offers[0] = { variantId: 'blue', sellingPricePaise: 10125 };
  second.catalogoffers.sellingPricePaise = 10125;
  records[5].products.category = ['Other', 'Electronics', 'Audio'];
  await seed(db, records);
  const campaigns = db.collection('adPreviewCampaigns');
  await campaigns.updateMany({}, { $set: { status: 'paused' } });
  const get = async path => {
    const res = await fetch(base + '/marketplace' + path);
    assert.equal(res.status, 200, path);
    return res.json();
  };
  const organic = async () => {
    const search = await get('?search=mug&limit=3');
    const next = await get('?search=mug&limit=3&page=2');
    const category = await get('?category=Kitchen&limit=3');
    const sorted = await get('?category=Kitchen&sort=price&order=asc');
    assert.equal(search.total, 6);
    assert.equal(category.total, 5);
    assert.equal(new Set([...search.products, ...next.products].map(p => p._id)).size, 6);
    return { search, next, category, sorted };
  };
  const cards = async (surface, value, expected = 200, extra = {}) => {
    const res = await fetch(base + '/sponsored/' + surface, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value, ...extra }), signal: AbortSignal.timeout(5000),
    });
    assert.equal(res.status, expected);
    assert.match(res.headers.get('cache-control'), /no-store/);
    if (expected === 404) { await res.text(); return []; }
    const body = await res.json();
    assert.equal(body.billingEnabled, false);
    assert.equal(body.simulation, true);
    for (const item of body.sponsored) {
      assert.deepEqual(Object.keys(item).sort(),
        ['label', 'placement', 'pricePaise', 'slug', 'thumbnail', 'title', 'variantId']);
      assert.equal(item.label, 'Sponsored');
    }
    return body.sponsored;
  };
  const before = await organic();
  assert.deepEqual(await cards('search', 'mug'), []);
  const pageReads = [];
  const track = event => { if (event.commandName === 'find') pageReads.push(event.command.find); };
  db.client.on('commandStarted', track);
  try { assert.deepEqual(await cards('product', viewed), []); }
  finally { db.client.off('commandStarted', track); }
  assert.deepEqual(pageReads, ['adPreviewCampaigns'], 'an empty product page should need only one read');
  await campaigns.updateMany({}, { $set: { status: 'active' } });
  const placements = ['category_browse', 'pdp_banner', 'pdp_related'];
  for (const row of records) {
    await campaigns.insertMany(placements.map(placement => ({ ...row.adPreviewCampaigns,
      _id: placement + '-' + row.adPreviewCampaigns._id, placement })));
  }
  const search = await cards('search', 'Mug');
  assert.equal(search.length, 3);
  assert.deepEqual(search[0], { label: 'Sponsored', placement: 'search', title: 'Blue mug', slug: 'item-2',
    variantId: 'blue', pricePaise: 10125, thumbnail: 'https://res.cloudinary.com/test/blue.png' });
  assert.notEqual(before.search.products[0].slug, search[0].slug);
  assert.deepEqual(await cards('search', 'unmatched'), []);
  const category = await cards('category', 'Kitchen');
  assert.equal(category.length, 3);
  assert.ok(category.every(c => c.placement === 'category_browse' && c.slug !== 'item-6'));
  assert.deepEqual((await cards('category', 'Electronics')).map(c => c.slug), ['item-6']);
  assert.deepEqual(await cards('category', 'Other'), []);
  assert.deepEqual(await cards('category', 'Audio'), []);
  assert.deepEqual(await organic(), before);
  const highest = { _id: 'campaign-1' };
  await campaigns.updateOne(highest, { $set: { defaultBidPaise: 900 } });
  assert.equal((await cards('search', 'mug'))[0].slug, 'item-1');
  assert.deepEqual(await organic(), before);
  await campaigns.updateOne(highest, { $set: { defaultBidPaise: 300 } });
  assert.equal((await cards('search', 'mug'))[0].slug, 'item-2');
  console.log('PASS sponsored winner changed with bid while both organic pages stayed identical');
  const pdp = await get('/item-1');
  pageReads.length = 0;
  db.client.on('commandStarted', track);
  let product;
  try { product = await cards('product', viewed); }
  finally { db.client.off('commandStarted', track); }
  assert.equal(pageReads.filter(name => name === 'adPreviewCampaigns').length, 1);
  assert.equal(pageReads.filter(name => name === 'users').length, 1);
  console.log('PASS both product auctions share one snapshot and one eligibility scan');
  assert.equal(product[0].placement, 'pdp_banner');
  assert.equal(product[0].slug, 'item-2');
  assert.equal(product.length, 4);
  const { storefrontCards } = require('../services/adPreview');
  const combined = await Promise.all([
    { placement: 'search', query: 'Mug', slots: 3 },
    { placement: 'category_browse', category: 'Kitchen', slots: 3 },
    { placement: 'category_browse', category: 'unmatched', slots: 3 },
    { placement: 'pdp_banner', productId: String(viewed), slots: 1 },
    { placement: 'pdp_related', productId: String(viewed), slots: 4 },
  ].map(ctx => storefrontCards(db, ctx)));
  assert.deepEqual(combined.slice(0, 3).map(row => row.sponsored), [search, category, []]);
  assert.deepEqual(combined[3].sponsored, product.slice(0, 1));
  assert.ok(combined[4].sponsored.length && combined[4].sponsored.every(row => row.placement === 'pdp_related'));
  assert.ok(product.slice(1).every(c => c.placement === 'pdp_related'));
  assert.equal(new Set(product.map(c => c.slug)).size, product.length);
  assert.ok(product.every(c => !['item-1', 'item-6'].includes(c.slug)));
  assert.deepEqual((await get('/item-1')).related, pdp.related);
  const [kitchen, electronics, competitor] = await Promise.all([
    cards('category', 'Kitchen'), cards('category', 'Electronics'), cards('product', String(second.products._id)),
  ]);
  assert.deepEqual(kitchen, category);
  assert.deepEqual(electronics.map(c => c.slug), ['item-6']);
  assert.ok(competitor.length && competitor.every(c => !['item-2', 'item-6'].includes(c.slug)));
  console.log('PASS unchanged search pages, totals, category, price sort and organic related results with all four placements');
  for (const surface of ['checkout', 'orders', 'account', 'clicks', 'payments', 'settings', 'constructor']) {
    await cards(surface, 'mug', 400);
  }
  for (const extra of [{ bid: 200 }, { slots: 100 }, { sellerId: 'other' }, { placement: 'search' }]) {
    await cards('search', 'mug', 400, extra);
  }
  await cards('category', 'Kitchen,Electronics', 400);
  await cards('product', 'invalid', 400);
  await cards('search', { query: 'Mug' }, 400);
  await cards('search', 'a'.repeat(121), 400);
  await db.collection('adPreviewSellers').updateOne({ _id: second.users._id }, { $set: { gstVerified: false } });
  assert.ok((await cards('search', 'mug')).every(c => c.slug !== 'item-2'));
  await db.collection('adPreviewSellers').replaceOne({ _id: second.users._id }, second.adPreviewSellers);
  await db.collection('catalogoffers').updateOne({ _id: 'offer-2' }, { $set: { sellingPricePaise: 50 } });
  assert.ok((await cards('product', viewed)).every(c => c.slug !== 'item-2'));
  await db.collection('catalogoffers').replaceOne({ _id: 'offer-2' }, second.catalogoffers);
  await db.collection('products').updateOne({ _id: records[0].products._id }, { $set: { qcBlocked: true } });
  assert.deepEqual(await cards('product', viewed), []);
  await db.collection('products').updateOne({ _id: records[0].products._id }, { $set: { qcBlocked: false } });
  console.log('PASS private fields withheld, restricted contexts rejected, seller revocation, stale prices and viewed product hold');

  const original = db.client.withSession;
  const collection = db.collection;
  try {
    const { storefrontCards, quotePreview } = require('../services/adPreview');
    const context = { placement: 'search', query: 'mug', slots: 3 };
    let sessions = 0;
    const started = Promise.withResolvers(), resume = Promise.withResolvers();
    db.client.withSession = async () => {
      sessions++;
      started.resolve();
      await resume.promise;
      throw Error('test outage');
    };
    // Hold the first snapshot open. Later calls cannot share that snapshot.
    const full = Array.from({ length: 64 }, () => storefrontCards(db, context));
    await Promise.resolve();
    assert.equal(sessions, 1, 'A full idle batch should start before the next event-loop turn');
    await started.promise;
    const burst = [...full, ...Array.from({ length: 101 }, () => storefrontCards(db, context))];
    const other = Array.from({ length: 96 }, () => storefrontCards(db, { ...context, query: 'cup' }));
    const overflow = quotePreview(db, context, []);
    resume.resolve();
    const results = await Promise.all(burst);
    assert.equal(results.filter(r => r.status === 'busy').length, 5);
    assert.equal(results.filter(r => r.status === 'unavailable').length, 64 + 96);
    assert.ok((await Promise.all(other)).every(r => r.status === 'unavailable'));
    assert.equal((await overflow).status, 'busy');
    assert.equal(sessions, 2);
    console.log('PASS pending card limits, separate in-flight snapshot and quote isolation');

    db.client.withSession = async () => { throw Error('test outage'); };
    assert.deepEqual(await cards('search', 'mug'), []);
    const outage = await fetch(base + '/marketplace?search=mug&limit=3');
    assert.equal(outage.status, 500);
    assert.equal((await outage.json()).products, undefined);
    db.client.withSession = original;
    // Both paths read snapshots. Stall only the sponsored inventory cursor.
    let adReads = 0;
    db.collection = function (name, ...args) {
      if (name !== 'adPreviewCampaigns') return collection.call(this, name, ...args);
      return { find() { return this; }, limit() { return this; }, async toArray() {
        adReads++;
        await wait(450);
        throw Error('test stall');
      } };
    };
    const t = performance.now();
    const delayed = cards('search', 'mug');
    const page = await get('?search=mug&limit=3');
    assert.equal(page.total, 6);
    assert.deepEqual(await delayed, []);
    assert.equal(adReads, 1);
    const elapsed = Math.ceil(performance.now() - t);
    assert.ok(elapsed >= 240 && elapsed < 450);
    console.log('PASS organic reads during injected auction outage and timeout', { elapsed });
  } finally { db.client.withSession = original; db.collection = collection; }
  await wait(240);
  assert.equal((await cards('search', 'Mug'))[0].slug, 'item-2');
  process.env.NODE_ENV = 'production';
  try { await cards('search', 'Mug', 404); } finally { process.env.NODE_ENV = 'test'; }

  await seed(db, Array.from({ length: 976 }, (_, i) => {
    const row = fixture(i + 7);
    row.adPreviewCampaigns.placement = ['search', ...placements][i % 4];
    return row;
  }));
  assert.equal(await campaigns.countDocuments(), 1000);
  const stats = await db.admin().serverStatus();
  const writes = new Set(['insert', 'update', 'delete', 'findAndModify']);
  let changes = 0;
  const count = event => { if (writes.has(event.commandName)) changes++; };
  db.client.on('commandStarted', count);
  for (const clients of [1, 4, 12, 24, 48, 80, 120, 1]) {
    const times = [], start = performance.now(), cpu = process.cpuUsage();
    let empty = 0;
    await Promise.all(Array.from({ length: clients }, async () => {
      for (const [surface, value] of [['search', 'mug'], ['category', 'Kitchen'], ['product', viewed]]) {
        const t = performance.now();
        const result = await cards(surface, value);
        times.push(Math.ceil(performance.now() - t));
        if (!result.length || (surface === 'product' && !result.some(c => c.placement === 'pdp_related'))) empty++;
      }
    }));
    times.sort((a, b) => a - b);
    const used = process.cpuUsage(cpu);
    console.log(JSON.stringify({ clients, requests: times.length, empty, elapsedMs: Math.ceil(performance.now() - start),
      p95Ms: times[Math.ceil(times.length * .95) - 1], cpuMs: Math.ceil((used.user + used.system) / 1000),
      rssMiB: Math.ceil(process.memoryUsage().rss / 1048576) }));
    if (clients <= 4) assert.equal(empty, 0, 'Missed preview in normal traffic or after recovery');
    if (clients >= 12) await wait(500);
  }
  db.client.off('commandStarted', count);
  const end = await db.admin().serverStatus();
  assert.equal(changes, 0);
  for (const name of ['adSimLedger', 'adSimClicks', 'adSimImpressions', 'sellerearnings', 'orders', 'payments']) {
    assert.equal(await db.collection(name).countDocuments(), 0);
  }
  console.log('PASS recovery and no ad or financial writes', { connections: end.connections.current,
    dbOutMB: (end.network.bytesOut - stats.network.bytesOut) / 1e6 });
}

async function main() {
  assert.equal(process.env.NODE_ENV, 'test');
  await withReplica(async uri => {
    await mongoose.connect(uri, { dbName: 'ad_preview_test', autoIndex: false, autoCreate: false,
      maxPoolSize: 10, monitorCommands: true });
    let server;
    try {
      await setup(mongoose.connection.db);
      const app = express();
      app.use(express.json({ limit: '2kb' }));
      app.use('/sponsored', require('../routes/sponsoredRoutes'));
      app.get('/marketplace', getProducts);
      app.get('/marketplace/:slug', getProductBySlug);
      server = app.listen(0, '127.0.0.1');
      await once(server, 'listening');
      await exercise(mongoose.connection.db, 'http://127.0.0.1:' + server.address().port);
    } finally { server?.close(); await mongoose.disconnect(); }
  }, { compactCache: true });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
