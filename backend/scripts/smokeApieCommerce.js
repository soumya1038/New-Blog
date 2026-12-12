const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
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
  Object.assign(process.env, { NODE_ENV: 'test', JWT_SECRET: secret, CATALOG_APIE_ENABLED: 'true',
    CATALOG_APIE_COMMERCE_ENABLED: 'true', CATALOG_PILOT_SELLER_SKU_ENFORCED: 'true', CATALOG_PHYSICAL_PILOT_ENABLED: 'true' });
  await mongoose.connect(runtime, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 });
  t.after(() => mongoose.disconnect());
  const app = express().use(express.json()).use('/apie', require('../routes/catalogListingRoutes'))
    .use('/legacy', require('../routes/catalogPilotRoutes'));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const originalFetch = global.fetch;
  // Any accidental provider call in this process fails the test before network access.
  global.fetch = (url, options) => {
    assert.equal(new URL(url).origin, base, 'Unexpected provider request');
    return originalFetch(url, options);
  };
  t.after(() => { global.fetch = originalFetch; });
  const call = async (method, path, body, actor = 'buyer') => {
    const token = actor && jwt.sign({ id: String(accounts[actor]._id), tokenType: 'access', authVersion: 0 }, secret);
    const response = await fetch(base + path, { method, signal: AbortSignal.timeout(15000),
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
  const begin = (terms, input, actor) => call('POST', buyer + '/' + terms.listingId + '/checkout', input, actor);
  const body = (terms = single, overrides = {}) => ({
    requestId: randomUUID(), offerId: terms.offerId, unitPricePaise: terms.sellingPricePaise, quantity: 1,
    deliveryAddress: address, ...overrides,
  });
  const finish = (requestId, action, actor) => call('POST', buyer + '/checkouts/' + requestId + '/finish', { action }, actor);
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

  await t.test('concurrent buyers and repeated requests reserve and complete at most once', async () => {
    const first = body(one);
    const second = body(one);
    const responses = await Promise.all([begin(one, first), begin(one, first), begin(one, second, 'other')]);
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
    const receipts = await Promise.all([finish(winner.requestId, 'completed', actor), finish(winner.requestId, 'completed', actor)]);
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

  await t.test('production and feature-off guards remain closed', async () => {
    process.env.CATALOG_APIE_COMMERCE_ENABLED = 'false';
    assert.equal((await call('GET', buyer + '/availability')).status, 404);
    process.env.CATALOG_APIE_COMMERCE_ENABLED = 'true';
    process.env.NODE_ENV = 'production';
    assert.equal((await call('GET', buyer + '/availability')).status, 404);
    process.env.NODE_ENV = 'test';
  });
});
