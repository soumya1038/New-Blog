// Run only against the disposable loopback replica created here.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const mongoose = require('mongoose');
const { withReplica } = require('./runRazorpayTestReplica');
const Product = require('../models/Product');
const controller = require('../controllers/productController');
const { seasonAt } = require('../services/marketplaceMerchandising');
const { catalogue } = require('../services/marketplaceSections');
const oid = () => new mongoose.Types.ObjectId();
const product = (n, fields = {}) => ({
  _id: oid(), status: 'active', type: 'physical', currency: 'INR', title: 'Item ' + n, slug: 'item-' + n,
  createdAt: new Date(1700000000000 + n), category: ['Kitchen'], price: 500, physical: { stock: 2 },
  thumbnail: '/image-' + n, sellerId: oid(), searchKeywords: ['private'], digital: { fileUrl: 'private' },
  ...fields,
});
async function read(query = {}, expected = 200) {
  const res = { code: 200, set() {}, status(c) { this.code = c; return this; }, json(body) { this.body = body; } };
  await controller.getCatalogueSections({ query }, res);
  assert.equal(res.code, expected);
  return res.body;
}

test('seasonal windows start at India midnight and expire without overlapping', () => {
  for (const [month, slug] of [[1, 'new-year'], [4, 'summer'], [6, 'back-to-study'], [9, 'festive'], [12, 'year-end']]) {
    const now = Date.UTC(2027, month - 1, 1) - 330 * 60000;
    const current = seasonAt(now);
    assert.equal(current.id, 'season:' + slug);
    assert.equal(current.startsAt, new Date(now).toISOString());
    assert.equal(seasonAt(now - 1).endsAt, current.startsAt);
    assert.equal(seasonAt(Date.parse(current.endsAt) - 1).id, current.id);
  }
});

