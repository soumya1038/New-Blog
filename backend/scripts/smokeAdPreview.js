// Disposable MongoDB only. Use the real organic controller and backend preview together.
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const mongoose = require('mongoose');
const { ObjectId } = mongoose.mongo;
const { withReplica } = require('./runRazorpayTestReplica');
const { getProducts } = require('../controllers/productController');
const { policy } = require('../services/moderationListing');
const { preview, quotePreview } = require('../services/adPreview');

function fixture(i) {
  const applicationId = new ObjectId();
  const sellerId = new ObjectId(), productId = new ObjectId(), approvalId = new ObjectId();
  const offerId = 'offer-' + i, listingId = 'listing-' + i, fingerprint = String(i).padStart(64, '0');
  const until = new Date(Date.now() + 3600000);
  const from = new Date(Date.now() - 60000);
  const identities = { product: { _id: 'catalog-' + i }, variants: [
    { id: 'default', offer: { _id: offerId }, variant: { _id: 'variant-' + i } },
  ] };
  return {
    users: { _id: sellerId, isSeller: true, isActive: true, isVerified: true, username: 'shop-' + i },
    sellerapplications: { _id: applicationId, userId: sellerId, status: 'approved', attemptNumber: 1 },
    adPreviewSellers: { _id: sellerId, applicationId, attemptNumber: 1, kycVerified: true, gstVerified: true,
      trustScore: 90, validUntil: until, availablePaise: 10000 },
    products: { _id: productId, sellerId, title: i === 1 ? 'Mug' : 'Mug ' + i,
      slug: 'item-' + i, category: ['Kitchen'], type: 'physical', price: 100, currency: 'INR',
      status: 'active', physical: { stock: 5, minimumOrderQuantity: 1 }, qcManaged: true, qcApproval: approvalId,
      qcBlocked: false, qcValidUntil: until, createdAt: new Date(i * 1000) },
    moderationflags: { _id: approvalId, sellerId, productId, status: 'resolved', outcome: 'approve',
      revision: 1, fingerprint, policyReference: policy, snapshot: { identities, product: { physical: { minimumOrderQuantity: 1 } },
        compilation: { listing: { offers: [{ variantId: 'default', sellingPricePaise: 10000 }] } } } },
    catalogoffers: { _id: offerId, sellerId, productId: identities.product._id, variantId: 'variant-' + i,
      currency: 'INR', stock: 5, sellingPricePaise: 10000 },
    cataloglistings: { _id: listingId, offerId, version: 1,
      verifiedDelivery: { scope: 'domestic_only', destinationPincodes: ['700001'] },
      approval: { source: 'marketplace_qc', fingerprint, policyVersion: policy, decisionId: new ObjectId() } },
    adPreviewCampaigns: { _id: 'campaign-' + i, sellerId, revision: 1, status: 'active',
      startsAt: from, endsAt: until, placement: 'search', campaignType: 'automatic',
      scope: [{ productId, listingId, offerId }], defaultBidPaise: i === 2 ? 600 : 300,
      budgetFrom: from, budgetUntil: until, dailyBudgetPaise: 5000, spentPaise: 0 },
  };
}

async function seed(db, rows) {
  for (const key of Object.keys(rows[0])) await db.collection(key).insertMany(rows.map(r => r[key]));
}

async function organicSearch() {
  let response;
  await getProducts({ query: { search: 'mug' } }, {
    json(body) { response = body; },
    status(code) { throw Error('Organic search returned ' + code); },
  });
  return response;
}

