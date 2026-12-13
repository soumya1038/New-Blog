const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const { test } = require('node:test');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');
const { CatalogOffer, CatalogDraft } = require('../models/catalogFoundation');
const { isCatalogRehearsalUri } = require('../utils/catalogStorage');
const { requireSkuReservationConfiguration } = require('../services/catalogSkuStorage');

const uri = process.env.CATALOG_REHEARSAL_MONGODB_URI;
const dbOptions = { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 };

test('pilot SKU reservations block races and preserve disabled offers after a collision-free backfill', {
  skip: !uri && 'requires a dedicated empty loopback MongoDB replica set',
}, async (t) => {
  assert.ok(isCatalogRehearsalUri(uri));
  const setupUri = process.env.CATALOG_PILOT_SETUP_MONGODB_URI || uri;
  const runtimeUri = process.env.CATALOG_PILOT_RUNTIME_MONGODB_URI || uri;
  for (const connection of [setupUri, runtimeUri]) {
    assert.ok(isCatalogRehearsalUri(connection) && new URL(connection).host === new URL(uri).host);
  }
  const writer = await new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 5000 }).connect();
  t.after(() => writer.close());
  assert.equal((await writer.db().listCollections().toArray()).length, 0, 'use an empty fixture database');
  const run = (script, env, args = []) => spawnSync(process.execPath, [path.join(__dirname, script), ...args], {
    encoding: 'utf8', env: { ...process.env, ...env },
  });
  const setup = run('provisionCatalogStorage.js', { CATALOG_PILOT_SETUP_MONGODB_URI: setupUri });
  assert.equal(setup.status, 0, setup.stderr);
  const sellers = Array.from({ length: 2 }, () => ({
    _id: new mongoose.Types.ObjectId(), isSeller: true, isActive: true, isVerified: true, isGuest: false, role: 'user', authVersion: 0,
  }));
  await writer.db().collection(User.collection.name).insertMany(sellers);
  const offers = writer.db().collection(CatalogOffer.collection.name);
  await offers.insertMany([
    { _id: 'old-offer', publicId: 'fixture-offer-1', sellerId: sellers[0]._id, sellerSku: ' Café ', productId: 'old-product', variantId: 'old-variant' },
    { _id: 'duplicate', publicId: 'fixture-offer-2', sellerId: sellers[0]._id, sellerSku: 'CAFE\u0301', productId: 'old-product-2', variantId: 'old-variant-2' },
    { _id: 'blank', publicId: 'fixture-offer-3', sellerId: sellers[0]._id, sellerSku: '', productId: 'old-product-3', variantId: 'old-variant-3' },
  ]);
  const backfill = (execute, code) => {
    const result = run('reserveCatalogSellerSkus.js', {
      CATALOG_SKU_RESERVATION_MONGODB_URI: uri, CATALOG_PHYSICAL_PILOT_ENABLED: 'false',
    }, execute ? ['--execute'] : []);
    assert.equal(result.status, code, result.stderr);
    return JSON.parse(result.stdout);
  };
  assert.deepEqual(backfill(true, 1), { mode: 'execute', scanned: 3, invalid: 0, duplicateGroups: 1, blocked: true, pending: 2, updated: 0 });
  assert.equal(await offers.countDocuments({ sellerSkuKey: { $exists: true } }), 0);
  await offers.deleteOne({ _id: 'duplicate' });
  assert.equal(backfill(false, 0).pending, 1);

  const env = {
    CATALOG_PILOT_SELLER_SKU_ENFORCED: 'true', CATALOG_PHYSICAL_PILOT_ENABLED: 'true', NODE_ENV: 'test',
    JWT_SECRET: 'isolated-sku-reservation-fixture-signing-key',
  };
  const current = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(current)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  await mongoose.connect(runtimeUri, dbOptions);
  t.after(() => mongoose.disconnect());
  const app = express();
  app.use(express.json()).use('/catalog-pilot', require('../routes/catalogPilotRoutes'));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = async (method, route, body, seller = sellers[0]) => {
    const token = jwt.sign({ id: String(seller._id), authVersion: 0, tokenType: 'access' }, process.env.JWT_SECRET);
    const response = await fetch(`http://127.0.0.1:${server.address().port}/catalog-pilot${route}`, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    });
    return { status: response.status, ...(await response.json()) };
  };
  const listing = {
    title: 'Synthetic paper ornament', description: 'A synthetic item used only for SKU reservation integration checks.',
    category: 'Handmade and local goods', stock: 0, sellingPricePaise: 100, photoIds: [], photoDetails: [],
  };
  const create = (sellerSku, suffix, seller) => request('POST', '/drafts', { ...listing, sellerSku, clientRequestId: `sku-test-request-${suffix}` }, seller);
  assert.equal((await request('GET', '/availability')).status, 503);
  assert.equal(backfill(true, 0).updated, 1);
  assert.equal(backfill(true, 0).updated, 0);
  assert.equal((await offers.findOne({ _id: 'old-offer' })).sellerSku, ' Café ');
  assert.equal((await offers.findOne({ _id: 'old-offer' })).sellerSkuKey, 'café');
  process.env.CATALOG_PILOT_SELLER_SKU_ENFORCED = 'false';
  try {
    await assert.rejects(requireSkuReservationConfiguration(writer.db()), /Keep SKU enforcement enabled/);
  } finally { process.env.CATALOG_PILOT_SELLER_SKU_ENFORCED = 'true'; }
  assert.equal((await request('GET', '/availability')).status, 200);
  assert.equal((await create('CAFE\u0301', 'migrated')).field, 'sellerSku');

  const concurrent = await Promise.all([create(' Summer ', 'first'), create('SUMMER', 'second')]);
  assert.deepEqual(concurrent.map(row => row.status).sort(), [200, 409]);
  assert.equal(concurrent.find(row => row.status === 409).field, 'sellerSku');
  const single = concurrent.find(row => row.status === 200).draft;
  assert.equal(single.sellerSkuKey, undefined);
  assert.equal((await create('summer', 'other-seller', sellers[1])).status, 200);
  assert.equal(await CatalogDraft.countDocuments(), 2);

  const red = { ...listing, options: { color: 'Red' }, sellerSku: 'RED' };
  const blue = { ...listing, options: { color: 'Blue' }, sellerSku: 'BLUE' };
  const group = { ...listing, variantAxes: [{ key: 'color', values: ['Red', 'Blue'] }],
    variantGalleries: [], clientRequestId: 'grouped-sku-test-request' };
  const beforeGroup = await offers.countDocuments();
  const rejected = await request('POST', '/drafts', { ...group, variantOffers: [red, { ...blue, sellerSku: 'summer' }] });
  assert.equal(rejected.status, 409, JSON.stringify(rejected));
  assert.equal(rejected.field, 'sellerSku');
  assert.equal(await CatalogDraft.countDocuments(), 2);
  assert.equal(await offers.countDocuments(), beforeGroup);
  const created = await request('POST', '/drafts', { ...group, variantOffers: [red, blue] });
  assert.equal(created.status, 200, JSON.stringify(created));
  const change = (draft, rows) => request('PUT', `/drafts/${draft.id}`, { ...group, revision: draft.revision, variantOffers: rows });
  const disabled = await change(created.draft, [blue]);
  assert.equal(disabled.status, 200, JSON.stringify(disabled));
  assert.equal(disabled.draft.variantOffers.length, 1);
  assert.equal((await create('red', 'disabled-offer')).status, 409);
  const blockedEdit = await request('PUT', `/drafts/${single.id}`, { ...listing, revision: single.revision, sellerSku: 'red' });
  assert.equal(blockedEdit.status, 409);
  assert.equal((await request('GET', `/drafts/${single.id}`)).draft.revision, single.revision);
  const enabled = await change(disabled.draft, [blue, red]);
  assert.equal(enabled.status, 200, JSON.stringify(enabled));
  assert.deepEqual(enabled.draft.variantOffers.map(row => row.loid), created.draft.variantOffers.map(row => row.loid));
  const renamed = await request('PUT', `/drafts/${single.id}`, { ...listing, revision: single.revision, sellerSku: 'RAY' });
  assert.equal(renamed.status, 200, JSON.stringify(renamed));
  assert.equal(renamed.draft.loid, single.loid);
  assert.equal((await create('summer', 'released-after-rename')).status, 200);
  t.diagnostic('Verified a blocked collision backfill, an idempotent retry, one concurrent SKU owner, and a reservation retained while a variant was disabled.');
});
