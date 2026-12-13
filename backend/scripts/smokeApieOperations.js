const assert = require('node:assert/strict');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { existsSync } = require('node:fs');
const { createServer } = require('node:net');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const models = require('../models/catalogFoundation');
const { seedApprovedProduct, address } = require('./apiePhase5CommerceFixture');
const { createWorkloadTelemetry } = require('./apieOperationalWorkloadTelemetry');
const { drillApieRestore } = require('./apieOperationalBackupFixture');
const { isCatalogRehearsalUri } = require('../utils/catalogStorage');
const { requireApieSkuCertification } = require('../services/catalogSkuStorage');
const { reclaimOffers } = require('../services/catalogApieOfferReclamationService');
const { newIdentity } = require('../services/catalogFoundationService');

const uri = process.env.CATALOG_APIE_TEST_URI;
const loopback = '127.0.0.1';
const backend = join(__dirname, '..');
const old = new Date(Date.now() - 50 * 86400000);
const cutoff = new Date(new Date(Date.now() - 35 * 86400000).toISOString().slice(0, 10) + 'T00:00:00Z');
const safeEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(path|node_path|systemroot|comspec|temp|tmp|userprofile|windir|localappdata|appdata|pathext|home|systemdrive)$/i.test(key)));
const secret = () => randomBytes(32).toString('hex');