async function verify(db) {
  const first = fixture(1), second = fixture(2);
  await seed(db, [first, second]);
  const search = { placement: 'search', query: 'MUG', slots: 1 };
  const organic = await organicSearch();
  const ids = organic.products.map(row => String(row._id));
  assert.deepEqual(ids, [first, second].map(row => String(row.products._id)));
  const result = await preview(db, search, organic);
  assert.equal(result.billingEnabled, false);
  assert.equal(result.quotes, undefined);
  assert.deepEqual(result.sponsored, [{ label: 'Sponsored', placement: 'search',
    productId: ids[1], offerId: 'offer-2', listingId: 'listing-2' }]);
  assert.deepEqual(result.organic.products.map(row => String(row._id)), ids);
  assert.deepEqual(await organicSearch(), organic);
  console.log('PASS independent sponsored and organic ranking');

  const campaigns = db.collection('adPreviewCampaigns');
  const change = async (fields, row = second) => campaigns.updateOne({ _id: row.adPreviewCampaigns._id }, { $set: fields });
  const check = async (offer, context = search) => {
    const res = await preview(db, context, organic);
    assert.equal(res.organic, organic);
    assert.equal(res.billingEnabled, false);
    assert.equal(res.status, offer ? 'ok' : 'empty');
    assert.equal(res.sponsored[0]?.offerId, offer);
  };
  await change({ campaignType: 'manual', keywords: [{ term: '  Mug ', bidPaise: 500 }] });
  await check('offer-2');
  await change({ keywords: [{ term: 'cup', bidPaise: 1000 }] });
  await check('offer-1');
  await change({ keywords: [{ term: 'mug', bidPaise: 900 }, { term: ' MUG', bidPaise: 600 }] });
  await check('offer-1');
  await change({ keywords: [{ term: 'laptop', bidPaise: 2000 }] });
  await check(undefined, { ...search, query: 'laptop' });
  await change({ campaignType: 'automatic', keywords: [] });
  for (const mutation of [
    { status: 'paused' }, { status: 'ended' }, { startsAt: new Date(Date.now() + 60000) },
    { endsAt: new Date() }, { budgetUntil: new Date() }, { spentPaise: 4401 }, { spentPaise: -500 },
    { dailyBudgetPaise: '5000' }, { sellerId: first.users._id },
    { scope: [{ ...second.adPreviewCampaigns.scope[0], listingId: 'listing-1' }] },
  ]) {
    await change(mutation);
    await check('offer-1');
    await campaigns.replaceOne({ _id: second.adPreviewCampaigns._id }, second.adPreviewCampaigns);
  }
  for (const [key, fields] of [
    ['adPreviewSellers', { trustScore: 0 }], ['adPreviewSellers', { availablePaise: 599 }],
    ['sellerapplications', { status: 'withdrawn' }], ['sellerapplications', { attemptNumber: 2 }],
    ['sellerapplications', { userId: first.users._id }], ['adPreviewSellers', { paused: true }],
    ['adPreviewSellers', { kycVerified: false }], ['adPreviewSellers', { gstVerified: false }],
    ['adPreviewSellers', { validUntil: new Date() }], ['users', { isActive: false }],
    ['users', { isVerified: false }], ['users', { suspendedUntil: new Date(Date.now() + 60000) }],
    ['products', { qcBlocked: true }], ['products', { qcValidUntil: new Date() }],
    ['products', { 'physical.minimumOrderQuantity': 6 }], ['products', { price: '100' }],
    ['adPreviewSellers', { kycVerified: [true] }], ['products', { 'physical.stock': 4 }],
    ['catalogoffers', { stock: 0 }], ['catalogoffers', { sellerId: first.users._id }],
    ['catalogoffers', { sellingPricePaise: 500 }], ['moderationflags', { outcome: 'hold' }],
    ['cataloglistings', { version: 2 }], ['cataloglistings', { 'approval.fingerprint': 'stale' }],
    ['cataloglistings', { 'approval.decisionId': null }], ['cataloglistings', { 'verifiedDelivery.destinationPincodes': [] }],
    ['products', { 'physical.minimumOrderQuantity': 2 }], ['catalogoffers', { floorPricePaise: 9000 }],
    ['moderationflags', { 'snapshot.identities.variants.1': second.moderationflags.snapshot.identities.variants[0] }],
    ['moderationflags', { 'snapshot.compilation.listing.offers.1': second.moderationflags.snapshot.compilation.listing.offers[0] }],
  ]) {
    const filter = { _id: second[key]._id };
    await db.collection(key).updateOne(filter, { $set: fields });
    await check('offer-1');
    await db.collection(key).replaceOne(filter, second[key]);
  }
  await check('offer-2');
  console.log('PASS manual keywords, seller verification, campaign expiry, funding, QC and stock changes');

  for (const placement of ['pdp_related', 'pdp_banner', 'category_browse']) {
    await campaigns.updateMany({}, { $set: { placement } });
    const context = placement === 'category_browse'
      ? { placement, category: 'Kitchen', slots: 1 }
      : { placement, productId: ids[0], slots: 1 };
    await check('offer-2', context);
    await db.collection('products').updateOne({ _id: second.products._id }, { $set: { category: ['Tech'] } });
    await check(placement === 'category_browse' ? 'offer-1' : undefined, context);
    await db.collection('products').replaceOne({ _id: second.products._id }, second.products);
    if (placement !== 'category_browse') await check('offer-1', { ...context, productId: ids[1] });
  }
  await campaigns.updateMany({}, { $set: { placement: 'search' } });
  for (const context of [
    ...['account_area', 'checkout', 'payments', 'orders', 'settings', 'pdp_banner'].map(placement => ({ ...search, placement })),
    { ...search, bidPaise: 1000 }, { ...search, query: { $ne: null } }, { ...search, query: ' ' },
    { ...search, query: 'x'.repeat(121) }, { ...search, slots: -1 }, { ...search, sellerId: ids[0] },
  ]) {
    const res = await preview(db, context, organic);
    assert.equal(res.status, 'invalid');
    assert.deepEqual(res.sponsored, []);
    assert.equal(res.organic, organic);
  }
  console.log('PASS placements, competitors, category mismatch, restricted pages and tampered requests');

  assert.equal((await preview(db.client.db('wrong'), search, organic)).status, 'disabled');
  const offline = new mongoose.mongo.MongoClient('mongodb://127.0.0.1:1/ad_preview_test', {
    serverSelectionTimeoutMS: 1000, connectTimeoutMS: 100, directConnection: true,
  });
  try {
    const before = performance.now();
    const timeout = await preview(offline.db(), search, organic);
    assert.equal(timeout.status, 'timeout');
    assert.ok(performance.now() - before < 500);
    assert.equal(timeout.organic, organic);
    assert.deepEqual(timeout.sponsored, []);
  } finally {
    await offline.close();
  }
  const stopped = new mongoose.mongo.MongoClient('mongodb://' + db.client.options.hosts[0]);
  await stopped.connect();
  await stopped.close();
  const failure = await preview(stopped.db('ad_preview_test'), search, organic);
  assert.equal(failure.status, 'unavailable');
  assert.equal(failure.organic, organic);
  assert.deepEqual(failure.sponsored, []);
  await check('offer-2');
  assert.deepEqual(await organicSearch(), organic);
  console.log('PASS test database isolation, timeout, disconnection, unchanged organic results and recovery');

  const parallel = await Promise.all(Array.from({ length: 12 }, (_, i) =>
    preview(db, { ...search, query: i % 2 ? 'item-1' : 'mug' }, { i })));
  assert.deepEqual(parallel.map(r => r.status), [...Array(9).fill('ok'), ...Array(3).fill('busy')]);
  parallel.forEach((r, i) => {
    assert.equal(r.organic.i, i);
    assert.equal(r.sponsored[0]?.offerId, i >= 9 ? undefined : i % 2 ? 'offer-1' : 'offer-2');
  });
  await check('offer-2');
  console.log('PASS bounded concurrent admission and release');
  const counts = await Promise.all([2, 1, 2, 1].map(slots =>
    preview(db, { ...search, slots }, organic).then(r => r.sponsored.length)));
  assert.deepEqual(counts, [2, 1, 2, 1]);

  await change({ campaignType: 'manual', keywords: [{ term: 'mug', bidPaise: 800 }] });
  await change({ campaignType: 'manual', keywords: [{ term: 'mug', bidPaise: 500 }] }, first);
  const mixed = await Promise.all(['mug', 'item-1', 'mug', 'item-2'].map(query =>
    preview(db, { ...search, query }, organic)));
  assert.deepEqual(mixed.map(r => r.sponsored[0]?.offerId), ['offer-2', undefined, 'offer-2', undefined]);
  for (const row of [first, second]) await campaigns.replaceOne({ _id: row.adPreviewCampaigns._id }, row.adPreviewCampaigns);
  const variant = { id: 'blue', active: true, stock: 5, price: 100 };
  const filter = { _id: second.products._id };
  await db.collection('products').updateOne(filter, { $set: { variantListings: [variant] } });
  await check('offer-1');
  await db.collection('moderationflags').updateOne({ _id: second.moderationflags._id }, { $set: {
    'snapshot.identities.variants.0.id': variant.id,
    'snapshot.compilation.listing.offers.0.variantId': variant.id,
  } });
  await check('offer-2');
  await db.collection('products').updateOne(filter, { $set: { 'variantListings.0.active': false } });
  await check('offer-1');
  await db.collection('products').replaceOne(filter, second.products);
  await db.collection('moderationflags').replaceOne({ _id: second.moderationflags._id }, second.moderationflags);
  await check('offer-2');
  console.log('PASS independent manual matches and approved variant binding');

  // Change both records together during auctions. Only a torn read can
  // combine the high bid with enough funds for the second seller to win.
  const server = db.client.options.hosts[0];
  const writer = new mongoose.mongo.MongoClient('mongodb://' + server);
  await writer.connect();
  try {
    const external = writer.db(db.databaseName);
    const update = async (bid, balance) => {
      await writer.withSession(session => session.withTransaction(async () => {
        await external.collection('adPreviewCampaigns').updateOne({ _id: second.adPreviewCampaigns._id },
          { $set: { defaultBidPaise: bid } }, { session });
        await external.collection('adPreviewSellers').updateOne({ _id: second.users._id },
          { $set: { availablePaise: balance } }, { session });
      }));
    };
    await update(600, 500);
    const race = async () => {
      for (let i = 0; i < 12; i++) await update(...(i % 2 ? [600, 500] : [200, 800]));
    };
    const reader = async () => {
      for (let i = 0; i < 12; i++) await check('offer-1');
    };
    await Promise.all([reader(), race()]);
    await update(600, 10000);
    await check('offer-2');
  } finally {
    await writer.close();
  }
  console.log('PASS concurrent bid and balance changes');
}

