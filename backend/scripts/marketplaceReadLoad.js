// Synthetic read load only. Use an isolated replica so server counters cover
// the requested jobs and cannot include customer activity.
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { withReplica } = require('./runRazorpayTestReplica');
const { getProducts, getProductSuggestions } = require('../controllers/productController');
const history = require('../services/buyerActivity');
const Product = require('../models/Product');
const Order = require('../models/Order');
const id = () => new mongoose.Types.ObjectId();

async function getPage(query) {
  let result;
  await getProducts({ query }, { set() {}, status() { return this; }, json(body) { result = body; } });
  assert.equal(result.success, true);
  return result;
}

async function verifyBatching() {
  const deals = require('../services/marketplaceDeals');
  const read = skip => deals({ status: 'active' }, { _id: 1 }, skip, 1, 5000);
  const original = Product.aggregate;
  let scans = 0, during;
  try {
    Product.aggregate = function (...args) {
      // A new caller arriving during a read must open its own snapshot.
      if (++scans === 1) during = read(0);
      return original.apply(this, args);
    };
    const [a, b, next] = await Promise.all([read(0), read(0), read(1)]);
    await during;
    // Two different pages and a duplicate share the first scan. The later
    // read above must start a fresh one, even while the first is in flight.
    assert.equal(scans, 2);
    assert.equal(a[0][0]._id.toString(), b[0][0]._id.toString());
    assert.notEqual(a[0][0]._id.toString(), next[0][0]._id.toString());
    const [last, empty, earlier, duplicate] = await Promise.all([999, 1000, 997, 999].map(read));
    assert.equal(last[1], 1000);
    assert.deepEqual(empty, [[], 1000]);
    assert.deepEqual(duplicate, last);
    assert.notEqual(String(earlier[0][0]._id), String(last[0][0]._id));
    const result = await getPage({ search: 'sample 0', limit: '1' });
    assert.equal(result.products[0].slug, 'sample-0');
    const deep = await getPage({ search: 'sample', page: '10', limit: '50' });
    assert.equal(deep.total, 1000);
    assert.equal(deep.pages, 10);
    assert.equal(deep.truncated, true);
    const before = scans;
    await getProducts({ query: { search: 'sample', page: '11' } }, {
      set() {}, status(code) { this.code = code; return this; },
      json(body) { assert.equal(this.code, 400); assert.equal(body.products, undefined); },
    });
    assert.equal(scans, before);
    assert.equal(new Set(deep.products.map(p => p.slug)).size, 50);
    const [hit, miss] = await Promise.all(['sample', 'nosuchname'].map(search => getPage({ search, sort: 'price' })));
    assert.equal(hit.total, 1000);
    assert.equal(miss.total, 0);
    // A suggestion must carry its option without pulling any seller profile
    // or digital media into the autocomplete response.
    const User = require('../models/User');
    const find = User.find;
    try {
      User.find = () => { throw Error('unexpected profile fetch'); };
      let summary;
      await getProductSuggestions({ query: { q: 'sample 0' } }, {
        set() {}, status() { return this; }, json(body) { summary = body; },
      });
      assert.equal(summary.success, true);
      assert.equal(summary.suggestions[0].slug, 'sample-0');
      assert.equal(summary.suggestions[0].selectedVariantId, 'blue');
      assert.equal(summary.suggestions[0].price, 150);
      assert.equal(summary.suggestions[0].sellerId, undefined);
    } finally { User.find = find; }
    Product.aggregate = () => { throw Error('read interrupted'); };
    const failed = await Promise.allSettled([read(0), read(0)]);
    assert.ok(failed.every(r => r.status === 'rejected' && r.reason.message === 'read interrupted'));
  } finally { Product.aggregate = original; }
  assert.equal((await read(0))[0].length, 1);
}

async function seed(start, total, buyerId, sellerId) {
  for (let offset = start; offset < total; offset += 500) {
    const products = Array.from({ length: 500 }, (_, i) => ({
      sellerId, price: 9999, type: 'physical', slug: 'sample-' + (offset + i), currency: 'INR',
      category: ['Sample', 'Sample', 'Group ' + (i % 10)],
      title: 'Sample ' + (offset + i), status: 'active', physical: { minimumOrderQuantity: 2 },
      variantListings: [
        { id: 'short', price: 1, compareAtPrice: 50, stock: 1 },
        { id: 'blue', price: 150, stock: 5, compareAtPrice: 180 },
        { id: 'other', price: 160, stock: 3, compareAtPrice: 210 },
      ],
    }));
    await Product.collection.insertMany(products);
    await Order.collection.insertMany(products.map((p, i) => ({
      buyerId: i % 10 ? buyerId : id(), status: 'paid', currency: 'INR', orderNumber: p.slug,
      createdAt: new Date(Date.now() + offset + i), payment: { paidAt: new Date() },
      ...(i % 23 ? {} : { couponClaims: [{ amountPaise: 300, code: 'SAMPLE' }] }),
    })));
  }
}