test('inventory-wide sections, isolated personal ordering and failure recovery', async () => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(typeof controller.getCatalogueSections, 'function');
  await withReplica(async uri => {
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\//);
    await mongoose.connect(uri, { dbName: 'catalogue_sections_test', autoIndex: false, autoCreate: false });
    try {
      const collection = Product.collection;
      await collection.createIndex({ status: 1, type: 1 });
      await read({ rank: 'paid' }, 400);
      const empty = await read();
      assert.deepEqual(empty.sections, []);
      assert.equal(empty.featuredDealId, undefined);
      const sale = product(1, { category: ['Electronics'], variantListings: [
        { id: 'cheap', stock: 0, price: 1, compareAtPrice: 1500 },
        { id: 'regular', active: true, stock: 4, price: 80 },
        { id: 'sale', active: true, stock: 4, price: 100, compareAtPrice: 400, images: ['/blue'] },
      ] });
      const popular = product(2, { stats: { sales: 100 }, category: ['Electronics'] });
      const wellRated = product(3, { averageRating: 4.8, reviewCount: 50, category: ['Electronics'] });
      const fresh = Array.from({ length: 30 }, (_, i) => product(i + 10, {
        stats: { sales: 1 }, price: 499.99, compareAtPrice: 600, averageRating: 5, reviewCount: 1,
      }));
      const excluded = [{ status: 'paused' }, { status: 'draft' }, { physical: { stock: 1, minimumOrderQuantity: 2 } },
        { qcManaged: true, qcBlocked: true }, { qcManaged: true, qcBlocked: false, qcApproval: oid(), qcValidUntil: new Date(0) },
        { currency: 'USD' }, { price: -1 }, { price: 0.001 }, { isFree: true, price: 5 }, { slug: '../unsafe' },
        { category: 'Kitchen' }, { variantListings: {} },
        { variantListings: [{ id: 'red', stock: 3, price: 1 }, { id: 'red', stock: 5, price: 2 }] },
      ].map((f, i) => product(100 + i, { stats: { sales: 999 }, ...f }));
      await collection.insertMany([sale, popular, wellRated, ...fresh, ...excluded]);
      const data = await read();
      assert.equal(data.version, 1);
      assert.ok(!JSON.stringify(data).includes('private'));
      const ids = new Map(data.products.map(p => [String(p._id) + (p.selectedVariantId ? '::' + p.selectedVariantId : ''), p]));
      assert.equal(ids.size, data.products.length);
      assert.ok(data.products.every(p => !p.sellerId && !excluded.some(x => x.slug === p.slug)));
      const rows = id => data.sections.find(s => s.id === id).items.map(key => ids.get(key));
      assert.equal(rows('new-arrivals')[0].slug, 'item-39');
      assert.equal(rows('best-sellers')[0].slug, popular.slug);
      assert.equal(rows('latest-deals')[0].selectedVariantId, 'sale');
      assert.equal(rows('latest-deals')[0].compareAtPrice, 400);
      assert.equal(rows('latest-deals')[0].thumbnail, '/blue');
      assert.equal(data.featuredDealId, String(sale._id) + '::sale');
      const [winter, summer] = await Promise.all([
        catalogue(5000, Date.UTC(2027, 0, 2)), catalogue(5000, Date.UTC(2027, 3, 2)),
      ]);
      const findSeason = response => response.sections.find(s => s.id.startsWith('season:'));
      const january = findSeason(winter);
      assert.equal(january.id, 'season:new-year');
      assert.equal(january.items.length, 3);
      assert.ok(january.items.includes(january.coverId) && !january.coverId.startsWith(String(sale._id)));
      assert.ok(january.items.includes(String(sale._id) + '::regular'));
      assert.equal(findSeason(summer).id, 'season:summer');
      assert.equal(findSeason(summer).items.length, 8);
      assert.deepEqual(winter.posters, summer.posters);
      assert.deepEqual(winter.decks, summer.decks);
      assert.deepEqual(winter.sections.slice(0, -1), summer.sections.slice(0, -1));
      assert.equal(findSeason(await catalogue(5000, Date.UTC(2027, 11, 2))).id, 'season:year-end');
      assert.ok(rows('under-500').every(p => p.price < 500));
      assert.ok(rows('price-500-plus').every(p => p.price >= 500));
      assert.equal(rows('category:electronics')[0].slug, wellRated.slug);
      assert.equal(rows('category:electronics').find(p => p.slug === sale.slug).selectedVariantId, 'regular');
      for (const s of data.sections) {
        assert.equal(new Set(s.items).size, s.items.length);
        assert.ok(s.items.every(key => ids.has(key)));
      }
      for (const p of data.posters) assert.ok(data.sections.find(s => s.id === p.sectionId).items.includes(p.coverId));
      for (const deck of data.decks) assert.ok(deck.items.every(i => data.sections.find(s => s.id === deck.sectionId).items.includes(i)));
      assert.deepEqual((await read()).sections, data.sections);
      const { recommendations } = require('../services/marketplaceSections');
      const personal = await recommendations({
        categories: ['Electronics'], types: ['physical'], exclude: [wellRated._id, popular._id],
      }, 5000);
      assert.equal(personal.length, 10);
      assert.equal(personal[0].slug, sale.slug);
      const ownShop = await recommendations({
        buyerId: sale.sellerId, categories: ['Electronics'], types: ['physical'], exclude: [wellRated._id, popular._id],
      }, 5000);
      assert.ok(ownShop.length && !ownShop.some(p => p.slug === sale.slug));
      assert.ok(personal.every(p => !p.sellerId && ![...excluded, wellRated, popular].some(x => x.slug === p.slug)));
      // A price edit between ranking and hydration must not mix revisions.
      const find = Product.find;
      try {
        Product.find = function (...args) {
          const query = find.apply(this, args);
          const exec = query.exec;
          query.exec = async function () {
            await collection.updateOne({ _id: sale._id }, { $set: { 'variantListings.2.price': 375 } });
            return exec.call(this);
          };
          return query;
        };
        assert.equal((await read()).products.find(p => p.selectedVariantId === 'sale').price, 100);
      } finally { Product.find = find; }
      assert.equal((await read()).products.find(p => p.selectedVariantId === 'sale')?.price, undefined);
      assert.ok(!(await read()).featuredDealId.startsWith(String(sale._id)));
      await collection.updateOne({ _id: sale._id }, { $set: { status: 'paused' } });
      assert.ok(!(await read()).products.some(p => p.slug === sale.slug));
      const aggregate = Product.aggregate;
      let calls = 0;
      try {
        Product.aggregate = () => { calls++; throw Error('simulated outage'); };
        const failed = await Promise.all(Array.from({ length: 8 }, () => read({}, 503)));
        assert.equal(calls, 1);
        assert.ok(failed.every(body => !body.products && !JSON.stringify(body).includes('outage')));
      } finally { Product.aggregate = aggregate; }
      assert.ok((await read()).sections.length);
      assert.equal(await collection.countDocuments(), 33 + excluded.length);
      await collection.updateOne({ _id: wellRated._id }, { $set: { status: 'paused' } });
      assert.equal(findSeason(await catalogue(5000, Date.UTC(2027, 0, 2))), undefined);
      await collection.updateOne({ _id: wellRated._id }, { $set: { status: 'active' } });
      await verifySharedOrder(collection);
      if (process.env.CATALOGUE_LOAD === 'true') await measure(collection);
    } finally { await mongoose.disconnect(); }
  }, { compactCache: true });
});