// The disposable replica has a small oplog shared with financial traffic.
// Consume it throughout the run. A closed stream, a missed history window
// or even a single committed preview change must fail the entire check.
function monitorPreviewWrites(changes) {
  let stopping = false;
  async function poll() {
    const next = await changes.tryNext();
    assert.ok(next === null, 'Unexpected preview database change');
    assert.ok(!changes.closed, 'Preview change stream closed');
  }
  // Keep the error until the scheduled load finishes so a failed observer
  // cannot truncate the payment or ad traffic used for timing.
  const outcome = (async () => {
    while (!stopping) await poll();
    await poll(); // One full read initiated after the last preview finished.
  })().then(() => ({ ok: true }), error => ({ ok: false, error }));
  return async () => {
    stopping = true;
    const result = await outcome;
    if (!result.ok) throw result.error;
  };
}

async function workload(db, rate, count, mixed = false, continuous = false, verifyNoWrites = null) {
  const metrics = () => db.admin().serverStatus();
  const before = await metrics();
  const cpu = process.cpuUsage();
  let reads = 0, writes = 0, inFlight = 0, peak = 0, peakRSS = 0;
  const observer = ({ commandName }) => {
    if (['find', 'getMore'].includes(commandName)) reads++;
    if (['insert', 'delete', 'update', 'findAndModify', 'bulkWrite'].includes(commandName)) writes++;
  };
  db.client.on('commandStarted', observer);
  const timing = require('node:diagnostics_channel').channel('lekhon.adPreview.timing');
  const phases = { waitMs: [], cursorMs: [], otherMs: [] };
  const record = sample => {
    if (sample.status === 'ok') for (const key of Object.keys(phases)) phases[key].push(sample[key]);
  };
  timing.subscribe(record);
  const latency = [], statuses = {}, organic = Object.freeze({ products: Object.freeze([]) });
  const start = performance.now();
  async function request(i) {
    const scheduled = start + i * 1000 / rate;
    await wait(Math.max(0, scheduled - performance.now()));
    peak = Math.max(peak, ++inFlight);
    const query = mixed ? ['mug', 'item-', 'Kitchen', 'Mug 2'][i % 4] : 'mug';
    const result = await preview(db, { placement: 'search', query, slots: 3 }, organic);
    inFlight--;
    latency[i] = Math.round(performance.now() - scheduled);
    peakRSS = Math.max(peakRSS, process.memoryUsage.rss());
    statuses[result.status] = (statuses[result.status] || 0) + 1;
    assert.equal(result.organic, organic);
    assert.equal(result.billingEnabled, false);
    if (result.status === 'ok') {
      const expected = query === 'Mug 2' ? ['offer-2', 'offer-20', 'offer-200'] : ['offer-2', 'offer-1', 'offer-10'];
      assert.deepEqual(result.sponsored.map(row => row.offerId), expected);
    } else {
      assert.deepEqual(result.sponsored, []);
    }
  }
  try {
    await Promise.all(Array.from({ length: count }, (_, i) => request(i)));
  } finally {
    timing.unsubscribe(record);
    db.client.off('commandStarted', observer);
  }
  const elapsed = performance.now() - start;
  const usage = process.cpuUsage(cpu);
  const phaseP95 = Object.fromEntries(Object.entries(phases).map(([key, times]) =>
    [key, times.length ? Math.ceil(times.sort((a, b) => a - b)[Math.ceil(times.length * .95) - 1]) : null]));
  const after = await metrics();
  // Command monitoring decodes replies for the observer too. Cross-check
  // isolated server counters even when comparing the API's driver defaults.
  const delta = key => Number(after.opcounters[key]) - Number(before.opcounters[key]);
  const serverWrites = delta('insert') + delta('update') + delta('delete');
  const serverReads = delta('query') + delta('getmore');
  const monitored = db.client.options.monitorCommands;
  const windows = [];
  for (let i = 0; i < count; i += rate * 30) {
    const values = latency.slice(i, i + rate * 30).sort((a, b) => a - b);
    windows.push(values[Math.ceil(values.length * .95) - 1]);
  }
  if (continuous) console.log(JSON.stringify({ adsP95By30s: windows }));
  latency.sort((a, b) => a - b);
  const p95 = latency[Math.ceil(0.95 * count) - 1];
  const examined = m => m.metrics.queryExecutor.scannedObjects;
  const shared = !monitored && verifyNoWrites !== null;
  console.log(JSON.stringify({ rate, count, mixed, monitored, statuses, p95, phaseP95,
    p99: latency[Math.ceil(.99 * count) - 1], max: latency.at(-1), peak,
    reads: monitored ? reads : shared ? undefined : serverReads,
    writes: monitored ? writes : shared ? undefined : serverWrites, serverWrites,
    nodeCpuPct: Math.round((usage.user + usage.system) / elapsed / 10),
    rssMiB: Math.ceil(peakRSS / 1048576), dbOutMB: (after.network.bytesOut - before.network.bytesOut) / 1e6,
    examined: examined(after) - examined(before), connections: after.connections.current }));
  assert.equal(writes, 0);
  // Integrated profiles share mongod with the payment writer. They check
  // ad writes via client monitoring or a database-scoped change stream.
  if (!monitored && !shared) assert.equal(serverWrites, 0);
  if (shared) {
    await verifyNoWrites();
    console.log('PASS no preview database changes during integrated traffic');
  }
  assert.ok(serverReads > 0);
  return statuses.ok === count && p95 < 300 && windows.every(value => value < 300);
}