async function load(total, clients, buyerId) {
  const stats = () => mongoose.connection.db.admin().serverStatus();
  const before = await stats(), start = performance.now(), cpu = process.cpuUsage();
  const deals = [], coupons = [], searches = [];
  const original = Product.aggregate;
  let scans = 0;
  Product.aggregate = function (...args) { scans++; return original.apply(this, args); };
  let errors = 0;
  const response = valid => ({
    set() {}, status() { return this; }, json(data) { if (!valid(data)) errors++; },
  });
  try {
    await Promise.all(Array.from({ length: clients }, async () => {
      for (let i = 0; i < 4; i++) {
        const t = performance.now();
        await getProducts({ query: { collection: 'deals', sort: 'price' } }, response(b =>
          b.total === total && b.products?.length === 20 &&
          b.products.every(p => p.price === 150 && p.dealVariantId === 'blue')));
        const u = performance.now();
        deals.push(u - t);
        await history({ query: {}, params: { view: 'coupons' }, user: { _id: buyerId } }, response(b =>
          b.items?.length === 20 && b.items.every(row => row.coupons[0]?.amountPaise === 300)));
        coupons.push(performance.now() - u);
        const startSearch = performance.now();
        await getProducts({ query: { search: 'sample', limit: '20', includeCategories: 'true' } }, response(b =>
          b.total === total && b.products?.length === 20 &&
          b.navigation.categories.length === 11 && b.navigation.categories[0].count === total &&
          b.products.every(p => p.price === 150 && p.selectedVariantId === 'blue' && !p.dealVariantId)));
        searches.push(performance.now() - startSearch);
      }
    }));
  } finally { Product.aggregate = original; }
  const elapsed = performance.now() - start, usage = process.cpuUsage(cpu), after = await stats();
  const p95 = rows => Math.ceil(rows.sort((a, b) => a - b)[Math.ceil(.95 * rows.length) - 1]);
  const requests = deals.length + coupons.length + searches.length;
  console.log(JSON.stringify({ total, clients, requests, errors, scans, rps: Math.round(requests * 1000 / elapsed),
    searchP95: p95(searches), dealsP95: p95(deals), couponsP95: p95(coupons), cpuMs: Math.round((usage.user + usage.system) / 1000),
    rssMiB: Math.ceil(process.memoryUsage().rss / 1048576), connections: after.connections.current,
    examined: after.metrics.queryExecutor.scannedObjects - before.metrics.queryExecutor.scannedObjects }));
  assert.equal(errors, 0);
}

// A control for the best-case identical-query measurements. Each caller gets
// a different page of one broad search, so overlapping rows are also a failure.
async function distinctPages(total, clients, search = true) {
  const stats = () => mongoose.connection.db.admin().serverStatus();
  const before = await stats(), cpu = process.cpuUsage(), start = performance.now();
  const times = [], slugs = new Set();
  const results = await Promise.allSettled(Array.from({ length: clients }, async (_, i) => {
    const result = await getPage({ ...(search ? { search: 'sample' } : { collection: 'deals' }),
      page: String(i + 1), limit: '20' });
    times.push(performance.now() - start);
    assert.equal(result.total, total);
    assert.equal(result.products.length, 20);
    for (const row of result.products) {
      assert.equal(row.selectedVariantId, 'blue');
      assert.equal(row.price, 150);
      assert.ok(!slugs.has(row.slug));
      slugs.add(row.slug);
    }
  }));
  const elapsed = performance.now() - start, usage = process.cpuUsage(cpu), after = await stats();
  const failed = results.filter(row => row.status === 'rejected');
  console.log('DISTINCT', JSON.stringify({ total, search, clients, errors: failed.length,
    rps: Math.round(clients * 1000 / elapsed), maxMs: Math.ceil(Math.max(...times, 0)),
    cpuMs: Math.round((usage.user + usage.system) / 1000), rssMiB: Math.ceil(process.memoryUsage().rss / 1048576),
    connections: after.connections.current,
    examined: after.metrics.queryExecutor.scannedObjects - before.metrics.queryExecutor.scannedObjects }));
  if (failed.length) throw failed[0].reason;
  // The synthetic pages all fit one bounded window. Include hydration
  // and allow a small margin for seller lookups on the disposable server.
  assert.ok(after.metrics.queryExecutor.scannedObjects - before.metrics.queryExecutor.scannedObjects
    <= total + clients * 25, 'Repeated full scan for adjacent pages');
}

async function main() {
  assert.equal(process.env.NODE_ENV, 'test');
  await withReplica(async uri => {
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\//);
    await mongoose.connect(uri, { dbName: 'marketplace_read_test', autoCreate: false, autoIndex: false, maxPoolSize: 10 });
    try {
      await Product.collection.createIndex({ status: 1, type: 1 });
      await Order.collection.createIndex({ buyerId: 1, createdAt: -1 });
      await Order.collection.createIndex(...require('../utils/couponHistoryIndex')());
      const buyer = id(), seller = id();
      let count = 0;
      for (const total of [1000, 10000]) {
        await seed(count, total, buyer, seller);
        if (!count) await verifyBatching();
        count = total;
        for (const clients of [1, 5, 15]) await load(total, clients, buyer);
        for (const clients of [1, 5, 10]) await distinctPages(total, clients);
        await distinctPages(total, 15, false);
      }
    } finally { await mongoose.disconnect(); }
  }, { compactCache: true });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