async function startRuntime(uri, flags) {
  assert.ok(!existsSync(join(backend, '.env')), 'Use a fixture worktree without application credentials.');
  const socket = createServer().listen(0, loopback);
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  const origin = 'http://' + loopback + ':' + port;
  const env = { ...safeEnv, ...flags, NODE_ENV: 'development', MONGODB_URI: uri, PORT: String(port), BACKEND_BIND_HOST: loopback,
    JWT_EXPIRE: '1h', FRONTEND_URL: origin, PUBLIC_SITE_URL: origin, BACKEND_PUBLIC_URL: origin,
    CHAT_SOCKET_LOAD_WORKER: 'true', QUEUE_ENABLED: 'false', GROQ_API_KEY: 'local-offline-no-provider-access' };
  for (const key of ['ENCRYPTION_KEY', 'API_KEY_HASH_SECRET', 'VERIFICATION_CODE_PEPPER', 'TWO_FACTOR_SECRET',
    'TEMPORARY_STATE_SECRET', 'CONTENT_VIEW_HASH_SECRET']) env[key] = secret();
  const started = performance.now();
  const child = spawn(process.execPath, ['server.js'], { cwd: backend, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(child, 'exit');
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { output = (output + data).slice(-4000); });
  const stop = async () => { if (child.exitCode === null && child.signalCode === null) child.kill(); await exited; };
  try {
    while (performance.now() - started < 60000 && child.exitCode === null) {
      try {
        const response = await fetch(origin + '/health', { signal: AbortSignal.timeout(500) });
        await response.arrayBuffer();
        if (response.ok) return { origin, stop, startupMs: Math.round(performance.now() - started) };
      } catch { /* Wait for the disposable runtime listener. */ }
      await delay(75);
    }
    throw Error('Fixture backend did not start. ' + output);
  } catch (error) {
    await stop();
    throw error;
  }
}

test('APIE operational acceptance on a scoped replica set', { timeout: 260000,
  skip: !uri && process.env.CATALOG_APIE_REQUIRE_INTEGRATION !== 'true' && 'requires an empty authenticated fixture',
}, async t => {
  const [setup, governance, sku, runtime, reclaimer] = ['SETUP', 'GOVERNANCE', 'SKU', 'RUNTIME', 'RECLAIMER']
    .map(name => process.env['CATALOG_APIE_TEST_' + name + '_URI']);
  assert.ok([uri, setup, governance, sku, runtime, reclaimer].every(value =>
    isCatalogRehearsalUri(value) && new URL(value).host === new URL(uri).host && new URL(value).username));
  assert.equal(new Set([uri, setup, governance, sku, runtime, reclaimer].map(value => new URL(value).username)).size, 6);
  const root = await new mongoose.mongo.MongoClient(uri).connect();
  const db = root.db();
  t.after(() => root.close());
  assert.equal((await db.listCollections().toArray()).length, 0);
  assert.equal((await db.admin().command({ hello: 1 })).setName, 'apie_operations_rs');
  const cli = (name, env, ...args) => execFileSync(process.execPath, [join(__dirname, name), ...args],
    { cwd: backend, env: { ...safeEnv, ...env, NODE_ENV: 'test' }, timeout: 20000, windowsHide: true });
  const setupEnv = { CATALOG_PILOT_SETUP_MONGODB_URI: setup };
  const governanceEnv = { CATALOG_APIE_GOVERNANCE_MONGODB_URI: governance };
  cli('provisionCatalogStorage.js', setupEnv, '--apie');
  cli('seedApieBookmarkSchema.js', governanceEnv, '--register');
  cli('seedApieBookmarkSchema.js', governanceEnv, '--activate', 'operations-fixture');
  const govern = (...args) => JSON.parse(cli('apieGovernance.js', governanceEnv, ...args));
  govern('--register', 'notebook', '1');
  const impact = govern('--preview', 'notebook', '1');
  govern('--activate', 'notebook', '1', String(impact.currentVersion), impact.impactHash, 'operations-fixture');
  const skuEnv = { CATALOG_APIE_SKU_MONGODB_URI: sku };
  cli('reconcileApieSellerSkus.js', skuEnv, '--certify', 'operations-fixture');

  const actors = Object.fromEntries(['seller', 'other', 'reviewer', 'buyer'].map(name => [name, {
    _id: new mongoose.Types.ObjectId(), username: 'apie-fixture-' + name, name: 'Fixture ' + name, authVersion: 0,
    role: name === 'reviewer' ? 'admin' : 'user', isSeller: ['seller', 'other'].includes(name), isActive: true, isVerified: true, isGuest: false,
  }]));
  const collection = name => db.collection(models[name].collection.name);
  await db.collection('users').insertMany(Object.values(actors));
  const flags = { NODE_ENV: 'test', JWT_SECRET: secret(), CATALOG_APIE_ENABLED: 'true', CATALOG_APIE_COMMERCE_ENABLED: 'true',
    CATALOG_PILOT_SELLER_SKU_ENFORCED: 'true', CATALOG_PHYSICAL_PILOT_ENABLED: 'false' };
  Object.assign(process.env, flags);
  const measure = process.env.CATALOG_APIE_MEASURE_CAPACITY === 'true';
  await mongoose.connect(runtime, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000, monitorCommands: measure });
  const telemetry = measure && createWorkloadTelemetry(mongoose.connection.getClient());
  if (telemetry) t.after(() => telemetry.close());
  t.after(() => mongoose.disconnect());
  const operator = await new mongoose.mongo.MongoClient(reclaimer, { appName: 'apie-reclaim-fixture' }).connect();
  t.after(() => operator.close());
  const app = express();
  if (telemetry) app.use(telemetry.middleware);
  app.use(express.json()).use('/api/catalog/v1', require('../routes/catalogListingRoutes'));
  const server = app.listen(0, loopback);
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://' + loopback + ':' + server.address().port;

  async function call(method, path, body, actor = 'buyer', base = origin) {
    const token = actor && jwt.sign({ id: String(actors[actor]?._id ?? actor), tokenType: 'access', authVersion: 0 }, flags.JWT_SECRET);
    const res = await fetch(base + path, { method, signal: AbortSignal.timeout(12000),
      headers: { Connection: 'close', ...(token && { Authorization: 'Bearer ' + token }), 'Content-Type': 'application/json' },
      body: JSON.stringify(body) });
    const type = res.headers.get('content-type') || '';
    return { status: res.status, cache: res.headers.get('cache-control'),
      data: type.startsWith('application/json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  }
  const drafts = require('../services/catalogApieDraftService');
  const rootDrafts = collection('CatalogDraft');
  const rootOffers = collection('CatalogOffer');
  const events = collection('CatalogApieOfferReclamation');
  const orders = collection('CatalogCheckout');
  const prefix = '/api/catalog/v1';
  const buyer = prefix + '/buyer';
  const admin = prefix + '/admin';
  const offerTerms = sellerSku => ({ sellingPricePaise: 15000, stock: 2, sellerSku, returnWindowDays: 7 });
  const patch = (id, revision, terms) => drafts.patch(actors.seller._id, id,
    { clientRequestId: randomUUID(), expectedRevision: revision, ...terms });
  const fixture = { db, uri, seller: actors.seller._id, reviewer: actors.reviewer._id };

  const approved = await seedApprovedProduct(fixture);
  const notebook = await seedApprovedProduct({ ...fixture, categoryKey: 'notebook', title: 'Acceptance ruled notebook', variants: false });
  const measureWorkload = async () => {
    const { measureOperationalWorkload } = require('./apieOperationalWorkloadFixture');
    t.diagnostic(JSON.stringify(await measureOperationalWorkload({ db, call, notebook, telemetry })));
  };
  if (process.env.CATALOG_APIE_WORKLOAD_ONLY === 'true') {
    assert.ok(telemetry);
    return measureWorkload();
  }
  const catalogProduct = (await call('GET', buyer + '/products/' + approved.preview.offers[0].listingId)).data.preview;
  const [one, pack] = catalogProduct.offers;

  async function detached(skuLabel) {
    const { id } = await drafts.create(actors.seller._id, { categoryKey: 'handmade-bookmark', clientRequestId: randomUUID() });
    const draftId = new mongoose.Types.ObjectId(id);
    const first = await patch(id, 0, { offer: offerTerms(skuLabel) });
    const initial = await rootDrafts.findOne({ _id: draftId });
    const selected = await patch(id, first.revision, { variantAxes: [{ key: 'packQuantity', values: [1, 5] }],
      variantOffers: [{ ...offerTerms(skuLabel + '-PACK'), options: { packQuantity: 5 } }] });
    const offer = await rootOffers.findOneAndUpdate({ _id: initial.offerId }, { $set: { createdAt: old, updatedAt: old } }, { returnDocument: 'after' });
    await rootDrafts.updateOne({ _id: draftId }, { $set: { updatedAt: old } });
    return { draftId, id, offer, rev: selected.revision };
  }
  const operate = (offerIds, apply) => reclaimOffers(operator, { offerIds, cutoff, actorRef: 'operations-fixture', apply });
  const begin = (offer, requestId) => call('POST', buyer + '/' + offer.listingId + '/checkout',
    { offerId: offer.offerId, unitPricePaise: offer.sellingPricePaise, requestId, quantity: 1, deliveryAddress: address });
  const finish = (id, action) => call('POST', buyer + '/checkouts/' + id + '/finish', { action });

  await t.test('reclaims only reviewed detached Offers, releases SKU, and replays with concurrent calls', async () => {
    const candidate = await detached('RECLAIM-OPS');
    const attached = await rootDrafts.findOne({ _id: candidate.draftId });
    const active = await rootOffers.findOneAndUpdate({ _id: attached.variantOfferIds[0] }, { $set: { createdAt: old, updatedAt: old } },
      { returnDocument: 'after' });
    const ids = [candidate.offer.publicId];
    const mixed = await operate([...ids, active.publicId]);
    assert.equal(mixed.planHash, null);
    assert.deepEqual(mixed.blocked.map(row => row.reason), ['ATTACHED_TO_DRAFT']);
    const preview = JSON.parse(cli('reclaimApieOffers.js', { CATALOG_APIE_RECLAIMER_MONGODB_URI: reclaimer },
      '--operator', 'operations-fixture', '--before', cutoff.toISOString().slice(0, 10), ...ids));
    assert.equal(preview.event, 'catalog_reclamation');
    assert.deepEqual(preview.eligible, ids);
    assert.ok(!JSON.stringify(preview).includes(candidate.offer.sellerSku));
    const results = await Promise.all([operate(ids, preview.planHash), operate(ids, preview.planHash)]);
    assert.deepEqual(results.map(row => row.outcome).sort(), ['reclaimed', 'replayed']);
    assert.equal(await rootOffers.findOne({ _id: candidate.offer._id }), null);
    assert.equal(await events.countDocuments({ _id: candidate.offer._id }), 1);
    assert.ok(await rootOffers.findOne({ _id: active._id }));
    const restored = await patch(candidate.id, candidate.rev, { offer: offerTerms('reclaim-ops') });
    assert.equal(restored.revision, candidate.rev + 1);
    const newOffer = await rootOffers.findOne({ sellerId: actors.seller._id, sellerSkuKey: 'reclaim-ops' });
    assert.notEqual(newOffer._id, candidate.offer._id);
    assert.equal(newOffer.variantId, candidate.offer.variantId);
    await assert.rejects(operator.db().collection(models.CatalogOffer.collection.name).updateOne({ _id: newOffer._id }, { $set: { stock: 999 } }), { code: 13 });
    await assert.rejects(mongoose.connection.db.collection(models.CatalogOffer.collection.name).deleteOne({ _id: newOffer._id }), { code: 13 });
    await assert.rejects(operator.db().collection(models.CatalogApieOfferReclamation.collection.name).deleteOne({ _id: candidate.offer._id }), { code: 13 });
    await requireApieSkuCertification(mongoose.connection.db);
  });

  await t.test('retains protected review, Listing, cart, and checkout references', async () => {
    const blockers = [
      ['CatalogCartSelection', row => ({ _id: new mongoose.Types.ObjectId(), offerId: row.publicId }), 'CART_REFERENCE'],
      ['CatalogCheckout', row => ({ buyerId: actors.buyer._id, requestId: randomUUID(), offerId: row._id,
        status: 'reserved', expiresAt: new Date(Date.now() + 600000) }), 'CHECKOUT_REFERENCE'],
      ['CatalogCheckout', row => ({ buyerId: actors.buyer._id, requestId: randomUUID(), offerId: row._id, status: 'completed' }), 'CHECKOUT_REFERENCE'],
      ['CatalogListing', row => ({ ...newIdentity('LKL'), offerId: row._id, version: 1 }), 'LISTING_REFERENCE'],
      ['CatalogCompilation', (row, draftId) => ({ draftId, draftRevision: 1 }), 'REVIEW_HISTORY'],
    ];
    for (const [index, [model, record, reason]] of blockers.entries()) {
      const candidate = await detached('RECLAIM-PROTECT-' + index);
      const inserted = await collection(model).insertOne(record(candidate.offer, candidate.draftId));
      try {
        const report = await operate([candidate.offer.publicId]);
        assert.equal(report.planHash, null);
        assert.deepEqual(report.blocked, [{ offerId: candidate.offer.publicId, reason }]);
        assert.ok(await rootOffers.findOne({ _id: candidate.offer._id }));
      } finally { await collection(model).deleteOne({ _id: inserted.insertedId }); }
    }
    const listing = await collection('CatalogListing').findOne({ publicId: one.listingId });
    const active = await rootOffers.findOne({ _id: listing.offerId });
    await rootOffers.updateOne({ _id: active._id }, { $set: { createdAt: old, updatedAt: old } });
    assert.equal((await operate([active.publicId])).blocked[0].reason, 'REVIEW_HISTORY');
  });

  await t.test('stale plans, maintenance and interrupted writes fail closed', async () => {
    const changed = await detached('RECLAIM-STALE');
    const first = await operate([changed.offer.publicId]);
    await patch(changed.id, changed.rev, { offer: offerTerms('RECLAIM-STALE') });
    await assert.rejects(operate([changed.offer.publicId], first.planHash), { code: 'PLAN_CHANGED' });

    const candidate = await detached('RECLAIM-RETRY');
    const ids = [candidate.offer.publicId];
    const plan = await operate(ids);
    const maintenance = JSON.parse(cli('reconcileApieSellerSkus.js', skuEnv, '--begin-maintenance', 'operations-fixture'));
    try {
      await assert.rejects(operate(ids, plan.planHash), /requires a verified/);
      const unavailable = await call('GET', buyer + '/availability');
      assert.equal(unavailable.status, 503);
      assert.equal(unavailable.data.message, 'Catalog storage unavailable.');
    } finally {
      cli('reconcileApieSellerSkus.js', skuEnv, '--certify', 'operations-fixture', maintenance.maintenanceId);
    }

    const control = db.admin();
    await control.command({ configureFailPoint: 'failCommand', mode: { times: 1 },
      data: { failCommands: ['insert'], appName: 'apie-reclaim-fixture', errorCode: 2 } });
    try {
      await assert.rejects(operate(ids, plan.planHash), { code: 2 });
      assert.ok(await rootOffers.findOne({ _id: candidate.offer._id }));
      assert.equal(await events.countDocuments({ _id: candidate.offer._id }), 0);
    } finally { await control.command({ configureFailPoint: 'failCommand', mode: 'off' }); }
    const result = spawnSync(process.execPath, [join(__dirname, 'reclaimApieOffers.js'), '--operator', 'operations-fixture',
      '--before', cutoff.toISOString().slice(0, 10), '--apply', plan.planHash, ...ids],
    { cwd: backend, env: { ...safeEnv, NODE_ENV: 'test', CATALOG_APIE_RECLAIMER_MONGODB_URI: reclaimer },
      encoding: 'utf8', windowsHide: true, timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).outcome, 'reclaimed');
    assert.equal(await events.countDocuments({ _id: candidate.offer._id }), 1);
  });

  const requestId = randomUUID();
  await t.test('tenant isolation, privileged operations and redacted checkout data', async () => {
    const sellerDraft = prefix + '/seller/drafts/' + approved.id;
    assert.equal((await call('GET', sellerDraft, undefined, 'other')).status, 404);
    assert.equal((await call('PATCH', sellerDraft, { expectedRevision: 0, clientRequestId: randomUUID(), offer: offerTerms('OTHER') }, 'other')).status, 404);
    assert.equal((await call('GET', sellerDraft + '/preview/photos/' + one.photos[0].id, undefined, 'other')).status, 404);
    assert.equal((await call('GET', admin + '/operations', undefined, 'seller')).status, 403);
    assert.equal((await call('GET', buyer + '/products', undefined, null)).status, 401);
    assert.equal((await begin(one, requestId)).status, 200);
    const path = buyer + '/checkouts/' + requestId;
    assert.equal((await call('GET', path, undefined, 'other')).status, 404);
    assert.equal((await call('POST', path + '/finish', { action: 'completed' }, 'other')).status, 404);
    assert.equal((await call('POST', path + '/sandbox/order')).status, 404);
    const finished = await finish(requestId, 'completed');
    assert.equal(finished.status, 200);
    assert.equal(finished.cache, 'private, no-store');
    assert.equal(finished.data.checkout.status, 'completed');
    assert.equal(finished.data.checkout.orderLine.approvalHash, approved.preview.snapshotHash);
    const response = JSON.stringify(finished.data);
    for (const secretValue of [address.pincode, address.phone, address.addressLine1, String(actors.buyer._id)]) {
      assert.ok(!response.includes(secretValue));
    }
    for (const field of ['fingerprint', 'destinationRegion', 'sandboxPayment', 'sellerSku', 'linkedEvidence', 'floorPricePaise']) {
      assert.ok(!response.includes('"' + field + '"'));
    }
    assert.deepEqual(govern('--status'), { pendingGovernance: false, oldestOverdueEvidenceSeconds: null });
    govern('--revalidate', approved.id, 'operations-fixture', 'health-check');
    assert.deepEqual(govern('--status'), { pendingGovernance: true, oldestOverdueEvidenceSeconds: null });
    const monitoring = await call('GET', admin + '/operations', undefined, 'reviewer');
    assert.equal(monitoring.status, 200);
    assert.equal(monitoring.cache, 'private, no-store');
    assert.ok(monitoring.data.operations.requests.buyer_read.count > 0);
    assert.ok(!JSON.stringify(monitoring.data).includes(approved.id));
  });

  await t.test('backs up BSON and restores a separate empty database with fresh certification', async () => {
    t.diagnostic(JSON.stringify({ restore: await drillApieRestore(db, uri, { requestId, approvalHash: approved.preview.snapshotHash }) }));
  });

  await t.test('a restarted runtime releases an interrupted reservation and reports its health', async () => {
    const pending = randomUUID();
    const packed = await begin(pack, pending);
    assert.equal(packed.status, 200);
    let runtimeServer = await startRuntime(runtime, flags);
    const first = runtimeServer.startupMs;
    try {
      const healthy = await call('GET', '/ready', undefined, null, runtimeServer.origin);
      assert.equal(healthy.status, 200);
      assert.equal(healthy.data.checks.apie, 'ready');
      const window = JSON.parse(cli('reconcileApieSellerSkus.js', skuEnv, '--begin-maintenance', 'operations-health-fixture'));
      try {
        const blocked = await call('GET', '/ready', undefined, null, runtimeServer.origin);
        assert.equal(blocked.status, 503);
        assert.equal(blocked.data.checks.apie, 'unavailable');
      } finally {
        cli('reconcileApieSellerSkus.js', skuEnv, '--certify', 'operations-health-fixture', window.maintenanceId);
      }
      await runtimeServer.stop();
      const abandoned = await orders.updateOne({ requestId: pending, status: 'reserved' }, { $set: { expiresAt: new Date(0) } });
      assert.equal(abandoned.modifiedCount, 1);
      runtimeServer = await startRuntime(runtime, flags);
      const waitStarted = performance.now();
      let status;
      while (performance.now() - waitStarted < 42000) {
        status = (await orders.findOne({ requestId: pending })).status;
        if (status === 'expired') break;
        await delay(350);
      }
      assert.equal(status, 'expired');
      assert.equal((await rootOffers.findOne({ publicId: pack.offerId })).stock, 2);
      assert.equal((await orders.findOne({ requestId })).status, 'completed');
      const monitoring = await call('GET', admin + '/operations', undefined, 'reviewer', runtimeServer.origin);
      assert.equal(monitoring.status, 200);
      assert.equal(monitoring.data.operations.expirySweep.state, 'ok');
      assert.deepEqual(monitoring.data.operations.commerce, { oldestOverdueSeconds: null });
      t.diagnostic(JSON.stringify({ startupMs: first, restartMs: runtimeServer.startupMs,
        expiryReleaseAfterRestartMs: Math.round(performance.now() - waitStarted) }));
    } finally { await runtimeServer.stop(); }
  });

  if (measure) await t.test('measures ordinary traffic and bursts on the catalog planning envelope', measureWorkload);
});