// Deliberately tie the quality, sales and date at every shelf boundary.
// Insertion order must not decide either the order or membership.
async function verifySharedOrder(collection) {
  const rows = Array.from({ length: 24 }, (_, i) => product(200 + i, {
    averageRating: 5, reviewCount: 500, stats: { sales: 200 },
    createdAt: new Date(1700000000000), category: ['Technology'],
    price: i % 2 ? 500 : 499.99,
  }));
  const ordered = rows.slice().sort((a, b) => Buffer.compare(b._id.id, a._id.id));
  const invalid = [
    { id: 'bad-mrp', price: 100, compareAtPrice: 900.001 },
    { id: 'bad-price', price: 100.001, compareAtPrice: 900 },
    { id: 'duplicate', price: 100, compareAtPrice: 900 },
  ].map((option, i) => product(300 + i, {
    variantListings: [{ id: 'regular', price: 80, stock: 2 }, { ...option, stock: 2 },
      ...(i === 2 ? [{ ...option, stock: 1 }] : [])],
  }));
  const docs = [...rows, ...invalid];
  await collection.insertMany(docs);
  try {
    const { sections } = await catalogue(5000, Date.UTC(2027, 0, 2));
    const ids = key => sections.find(s => s.id === key).items;
    const first = (list, n = 8) => list.slice(0, n).map(p => String(p._id));
    assert.deepEqual(ids('type:physical'), first(ordered, 4));
    assert.deepEqual(ids('category:technology'), first(ordered));
    assert.deepEqual(ids('season:new-year'), first(ordered));
    assert.deepEqual(ids('under-500'), first(ordered.filter(p => p.price < 500)));
    assert.deepEqual(ids('price-500-plus'), first(ordered.filter(p => p.price >= 500)));
    assert.deepEqual(ids('best-sellers'), first(ordered, 12));
    assert.ok(ids('latest-deals').every(key => invalid.every(p => !key.startsWith(String(p._id)))));
  } finally {
    await collection.deleteMany({ _id: { $in: docs.map(p => p._id) } });
  }
}

// Synchronized bursts on disposable storage only. Include JSON serialization.
async function measure(collection) {
  const categories = ['Kitchen', 'Electronics', 'Home decor', 'Clothing', 'Footwear', 'Technology'];
  const counters = async () => (await mongoose.connection.db.admin().serverStatus()).metrics.queryExecutor;
  for (const size of [1000, 10000]) {
    const start = await collection.countDocuments();
    const rows = Array.from({ length: size - start }, (_, i) => product(i + start + 1000, {
      stats: { sales: i % 51 }, category: [categories[i % categories.length]], averageRating: 4,
      reviewCount: i % 31, price: 1 + i % 900, compareAtPrice: 1000,
      ...(i % 4 === 0 && { variantListings: [{ id: 'available', stock: 3, price: 124, compareAtPrice: 200 }] }),
    }));
    await collection.insertMany(rows);
    await read();
    for (const concurrency of [1, 8, 32]) {
      const durations = [];
      const before = await counters();
      const aggregate = Product.aggregate;
      let batches = 0, bytes = 0, errors = 0;
      const cpu = process.cpuUsage();
      const begin = performance.now();
      try {
        Product.aggregate = function (...args) { batches++; return aggregate.apply(this, args); };
        for (let round = 0; round < 6; round++) {
          await Promise.all(Array.from({ length: concurrency }, async () => {
            const t = performance.now();
            try {
              const data = await read();
              bytes = Buffer.byteLength(JSON.stringify(data));
              assert.ok(data.products.length <= 132 && data.sections.length > 0);
            } catch { errors++; }
            durations.push(performance.now() - t);
          }));
        }
      } finally { Product.aggregate = aggregate; }
      const elapsed = performance.now() - begin;
      const used = process.cpuUsage(cpu);
      const after = await counters();
      durations.sort((a, b) => a - b);
      console.log(JSON.stringify({ size, concurrency, requests: durations.length, batches, errors, bytes,
        rps: Math.round(durations.length * 1000 / elapsed), p95ms: Math.ceil(durations[Math.ceil(durations.length * .95) - 1]),
        examined: after.scannedObjects - before.scannedObjects,
        cpuMs: Math.round((used.user + used.system) / 1000), rssMiB: Math.round(process.memoryUsage().rss / 1048576) }));
      assert.equal(errors, 0);
    }
  }
}
