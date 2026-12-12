const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const { join } = require('node:path');
const { test } = require('node:test');
const { randomBytes, randomUUID } = require('node:crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const models = require('../models/catalogFoundation');
const User = require('../models/User');
const { isCatalogRehearsalUri } = require('../utils/catalogStorage');
const { seedApprovedProduct, address } = require('./apiePhase5CommerceFixture');

const uri = process.env.CATALOG_APIE_TEST_URI;
const peerSource = `
  const mongoose = require('mongoose');
  const express = require('express');
  mongoose.connect(process.env.APIE_PEER_MONGODB_URI, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 })
    .then(() => {
      const app = express().use(express.json()).use('/apie', require('./routes/catalogListingRoutes'));
      const peer = app.listen(0, '127.0.0.1', () => process.send(peer.address().port));
    }).catch(error => { console.error(error.name); process.exitCode = 1; });
`;
test('Phase 5 Offer commerce with scoped runtime and offline providers', { timeout: 90000,
  skip: !uri && process.env.CATALOG_APIE_REQUIRE_INTEGRATION !== 'true' && 'requires a fresh loopback replica set',
}, async t => {
  const settings = ['SETUP', 'GOVERNANCE', 'SKU', 'RUNTIME'];
  const [setup, governance, sku, runtime] = settings.map(name => process.env['CATALOG_APIE_TEST_' + name + '_URI']);
  assert.ok([uri, setup, governance, sku, runtime].every(value =>
    isCatalogRehearsalUri(value) && new URL(value).host === new URL(uri).host));
  assert.equal(new Set([uri, setup, governance, sku, runtime].map(value => new URL(value).username)).size, 5);
  const root = await new mongoose.mongo.MongoClient(uri).connect();
  t.after(() => root.close());
  const db = root.db();
  assert.equal((await db.listCollections().toArray()).length, 0);

  const cli = (name, env, ...args) => execFileSync(process.execPath, [join(__dirname, name), ...args],
    { env: { ...process.env, ...env, NODE_ENV: 'test', CATALOG_APIE_ENABLED: 'false', CATALOG_PHYSICAL_PILOT_ENABLED: 'false' }, timeout: 15000 });
  cli('provisionCatalogStorage.js', { CATALOG_PILOT_SETUP_MONGODB_URI: setup }, '--apie');
  cli('seedApieBookmarkSchema.js', { CATALOG_APIE_GOVERNANCE_MONGODB_URI: governance }, '--register');
  cli('seedApieBookmarkSchema.js', { CATALOG_APIE_GOVERNANCE_MONGODB_URI: governance }, '--activate', 'commerce-fixture');
  const govern = (...args) => JSON.parse(cli('apieGovernance.js', { CATALOG_APIE_GOVERNANCE_MONGODB_URI: governance }, ...args));
  govern('--register', 'notebook', '1');
  const impact = govern('--preview', 'notebook', '1');
  govern('--activate', 'notebook', '1', String(impact.currentVersion), impact.impactHash, 'commerce-fixture');
  cli('reconcileApieSellerSkus.js', { CATALOG_APIE_SKU_MONGODB_URI: sku }, '--certify', 'commerce-fixture');

  const names = ['seller', 'reviewer', 'buyer', 'other'];
  const accounts = Object.fromEntries(names.map(name => [name, {
    _id: new mongoose.Types.ObjectId(), username: 'apie-fixture-' + name, name: 'Test ' + name,
    role: name === 'reviewer' ? 'admin' : 'user', isSeller: name === 'seller', isActive: true,
    isVerified: true, isGuest: false, authVersion: 0,
  }]));
  await db.collection(User.collection.name).insertMany(Object.values(accounts));
  const secret = randomBytes(32).toString('hex');
  const flags = { NODE_ENV: 'test', JWT_SECRET: secret, CATALOG_APIE_ENABLED: 'true',
    CATALOG_APIE_COMMERCE_ENABLED: 'true', CATALOG_PILOT_SELLER_SKU_ENFORCED: 'true', CATALOG_PHYSICAL_PILOT_ENABLED: 'true' };
  Object.assign(process.env, flags);
  await mongoose.connect(runtime, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 });
  t.after(() => mongoose.disconnect());
  const app = express().use(express.json()).use('/apie', require('../routes/catalogListingRoutes'))
    .use('/legacy', require('../routes/catalogPilotRoutes'));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const localOrigins = new Set([base]);
  const originalFetch = global.fetch;
  // Any accidental provider call in this process fails the test before network access.
  global.fetch = (url, options) => {
    assert.ok(localOrigins.has(new URL(url).origin), 'Unexpected provider request');
    return originalFetch(url, options);
  };
  t.after(() => { global.fetch = originalFetch; });
  const call = async (method, path, body, actor = 'buyer', origin = base) => {
    const token = actor && jwt.sign({ id: String(accounts[actor]._id), tokenType: 'access', authVersion: 0 }, secret);
    const response = await fetch(origin + path, { method, signal: AbortSignal.timeout(15000),
      headers: { Connection: 'close', ...(token && { Authorization: 'Bearer ' + token }), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const contentType = response.headers.get('content-type');
    return { status: response.status, data: contentType?.startsWith('application/json') ? await response.json() : await response.arrayBuffer() };
  };
  const fixture = { db, uri, seller: accounts.seller._id, reviewer: accounts.reviewer._id };
  const approved = await seedApprovedProduct(fixture);
  const unaffected = await seedApprovedProduct({ ...fixture, title: 'Fern study notebook', categoryKey: 'notebook', variants: false });
  const [single, pack] = approved.preview.offers;
  const otherListing = unaffected.preview.offers[0].listingId;
  const buyer = '/apie/buyer';
  const details = listing => buyer + '/products/' + listing;
  const orders = db.collection(models.CatalogCheckout.collection.name);
  const offers = db.collection(models.CatalogOffer.collection.name);
  const listings = db.collection(models.CatalogListing.collection.name);
  const cart = db.collection(models.CatalogCartSelection.collection.name);
  const internalOffer = (await listings.findOne({ publicId: single.listingId })).offerId;
  const begin = (terms, input, actor, origin) => call('POST', buyer + '/' + terms.listingId + '/checkout', input, actor, origin);
  const body = (terms = single, overrides = {}) => ({
    requestId: randomUUID(), offerId: terms.offerId, unitPricePaise: terms.sellingPricePaise, quantity: 1,
    deliveryAddress: address, ...overrides,
  });
  const finish = (requestId, action, actor, origin) => call('POST', buyer + '/checkouts/' + requestId + '/finish', { action }, actor, origin);
  const stock = async () => (await offers.findOne({ _id: internalOffer })).stock;

  const product = await call('GET', details(single.listingId));
  assert.equal(product.status, 200, JSON.stringify(product));
  const [one, five] = product.data.preview.offers;
  assert.deepEqual([one.availableQuantity, five.availableQuantity], [1, 2]);
  assert.equal(one.listingId, single.listingId);
  assert.equal(five.listingId, pack.listingId);
  assert.deepEqual(product.data.preview.offers.map(offer => offer.checkoutAvailable), [true, true]);
  assert.equal((await call('GET', details(one.listingId) + '/photos/' + one.photos[0].id)).status, 200);
  assert.equal((await call('GET', details(one.listingId) + '/photos/' + five.photos[0].id)).status, 404);

  await t.test('discovery and cart are scoped to eligible approvals and buyer ownership', async () => {
    assert.equal((await call('GET', buyer + '/products', undefined, null)).status, 401);
    assert.equal((await call('GET', buyer + '/products?cursor=bad')).status, 400);
    const result = await call('GET', buyer + '/products');
    assert.equal(result.status, 200, JSON.stringify(result));
    assert.deepEqual(new Set(result.data.page.items.map(item => item.title)), new Set([approved.title, unaffected.title]));
    const hidden = await require('../services/catalogApieDraftService').create(accounts.seller._id,
      { categoryKey: 'handmade-bookmark', clientRequestId: randomUUID() });
    assert.equal((await call('GET', details(hidden.id))).status, 404);
    assert.equal((await call('GET', '/legacy/buyer-preview/' + one.listingId)).status, 404);
    await cart.insertOne({ _id: accounts.buyer._id, selectionId: randomUUID(), listingId: 'legacy-test',
      offerId: 'legacy-test', title: 'Legacy cart line', quantity: 1, unitPricePaise: 99 });
    const selected = await call('PUT', buyer + '/cart', { listingId: five.listingId, offerId: five.offerId, quantity: 2 });
    assert.equal(selected.status, 200, JSON.stringify(selected));
    assert.equal((await call('GET', buyer + '/cart')).data.cart.offerId, five.offerId);
    assert.equal((await call('GET', buyer + '/cart', undefined, 'other')).data.cart, null);
    assert.equal((await cart.findOne({ _id: accounts.buyer._id })).title, 'Legacy cart line');
    assert.equal((await call('GET', buyer + '/cart/checkout')).data.state, 'current');
    assert.equal((await call('DELETE', buyer + '/cart/' + selected.data.cart.selectionId)).data.cart, null);
  });

  await t.test('validates server price, exact Offer, delivery, account and stock before reserving', async () => {
    for (const invalid of [
      body(one, { unitPricePaise: one.sellingPricePaise - 100 }),
      body(one, { quantity: 2 }),
      body(one, { offerId: five.offerId }),
      body(one, { deliveryAddress: { ...address, pincode: '700002' } }),
    ]) assert.equal((await begin(one, invalid)).status, 409);
    assert.equal((await begin(one, body(one), 'seller')).status, 403);
    await offers.updateOne({ _id: internalOffer }, { $inc: { sellingPricePaise: 100 } });
    assert.equal((await begin(one, body(one))).status, 409);
    await offers.updateOne({ _id: internalOffer }, { $inc: { sellingPricePaise: -100 } });
    assert.equal(await stock(), 1);
    assert.equal(await orders.countDocuments(), 0);
  });

  await t.test('two runtime processes preserve checkout idempotency and draft revision checks', async subtest => {
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(path|node_path|systemroot|comspec|temp|tmp|userprofile|windir|localappdata|appdata|pathext|home)$/i.test(key)));
    const peer = spawn(process.execPath, ['-e', peerSource], { cwd: join(__dirname, '..'), windowsHide: true,
      env: { ...inherited, ...flags, APIE_PEER_MONGODB_URI: runtime }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    const stopped = new Promise(resolve => { peer.once('exit', resolve); peer.once('error', resolve); });
    subtest.after(async () => { if (peer.pid && peer.exitCode === null && peer.signalCode === null) peer.kill(); await stopped; });
    const [port] = await once(peer, 'message', { signal: AbortSignal.timeout(10000) });
    assert.ok(Number.isInteger(port) && port > 0);
    const secondOrigin = 'http://127.0.0.1:' + port;
    localOrigins.add(secondOrigin);
    const first = body(one);
    const second = body(one);
    const competing = begin(one, second, 'other', secondOrigin);
    const responses = await Promise.all([begin(one, first), begin(one, first, 'buyer', secondOrigin), competing]);
    assert.ok(responses.every(({ status }) => [200, 409].includes(status)), JSON.stringify(responses));
    const winner = responses.find(({ status }) => status === 200).data.checkout;
    const actor = winner.requestId === first.requestId ? 'buyer' : 'other';
    const winningInput = actor === 'buyer' ? first : second;
    assert.deepEqual(responses.map(row => row.status), actor === 'buyer' ? [200, 200, 409] : [409, 409, 200]);
    assert.equal(await stock(), 0);
    assert.equal(await orders.countDocuments(), 1);
    assert.equal((await begin(one, { ...winningInput, quantity: 2 }, actor)).status, 409);
    assert.equal((await finish(winner.requestId, 'completed', actor === 'buyer' ? 'other' : 'buyer')).status, 404);
    assert.equal((await call('GET', '/legacy/buyer-preview/checkouts/' + winner.requestId, undefined, actor)).status, 404);
    const receipts = await Promise.all([finish(winner.requestId, 'completed', actor), finish(winner.requestId, 'completed', actor, secondOrigin)]);
    assert.ok(receipts.every(({ status, data }) => status === 200 && data.checkout.status === 'completed'), JSON.stringify(receipts));
    assert.deepEqual(receipts[0].data.checkout, receipts[1].data.checkout);
    assert.equal((await finish(winner.requestId, 'cancelled', actor)).data.checkout.status, 'completed');
    assert.equal(await stock(), 0);
    const saved = await orders.findOne({ requestId: winner.requestId });
    assert.equal(saved.orderLine.approvalHash, approved.preview.snapshotHash);
    assert.equal(saved.orderLine.title, approved.title);
    assert.equal(saved.orderLine.totalPaise, one.sellingPricePaise);
    assert.equal(saved.publicOfferId, one.offerId);
    assert.equal(saved.sandboxPayment, undefined);
    await offers.updateOne({ _id: internalOffer }, { $inc: { sellingPricePaise: 100 } });
    assert.deepEqual((await begin(one, winningInput, actor)).data.checkout, receipts[0].data.checkout);
    await offers.updateOne({ _id: internalOffer }, { $inc: { sellingPricePaise: -100 } });

    const created = await call('POST', '/apie/seller/drafts', { categoryKey: 'handmade-bookmark', clientRequestId: randomUUID() }, 'seller');
    assert.equal(created.status, 200);
    const draftPath = '/apie/seller/drafts/' + created.data.draft.id;
    const edits = ['botanical', 'ribbon'].map(value => ({ expectedRevision: 0, clientRequestId: randomUUID(), searchKeywords: [value] }));
    const patchResults = await Promise.all([call('PATCH', draftPath, edits[0], 'seller'), call('PATCH', draftPath, edits[1], 'seller', secondOrigin)]);
    assert.deepEqual(patchResults.map(result => result.status).sort(), [200, 409]);
    const savedIndex = patchResults.findIndex(result => result.status === 200);
    const replay = await call('PATCH', draftPath, edits[savedIndex], 'seller', savedIndex === 0 ? secondOrigin : base);
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.data.draft, patchResults[savedIndex].data.draft);
    const draft = (await call('GET', draftPath, undefined, 'seller')).data.draft;
    assert.equal(draft.revision, 1);
    assert.deepEqual(draft.listing.searchKeywords, edits[savedIndex].searchKeywords);
  });

  await t.test('failed, cancelled and expired reservations release exactly once', async () => {
    const other = (await call('GET', details(otherListing))).data.preview.offers[0];
    const otherOfferId = (await listings.findOne({ publicId: otherListing })).offerId;
    for (const action of ['failed', 'cancelled', 'expired']) {
      const input = body(other);
      const created = await begin(other, input);
      assert.equal(created.status, 200, JSON.stringify(created));
      if (action === 'expired') {
        await orders.updateOne({ requestId: input.requestId }, { $set: { expiresAt: new Date(0) } });
        await require('../services/catalogCheckoutService').sweepExpiredCheckouts('apie');
      }
      const results = await Promise.all([finish(input.requestId, 'failed' === action ? 'failed' : 'cancelled'),
        finish(input.requestId, 'failed' === action ? 'failed' : 'cancelled')]);
      assert.ok(results.every(({ data }) => data.checkout.status === action), JSON.stringify(results));
      assert.equal((await offers.findOne({ _id: otherOfferId })).stock, 2);
    }
  });

  await t.test('an expired hold owned by the buyer can supply stock for a new reservation', async () => {
    const initial = body(five, { quantity: 2 });
    assert.equal((await begin(five, initial)).status, 200);
    const next = body(five, { quantity: 2 });
    const blocked = await begin(five, next);
    assert.equal(blocked.status, 409);
    assert.match(blocked.data.message, /Finish or cancel/);
    await orders.updateOne({ requestId: initial.requestId }, { $set: { expiresAt: new Date(0) } });
    const held = await begin(five, next);
    assert.equal(held.status, 200, JSON.stringify(held));
    assert.equal(held.data.checkout.status, 'reserved');
    assert.equal((await orders.findOne({ requestId: initial.requestId })).status, 'expired');
    assert.equal((await offers.findOne({ publicId: five.offerId })).stock, 0);
    assert.equal((await finish(next.requestId, 'cancelled')).data.checkout.status, 'cancelled');
    assert.equal((await offers.findOne({ publicId: five.offerId })).stock, 2);
  });

  await t.test('revocation and expiry block new purchases and invalidate reserved payments', async () => {
    const input = body(five);
    assert.equal((await begin(five, input)).status, 200);
    govern('--revoke', Object.values(approved.evidence)[0], 'commerce-fixture', 'Revoked in test');
    assert.equal((await begin(five, body(five))).status, 409);
    const invalidated = await finish(input.requestId, 'completed');
    assert.equal(invalidated.data.checkout.status, 'failed', JSON.stringify(invalidated));
    assert.equal((await offers.findOne({ publicId: five.offerId })).stock, 2);
    const unaffectedProduct = await call('GET', details(otherListing));
    assert.equal(unaffectedProduct.status, 200);
    assert.equal(unaffectedProduct.data.preview.categoryKey, 'notebook');
    const current = await call('GET', buyer + '/products');
    assert.deepEqual(current.data.page.items.map(item => item.title), [unaffected.title]);
    const evidence = db.collection(models.CatalogEvidenceReference.collection.name);
    await evidence.updateOne({ _id: new mongoose.Types.ObjectId(Object.values(unaffected.evidence)[0]) },
      { $set: { apieExpiresAt: new Date(0) } });
    const expiredOffer = unaffectedProduct.data.preview.offers[0];
    assert.equal((await begin(expiredOffer, body(expiredOffer))).status, 409);
    assert.equal((await call('GET', buyer + '/products')).data.page.items.length, 0);
    const untouched = await listings.findOne({ publicId: five.listingId });
    assert.equal(untouched.approval.fingerprint, approved.preview.snapshotHash);
  });

  await t.test('a new discovery request sees category activation after a page shared an active schema', async () => {
    const reviewed = await seedApprovedProduct({ ...fixture, title: 'Blue ribbon bookmark', variants: false });
    const second = await seedApprovedProduct({ ...fixture, title: 'Pressed fern bookmark', variants: false });
    const notebook = await seedApprovedProduct({ ...fixture, title: 'Cloth bound notebook', categoryKey: 'notebook', variants: false });
    const before = await call('GET', buyer + '/products');
    assert.equal(before.status, 200);
    assert.deepEqual(new Set(before.data.page.items.map(row => row.title)), new Set([reviewed.title, second.title, notebook.title]));
    govern('--register', 'handmade-bookmark', '2');
    const change = govern('--preview', 'handmade-bookmark', '2');
    govern('--activate', 'handmade-bookmark', '2', String(change.currentVersion), change.impactHash, 'commerce-fixture');
    const after = await call('GET', buyer + '/products');
    assert.equal(after.status, 200);
    assert.deepEqual(after.data.page.items.map(row => row.title), [notebook.title]);
  });

  await t.test('production and feature-off guards remain closed', async () => {
    process.env.CATALOG_APIE_COMMERCE_ENABLED = 'false';
    assert.equal((await call('GET', buyer + '/availability')).status, 404);
    process.env.CATALOG_APIE_COMMERCE_ENABLED = 'true';
    process.env.NODE_ENV = 'production';
    assert.equal((await call('GET', buyer + '/availability')).status, 404);
    process.env.NODE_ENV = 'test';
  });
});