async function load(db) {
  const tail = Array.from({ length: 998 }, (_, i) => fixture(i + 3));
  await seed(db, tail);
  const campaigns = db.collection('adPreviewCampaigns');
  const blocked = tail.slice(0, 47).map(r => r.adPreviewCampaigns._id);
  const applications = tail.slice(0, 47).map(r => r.sellerapplications._id);
  await campaigns.updateMany({ _id: { $in: blocked } }, { $set: { defaultBidPaise: 1500 } });
  await db.collection('sellerapplications').updateMany({ _id: { $in: applications } }, { $set: { status: 'withdrawn' } });
  const expanded = await quotePreview(db, { placement: 'search', query: 'mug', slots: 1 });
  assert.equal(expanded.status, 'ok');
  assert.equal(expanded.quotes[0].offerId, 'offer-2');
  assert.equal(expanded.quotes[0].estimatedCpcPaise, 324);
  // After the first page fails, a qualified competitor from the next page
  // must still set the price. Restoring the bidder must affect the next read.
  await db.collection('sellerapplications').updateOne({ _id: applications[0] }, { $set: { status: 'approved' } });
  const restored = await quotePreview(db, { placement: 'search', query: 'mug', slots: 1 });
  assert.equal(restored.status, 'ok');
  assert.equal(restored.quotes[0].offerId, 'offer-3');
  assert.equal(restored.quotes[0].estimatedCpcPaise, 601);
  await campaigns.updateMany({ _id: { $in: blocked } }, { $set: { defaultBidPaise: 300 } });
  await db.collection('sellerapplications').updateMany({ _id: { $in: applications } }, { $set: { status: 'approved' } });
  console.log('PASS first 47 disqualified, winner on row 48 and price setter on the next page');
  const plan = await campaigns.find({ placement: 'search', status: 'active',
    startsAt: { $lte: new Date() }, endsAt: { $gt: new Date() } }).explain('executionStats');
  const { nReturned, totalKeysExamined, totalDocsExamined } = plan.executionStats;
  console.log({ nReturned, totalKeysExamined, totalDocsExamined });
  assert.equal(nReturned, 1000);
  assert.ok(totalKeysExamined > 0);
  const baseline = await workload(db, 1, 5);
  const burst = await workload(db, 4, 24);
  const stress = await workload(db, 34, 170);
  const sustained = process.argv.includes('--sustained') ? await workload(db, 34, 1020) : 'skipped';
  const mixed = process.argv.includes('--mixed') ? await workload(db, 34, 340, true) : 'skipped';
  const endurance = process.argv.includes('--endurance') ? await workload(db, 34, 4080, true, true) : 'skipped';
  const recovery = await workload(db, 4, 12);
  console.log({ baseline, burst, stress, sustained, mixed, endurance, recovery });
  await seed(db, [fixture(1001)]);
  const overflow = await preview(db, { placement: 'search', query: 'mug', slots: 3 }, {});
  assert.equal(overflow.status, 'capacity');
  assert.deepEqual(overflow.sponsored, []);
  console.log('PASS capacity guard, no partial ranking');
  assert.ok(baseline && burst && stress && sustained && mixed && endurance && recovery, 'Local target missed');
}

async function main() {
  assert.equal(process.env.NODE_ENV, 'test');
  await withReplica(async uri => {
    await mongoose.connect(uri, { dbName: 'ad_preview_test', autoIndex: false, autoCreate: false,
      maxPoolSize: 10, serverSelectionTimeoutMS: 2000, monitorCommands: !process.argv.includes('--runtime-driver') });
    try {
      const db = mongoose.connection.db;
      await db.collection('adPreviewCampaigns').createIndex({ placement: 1, status: 1, endsAt: 1 });
      await verify(db);
      if (process.argv.includes('--load')) await load(db);
    } finally {
      await mongoose.disconnect();
    }
  });
}

module.exports = { fixture, seed, workload, monitorPreviewWrites };
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
