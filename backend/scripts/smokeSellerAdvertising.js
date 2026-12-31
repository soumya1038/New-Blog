// Seller HTTP contract. Only use generated identities on a disposable replica.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const express = require('express');
const { withReplica } = require('./runRazorpayTestReplica');
const { fixture, seed } = require('./smokeAdPreview');
const { setup, transaction } = require('../services/adCampaignSimulation');

async function exercise(db, base) {
  const a = fixture(1), b = fixture(2);
  for (const row of [a, b]) delete row.adPreviewCampaigns;
  await seed(db, [a, b]);
  const owner = a.users._id, other = b.users._id;
  const buyer = new mongoose.mongo.ObjectId();
  await db.collection('users').insertOne({ _id: buyer, isActive: true });
  const auth = id => jwt.sign({ id: String(id), authVersion: 0, tokenType: 'access' },
    process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '5m' });
  const call = async (id, path, body, expected = 200, method = body ? 'POST' : 'GET') => {
    const response = await fetch(base + path, { method, signal: AbortSignal.timeout(10000),
      headers: { 'content-type': 'application/json', ...(id && { authorization: 'Bearer ' + auth(id) }) },
      body: body && JSON.stringify(body) });
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.ok([expected].flat().includes(response.status), path + ' status ' + response.status);
    if (response.status !== 200) { await response.text(); return response.status; }
    const data = await response.json();
    assert.equal(data.billingEnabled, false);
    assert.equal(data.servingEnabled, false);
    assert.equal(data.simulation, true);
    return data.result;
  };
  const account = () => call(owner, '/account');
  const priorHost = process.env.RENDER_EXTERNAL_HOSTNAME;
  try {
    process.env.RENDER_EXTERNAL_HOSTNAME = 'other.onrender.com';
    await call(owner, '/account', null, 404);
    process.env.RENDER_EXTERNAL_HOSTNAME = 'blog-backend-06c5.onrender.com';
    const fromSite = origin => fetch(base + '/account', { headers: { origin, authorization: 'Bearer ' + auth(owner) } });
    assert.equal((await fromSite('https://other.netlify.app')).status, 404);
    assert.equal((await fromSite('https://lekhon-development.netlify.app')).status, 200);
  } finally {
    if (priorHost === undefined) delete process.env.RENDER_EXTERNAL_HOSTNAME;
    else process.env.RENDER_EXTERNAL_HOSTNAME = priorHost;
  }
  await call(null, '/account', null, 401);
  await call(buyer, '/account', null, 403);
  for (const path of ['/clicks', '/impressions', '/fund', '/verify']) await call(owner, path, {}, 404);
  const info = await account();
  assert.ok(info.checks.eligible);
  assert.equal(info.checks.reason, null);
  assert.ok(!/applicationId|attemptNumber|trustScore|sellerId|email|referenceId/.test(JSON.stringify(info)));
  const targets = await call(owner, '/offers');
  assert.equal(targets.items.length, 1);
  const [first, second, pastEnd, invalid] = await Promise.all([
    call(owner, '/offers'), call(other, '/offers'),
    call(owner, '/offers?after=ffffffffffffffffffffffff'),
    call(owner, '/offers?after=bad', null, 400),
  ]);
  assert.deepEqual(first, targets);
  assert.deepEqual(second.items.map(o => o.productId), [String(b.products._id)]);
  assert.deepEqual(pastEnd.items, []);
  assert.equal(invalid, 400);
  const { productId, offerId, listingId } = targets.items[0];
  assert.equal(productId, String(a.products._id));
  const terms = { name: 'Kitchen launch', scope: [{ productId, offerId, listingId }],
    placement: 'search', campaignType: 'manual', dailyBudgetPaise: 5000, pacing: 'even',
    keywords: [{ term: 'Mug', bidPaise: 125 }], startsAt: new Date(Date.now() - 5000).toISOString(),
    endsAt: new Date(Date.now() + 3600000).toISOString() };
  const create = { requestId: 'launch', terms };
  const post = (changes, status) => call(owner, '/campaigns', { ...create, terms: { ...terms, ...changes } }, status);
  const sellers = db.collection('adPreviewSellers');
  const applications = db.collection('sellerapplications');
  const inventory = async () => (await require('../services/sellerSettings').inventory(owner)).items[0];
  assert.equal((await inventory()).approvedOffers, 1);
  for (const [name, patch] of [
    ['cataloglistings', { 'verifiedDelivery.destinationPincodes': [] }],
    ['catalogoffers', { floorPricePaise: 9100 }],
    ['products', { 'physical.minimumOrderQuantity': 2 }],
    ['moderationflags', { 'snapshot.identities.variants.1': a.moderationflags.snapshot.identities.variants[0] }],
  ]) {
    const query = { _id: a[name]._id };
    await db.collection(name).updateOne(query, { $set: patch });
    assert.equal((await inventory()).approvedOffers, 0);
    assert.deepEqual((await call(owner, '/offers')).items, []);
    await post({}, 403);
    await db.collection(name).replaceOne(query, a[name]);
  }
  await sellers.deleteOne({ _id: owner });
  assert.equal((await inventory()).approvedOffers, 1);
  const pending = await account();
  assert.equal(pending.checks.application, true);
  assert.equal(pending.checks.reason, 'advertising_review_required');
  assert.equal(pending.checks.eligible, false);
  assert.equal(pending.availablePaise, null);
  assert.deepEqual((await call(owner, '/offers')).items, []);
  await post({}, 403);
  const review = { _id: new mongoose.mongo.ObjectId(), userId: owner, reviewerId: other,
    applicationId: a.sellerapplications._id, attemptNumber: 1, confirmed: true, action: 'advertising_approved',
    snapshot: { kyc: true, gst: true, trust: true, validUntil: new Date(Date.now() + 3600000) } };
  await applications.updateOne({ userId: owner }, { $set: { advertisingReviewId: review._id } });
  assert.equal((await account()).checks.eligible, false);
  const events = db.collection('sellerapplicationreviewevents');
  await events.insertOne(review);
  assert.equal((await account()).availablePaise, 0);
  assert.deepEqual((await call(owner, '/offers')).items, targets.items);
  await sellers.insertOne(a.adPreviewSellers);
  const revoked = { ...review, _id: new mongoose.mongo.ObjectId(), action: 'advertising_revoked' };
  await events.insertOne(revoked);
  await applications.updateOne({ userId: owner }, { $set: { advertisingReviewId: revoked._id } });
  assert.equal((await account()).checks.reason, 'clearance_revoked');
  assert.deepEqual((await call(owner, '/offers')).items, []);
  await post({}, 403);
  await applications.updateOne({ userId: owner }, { $unset: { advertisingReviewId: '' } });
  await applications.updateOne({ userId: owner }, { $unset: { attemptNumber: '' } });
  await sellers.updateOne({ _id: owner }, { $unset: { attemptNumber: '' } });
  const legacy = await account();
  assert.equal(legacy.checks.application, true);
  assert.equal(legacy.checks.reason, 'approval_unlinked');
  assert.equal(legacy.checks.eligible, false);
  assert.equal(legacy.availablePaise, null);
  assert.deepEqual((await call(owner, '/offers')).items, []);
  await post({}, 403);
  await applications.replaceOne({ userId: owner }, a.sellerapplications);
  await sellers.replaceOne({ _id: owner }, a.adPreviewSellers);
  for (const [patch, reason] of [[{ attemptNumber: 2 }, 'approval_changed'],
    [{ validUntil: new Date(0) }, 'clearance_expired'], [{ paused: true }, 'clearance_paused'],
    [{ kycVerified: false }, 'kyc_required'], [{ gstVerified: 'true' }, 'gst_required'],
    [{ trustScore: 0 }, 'trust_required']]) {
    await sellers.updateOne({ _id: owner }, { $set: patch });
    const { checks } = await account();
    assert.equal(checks.eligible, false);
    assert.equal(checks.reason, reason);
    assert.deepEqual((await call(owner, '/offers')).items, []);
    await post({}, 403);
    await sellers.replaceOne({ _id: owner }, a.adPreviewSellers);
  }
  await call(owner, '/campaigns', { ...create, sellerId: other }, 400);
  await call(owner, '/campaigns', { ...create, billingEnabled: true }, 400);
  await call(owner, '/offers?after=xyz', null, 400);
  await post({ scope: [{ productId, offerId: 'offer-2', listingId: 'listing-2' }] }, 403);
  for (const invalid of [{ dailyBudgetPaise: 101.1 }, { dailyBudgetPaise: 100 }, { placement: 'pdp_related' },
    { keywords: [...terms.keywords, { term: ' mug ', bidPaise: 100 }] }, { name: ' ' }, { spentPaise: 0 }]) {
    await post(invalid, 400);
  }
  console.log('PASS authentication, protected evidence, exact scopes, budgets and manual targeting');
  const copies = await Promise.all(Array.from({ length: 8 }, () => post({})));
  const [created] = copies;
  assert.equal(created.lowestBidPaise, 125);
  assert.ok(copies.every(row => row.id === created.id && row.phase === 'paused'));
  const path = '/campaigns/' + created.id;
  assert.equal((await call(other, '/campaigns')).items.length, 0);
  await call(other, path + '/analytics', null, 404);
  const edit = (data, status, actor = owner) => call(actor, path, data, status, 'PUT');
  const activate = { revision: 1, status: 'active' };
  await edit(activate, 404, other);
  await db.collection('products').updateOne({ _id: a.products._id }, { $set: { qcBlocked: true } });
  await edit(activate, 403);
  await db.collection('products').updateOne({ _id: a.products._id }, { $set: { qcBlocked: false } });
  const race = await Promise.all(Array.from({ length: 8 }, () => edit(activate, [200, 409])));
  assert.equal(race.filter(r => r.phase === 'active').length, 1);
  assert.equal(race.filter(r => r === 409).length, 7);
  const automatic = { ...terms, keywords: undefined, defaultBidPaise: 250, campaignType: 'automatic',
    placement: 'category_browse', dailyBudgetPaise: 1500 };
  const changed = await edit({ revision: 2, status: 'active', terms: automatic });
  assert.equal(changed.lowestBidPaise, 250);
  assert.equal(changed.remainingPaise, 1500);
  assert.equal(changed.keywords, undefined);
  assert.equal(changed.revision, 3);
  assert.equal(await db.collection('adSimHistory').countDocuments(), 3);
  assert.equal((await call(owner, path + '/analytics')).netSpendPaise, 0);
  await sellers.updateOne({ _id: owner }, { $set: { kycVerified: false } });
  await edit({ revision: 3, status: 'active' }, 403);
  await edit({ revision: 3, status: 'paused' });
  await edit({ revision: 4, status: 'ended' });
  await edit({ revision: 5, status: 'active' }, 409);
  await sellers.replaceOne({ _id: owner }, a.adPreviewSellers);
  console.log('PASS 8 concurrent creates, 1 of 8 edits, QC revocation, budget edit and terminal state');
  const docs = db.collection('adPreviewCampaigns');
  const row = await docs.findOne({ _id: created.id });
  await docs.insertMany(Array.from({ length: 999 }, (_, n) => ({ ...row, _id: 'stress-' + n })));
  let after, ids = new Set();
  do {
    const page = await call(owner, '/campaigns' + (after ? '?after=' + after : ''));
    assert.equal(page.items.length, 50);
    page.items.forEach(c => ids.add(c.id));
    after = page.after;
  } while (after && ids.size < 1000);
  assert.equal(after, null);
  assert.equal(ids.size, 1000);
  process.env.NODE_ENV = 'development';
  try {
    await assert.rejects(transaction(db, () => {}), /simulation_disabled/);
    await post({ name: 'Changed retry' }, 409);
    const routes = ['/account', '/campaigns', '/offers', path + '/analytics'];
    const clients = process.argv[2] === '--stress' ? [150, 200] : [1, 10, 50, 100];
    for (const concurrency of clients) {
      const start = performance.now(), cpu = process.cpuUsage(), times = [];
      const samples = routes.map(() => []);
      await Promise.all(Array.from({ length: concurrency }, async () => {
        for (const [i, route] of routes.entries()) {
          const t = performance.now();
          await call(owner, route);
          times.push(performance.now() - t);
          samples[i].push(times.at(-1));
        }
      }));
      times.sort((a, b) => a - b);
      const used = process.cpuUsage(cpu);
      const stats = await db.admin().serverStatus();
      console.log(JSON.stringify({ concurrency, requests: times.length, elapsedMs: Math.ceil(performance.now() - start),
        routeP95Ms: Object.fromEntries(samples.map((values, i) => [routes[i].split('/').at(-1),
          Math.ceil(values.sort((a, b) => a - b)[Math.ceil(.95 * values.length) - 1])])),
        p95Ms: Math.ceil(times[Math.ceil(times.length * .95) - 1]), cpuMs: Math.ceil((used.user + used.system) / 1000),
        connections: stats.connections.current, rssMiB: Math.ceil(process.memoryUsage().rss / 1048576) }));
    }
    process.env.NODE_ENV = 'production';
    await call(owner, '/account', null, 404);
  } finally { process.env.NODE_ENV = 'test'; }
  await db.collection('users').updateOne({ _id: owner }, { $inc: { authVersion: 1 } });
  await call(owner, '/account', null, 401);
  assert.equal((await sellers.findOne({ _id: owner })).availablePaise, info.availablePaise);
  for (const name of ['adSimLedger', 'adSimClicks', 'orders', 'payments', 'sellerearnings', 'payouts']) {
    assert.equal(await db.collection(name).countDocuments(), 0);
  }
  console.log('PASS pagination, revoked token, protected production boundary and zero financial writes');
}

async function main() {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === '--stress'));
  process.env.JWT_SECRET = randomBytes(48).toString('hex');
  await withReplica(async uri => {
    await mongoose.connect(uri, { dbName: 'ad_preview_test', autoIndex: false, autoCreate: false, maxPoolSize: 20 });
    let server;
    try {
      await setup(mongoose.connection.db);
      const app = express();
      app.use(express.json(), require('../routes/sellerAdvertisingRoutes'));
      server = app.listen(0, '127.0.0.1');
      await once(server, 'listening');
      await exercise(mongoose.connection.db, 'http://127.0.0.1:' + server.address().port);
    } finally {
      server?.close();
      await mongoose.disconnect();
    }
  }, { compactCache: true });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
