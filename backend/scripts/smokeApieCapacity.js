const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { existsSync } = require('node:fs');
const { createServer } = require('node:net');
const { join } = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const jwt = require('jsonwebtoken');
const { Types, mongo: { MongoClient } } = require('mongoose');
const models = require('../models/catalogFoundation');
const { CatalogOffer, CatalogSchemaHead, CatalogSchemaFence, CatalogSkuReadiness, CatalogSkuCertification } = models;
const User = require('../models/User');
const { isCatalogRehearsalUri, isApieModel, requireReplicaSetPrimary } = require('../utils/catalogStorage');
const { SELLER_SKU_INDEX } = require('../utils/catalogSellerSku');
const { readApieSkuState, fenceApieSkuMutation, provisionUnderApieSkuMaintenance } = require('../services/catalogSkuStorage');

const fixtureUri = process.env.CATALOG_APIE_TEST_URI;
const runtimeUri = process.env.CATALOG_APIE_TEST_RUNTIME_URI;
const required = process.env.CATALOG_APIE_REQUIRE_CAPACITY === 'true';
const systemEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(path|node_path|systemroot|comspec|temp|tmp|userprofile|windir|localappdata|appdata|pathext)$/i.test(key)));
const backend = join(__dirname, '..');
const cli = (script, env, ...args) => spawnSync(process.execPath, [join(__dirname, script), ...args], {
  cwd: backend, env: { ...systemEnv, NODE_ENV: 'test', ...env }, encoding: 'utf8', timeout: 30000, windowsHide: true,
});
const ok = result => {
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  return result.stdout.trim();
};

// Use the real server and its existing synthetic worker profile, with the listener limited to loopback.
const serverBootstrap = `
const net = require('node:net');
const originalListen = net.Server.prototype.listen;
net.Server.prototype.listen = function(port, host, ...args) {
  return originalListen.call(this, port, host === '0.0.0.0' ? '127.0.0.1' : host, ...args);
};
process.on('message', () => process.send({ rss: process.memoryUsage().rss, cpu: process.cpuUsage() }));
require('./server');
`;

async function checkColdStart(uri, sellerId, expected) {
  assert.ok(!existsSync(join(backend, '.env')), 'Use a fixture checkout without an environment file.');
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));
  const jwtSecret = randomBytes(32).toString('hex');
  const start = performance.now();
  const child = spawn(process.execPath, ['-e', serverBootstrap], {
    cwd: backend, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...systemEnv, NODE_ENV: 'test', PORT: String(port), MONGODB_URI: uri,
      JWT_SECRET: jwtSecret, JWT_EXPIRE: '1h', ENCRYPTION_KEY: randomBytes(32).toString('hex'),
      GROQ_API_KEY: 'synthetic-offline-catalog-fixture',
      FRONTEND_URL: `http://127.0.0.1:${port}`, CHAT_SOCKET_LOAD_WORKER: 'true', QUEUE_ENABLED: 'false',
      CATALOG_APIE_ENABLED: 'true', CATALOG_PILOT_SELLER_SKU_ENFORCED: 'true' },
  });
  let output = '';
  const log = buffer => { output = (output + String(buffer)).slice(-6000); };
  child.stdout.on('data', log);
  child.stderr.on('data', log);
  const exited = once(child, 'exit');
  try {
    const token = jwt.sign({ id: String(sellerId), tokenType: 'access', authVersion: 0 }, jwtSecret);
    const url = `http://127.0.0.1:${port}`;
    let health;
    while (performance.now() - start < 18000 && child.exitCode === null) {
      try {
        health = await fetch(`${url}/health`, { signal: AbortSignal.timeout(500) });
        if (health.ok) { await health.arrayBuffer(); break; }
      } catch { /* Listener may still be starting. */ }
      await delay(40);
    }
    assert.ok(health?.ok, output);
    const first = performance.now();
    const response = await fetch(`${url}/api/catalog/v1/schemas/handmade-bookmark/active`, {
      headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(12000),
    });
    const body = await response.json();
    const readyMs = performance.now() - first;
    assert.equal(response.status, expected, JSON.stringify(body));
    if (expected === 200) assert.equal(body.schema.version, 1);
    if (expected === 503) {
      const blocked = await fetch(`${url}/api/catalog/v1/seller/drafts`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ categoryKey: 'handmade-bookmark', clientRequestId: 'apie-capacity-draft-blocked' }),
        signal: AbortSignal.timeout(12000),
      });
      assert.equal(blocked.status, 503, await blocked.text());
    }
    const sample = once(child, 'message', { signal: AbortSignal.timeout(5000) });
    child.send('sample');
    const [usage] = await sample;
    return { startupMs: Math.round(first - start), firstApieMs: Math.round(readyMs),
      apiRssMiB: Math.round(usage.rss / 1024 ** 2), apiCpuMs: Math.round((usage.cpu.user + usage.cpu.system) / 1000) };
  } finally {
    if (child.exitCode === null) child.kill();
    await exited;
  }
}

test('APIE cold-start below, at and beyond the pilot Offer envelope with restricted credentials', {
  skip: !(fixtureUri && runtimeUri) && !required && 'requires a fresh authenticated loopback replica set',
  timeout: 180000,
}, async t => {
  const setupUri = process.env.CATALOG_APIE_TEST_SETUP_URI;
  const governanceUri = process.env.CATALOG_APIE_TEST_GOVERNANCE_URI;
  const skuUri = process.env.CATALOG_APIE_TEST_SKU_URI;
  for (const uri of [fixtureUri, runtimeUri, setupUri, governanceUri, skuUri]) {
    assert.ok(isCatalogRehearsalUri(uri) && new URL(uri).host === new URL(fixtureUri).host,
      'Use distinct restricted role credentials for the same fresh loopback fixture.');
  }
  assert.equal(new Set([fixtureUri, runtimeUri, setupUri, governanceUri, skuUri]).size, 5);
  const writer = await new MongoClient(fixtureUri, { serverSelectionTimeoutMS: 5000 }).connect();
  t.after(() => writer.close());
  const db = writer.db();
  await requireReplicaSetPrimary(db);
  assert.equal((await db.listCollections().toArray()).length, 0, 'Use a fresh fixture database.');
  const provision = (...args) => cli('provisionCatalogStorage.js', {
    CATALOG_PILOT_SETUP_MONGODB_URI: setupUri, CATALOG_APIE_SKU_MONGODB_URI: skuUri,
  }, ...args);
  const skuCommand = (uri, ...args) => cli('reserveCatalogSellerSkus.js', { CATALOG_SKU_RESERVATION_MONGODB_URI: uri }, ...args);
  const privilege = (model, actions) => ({ resource: { db: db.databaseName, collection: model.collection.name }, actions });
  const skuReadGrant = privilege(CatalogSkuReadiness, ['find']);
  const legacyBackfillRole = 'fixtureLegacySkuBackfill';
  const scopedUser = async (user, roles) => {
    const pwd = randomBytes(30).toString('hex');
    await db.command({ createUser: user, pwd, roles });
    const uri = new URL(fixtureUri);
    uri.username = user;
    uri.password = pwd;
    uri.searchParams.set('authSource', db.databaseName);
    return uri.href;
  };
  const grantInfo = async role => (await db.command({ rolesInfo: role, showPrivileges: true })).roles[0].privileges
    .flatMap(({ resource, actions }) => actions.map(action => `${resource.collection}:${action}`)).sort();

  await t.test('older scoped setup and backfill roles receive only the required readiness read', async legacyTest => {
    ok(provision());
    await db.command({ revokePrivilegesFromRole: 'catalogPilotSetup', privileges: [skuReadGrant] });
    await db.command({ createRole: legacyBackfillRole, roles: [],
      privileges: Object.values(models).filter(model => !isApieModel(model)).map(model => privilege(model,
        model === CatalogOffer ? ['listIndexes', 'find', 'update'] : ['listIndexes'])) });
    const migrationUri = await scopedUser('fixtureLegacySkuWriter', [legacyBackfillRole]);
    const offers = db.collection(CatalogOffer.collection.name);
    const legacy = { _id: 'legacy-scope-fixture', publicId: 'legacy-scope-public', productId: 'legacy-scope-product',
      variantId: 'legacy-scope-variant', sellerId: new Types.ObjectId(), sellerSku: ' LEGACY-BOOKMARK ' };
    await offers.insertOne(legacy);
    legacyTest.after(() => offers.deleteOne({ _id: legacy._id }));
    assert.equal(await readApieSkuState(db), null);
    assert.equal(JSON.parse(ok(skuCommand(migrationUri))).pending, 1);
    const oldSetup = provision();
    const oldBackfill = skuCommand(migrationUri, '--execute');
    assert.deepEqual([oldSetup.status, oldBackfill.status], [1, 1]);
    assert.equal((await offers.findOne({ _id: legacy._id })).sellerSkuKey, undefined);
    const grant = role => cli('provisionCatalogStorage.js', { CATALOG_APIE_ROLE_ADMIN_MONGODB_URI: fixtureUri },
      '--grant-sku-readiness-read', role);
    for (const role of ['catalogPilotSetup', legacyBackfillRole]) {
      const before = await grantInfo(role);
      ok(grant(role));
      ok(grant(role));
      assert.deepEqual(await grantInfo(role), [...before, `${CatalogSkuReadiness.collection.name}:find`].sort());
    }
    ok(provision());
    ok(provision());
    assert.equal(JSON.parse(ok(skuCommand(migrationUri, '--execute'))).updated, 1);
    assert.equal(JSON.parse(ok(skuCommand(migrationUri, '--execute'))).updated, 0);
    assert.equal((await offers.findOne({ _id: legacy._id })).sellerSkuKey, 'legacy-bookmark');
    for (const failure of [oldSetup, oldBackfill]) assert.match(failure.stderr, /--grant-sku-readiness-read/);
  });
  const maintenanceWriteRole = 'fixtureSkuMaintenanceFence';
  await db.command({ createRole: maintenanceWriteRole, roles: [], privileges: [privilege(CatalogSchemaFence, ['update'])] });
  const maintenanceBackfillUri = await scopedUser('fixtureManagedSkuWriter', [legacyBackfillRole, maintenanceWriteRole]);

  const oldGrant = { resource: { db: db.databaseName, collection: CatalogSchemaHead.collection.name }, actions: ['update'] };
  await db.command({ grantPrivilegesToRole: 'catalogApieRuntime', privileges: [oldGrant] });
  const applyRoles = () => ok(cli('provisionCatalogStorage.js', {
    CATALOG_APIE_ROLE_ADMIN_MONGODB_URI: fixtureUri,
  }, '--apply-apie-roles'));
  applyRoles();
  applyRoles();
  const limited = await new MongoClient(runtimeUri, { serverSelectionTimeoutMS: 5000 }).connect();
  t.after(() => limited.close());
  ok(provision('--apie'));
  await assert.rejects(limited.db().collection(CatalogSchemaHead.collection.name).updateOne({}, { $set: { schemaId: new Types.ObjectId() } }),
    { code: 13 });
  const seed = (...args) => ok(cli('seedApieBookmarkSchema.js', { CATALOG_APIE_GOVERNANCE_MONGODB_URI: governanceUri }, ...args));
  seed('--register');
  seed('--activate', 'capacity-fixture-operator');
  const sellers = Array.from({ length: 100 }, () => new Types.ObjectId());
  await db.collection(User.collection.name).insertOne({ _id: sellers[0], isSeller: true, isActive: true,
    isGuest: false, isVerified: true, authVersion: 0, role: 'user' });
  const offers = db.collection(CatalogOffer.collection.name);
  const row = i => ({
    _id: `fixture-${i}`, publicId: `fixture-public-${i}`, productId: `fixture-product-${Math.floor(i / 8)}`,
    variantId: `fixture-variant-${i}`, sellerId: sellers[Math.floor(i / 8) % 100],
    sellerSku: `FIXTURE-${i}`, sellerSkuKey: `fixture-${i}`, currency: 'INR', stock: 8, sellingPricePaise: 2000,
  });
  const bad = row(0);
  delete bad.sellerSkuKey;
  await offers.insertOne(bad);
  const reconcile = (mode, ...options) => cli('reconcileApieSellerSkus.js', { CATALOG_APIE_SKU_MONGODB_URI: skuUri },
    mode, 'capacity-fixture-operator', ...options);
  const certify = (...options) => reconcile('--certify', ...options);
  const begin = (...options) => JSON.parse(ok(reconcile('--begin-maintenance', ...options))).maintenanceId;
  const backfill = (...args) => skuCommand(maintenanceBackfillUri, '--execute', ...args);
  const invalid = certify();
  assert.equal(invalid.status, 1);
  assert.deepEqual(JSON.parse(invalid.stdout), { mode: 'certify', scanned: 1, invalid: 1 });
  await checkColdStart(runtimeUri, sellers[0], 503);
  assert.equal(backfill().status, 1);
  const repairId = begin();
  assert.equal(certify().status, 1);
  assert.equal(JSON.parse(ok(backfill('--maintenance-id', repairId))).updated, 1);
  assert.deepEqual(JSON.parse(ok(certify(repairId))), { mode: 'certify', scanned: 1, invalid: 0 });

  const state = db.collection(CatalogSkuReadiness.collection.name);
  const events = db.collection(CatalogSkuCertification.collection.name);
  await assert.rejects(limited.db().collection(CatalogSkuReadiness.collection.name).updateOne({}, { $set: { outcome: 'invalid' } }),
    { code: 13 });
  // An upgraded process must refuse the old pre-fence certification.
  await state.updateOne({}, { $unset: { fenceProtocol: '' } });
  await checkColdStart(runtimeUri, sellers[0], 503);
  ok(certify());

  // Use a real runtime snapshot that began before maintenance. Its first attempt has
  // to conflict on the fence, and its retry must see the durable maintenance marker.
  let startMaintenance, maintenanceFinished;
  const hasSnapshot = new Promise(resolve => { startMaintenance = resolve; });
  const maintenanceCommitted = new Promise(resolve => { maintenanceFinished = resolve; });
  let attempts = 0;
  const runtimeAttempt = limited.withSession(session => session.withTransaction(async () => {
    attempts++;
    const current = await readApieSkuState(limited.db(), session);
    if (attempts === 1) {
      assert.equal(current.outcome, 'verified');
      startMaintenance();
      await maintenanceCommitted;
    }
    await fenceApieSkuMutation(limited.db(), session);
  }, { readConcern: { level: 'snapshot' } }));
  const fenced = assert.rejects(runtimeAttempt, { statusCode: 503 });
  await hasSnapshot;
  const restoreId = begin();
  maintenanceFinished();
  await fenced;
  assert.ok(attempts >= 2);
  await checkColdStart(runtimeUri, sellers[0], 503);
  assert.equal(certify().status, 1);
  assert.equal(reconcile('--begin-maintenance').status, 1);
  await offers.updateOne({ _id: bad._id }, { $set: { sellerSkuKey: 'restored-noncanonical-key' } });
  const failed = certify(restoreId);
  assert.equal(failed.status, 1);
  assert.deepEqual(JSON.parse(failed.stdout), { mode: 'certify', scanned: 1, invalid: 1 });
  assert.equal((await readApieSkuState(db)).outcome, 'invalid');
  assert.equal(certify().status, 1);
  assert.equal(backfill().status, 1);
  const secondRepair = begin();
  assert.equal(JSON.parse(ok(backfill('--maintenance-id', secondRepair))).updated, 1);
  ok(certify(secondRepair));
  assert.deepEqual((await events.find({}).toArray()).map(event => event.outcome).slice(-6),
    ['maintenance', 'pending', 'invalid', 'maintenance', 'pending', 'verified']);
  t.diagnostic(`An in-flight runtime transaction used ${attempts} attempts across maintenance and could not proceed.`);

  let count = 1;
  for (const target of [10000, 10001, 20000, 80000]) {
    const batchWindow = begin();
    while (count < target) {
      const batch = Math.min(1000, target - count);
      await offers.insertMany(Array.from({ length: batch }, (_, offset) => row(count + offset)));
      count += batch;
    }
    assert.equal(await offers.countDocuments(), target);
    assert.deepEqual(JSON.parse(ok(certify(batchWindow))), { mode: 'certify', scanned: target, invalid: 0 });
    const measure = await checkColdStart(runtimeUri, sellers[0], 200);
    const { mem } = await writer.db('admin').command({ serverStatus: 1 });
    t.diagnostic(`${target} Offers: ${JSON.stringify({ ...measure, mongoRssMiB: mem.resident })}`);
  }
  const atCapacity = await checkColdStart(runtimeUri, sellers[0], 200);
  t.diagnostic(`80,000-Offer restart: ${JSON.stringify(atCapacity)}`);
  const auditStart = performance.now();
  assert.deepEqual(JSON.parse(ok(certify())), { mode: 'certify', scanned: 80000, invalid: 0 });
  t.diagnostic(`Explicit 80,000-Offer recertification completed in ${Math.round(performance.now() - auditStart)} ms.`);
  await assert.rejects(offers.insertOne({ ...row(count), sellerId: sellers[0], sellerSku: 'FIXTURE-0', sellerSkuKey: 'fixture-0' }),
    { code: 11000 });
  const missingKey = row(count);
  delete missingKey.sellerSkuKey;
  await assert.rejects(offers.insertOne(missingKey), { code: 121 });
  await offers.dropIndex(SELLER_SKU_INDEX);
  await checkColdStart(runtimeUri, sellers[0], 503);
  assert.equal(provision('--apie').status, 1);
  assert.equal(provision().status, 1);
  assert.equal(certify().status, 1);
  assert.equal((await readApieSkuState(db)).outcome, 'pending');
  await checkColdStart(runtimeUri, sellers[0], 503);
  assert.equal(certify().status, 1);
  const interrupted = begin('--recover');
  const operator = new MongoClient(skuUri, { serverSelectionTimeoutMS: 5000 });
  t.after(() => operator.close());
  await operator.connect();
  await assert.rejects(provisionUnderApieSkuMaintenance(operator, db, interrupted, () => {
    throw new Error('Synthetic interruption after the provisioning job was recorded.');
  }), /Synthetic interruption/);
  assert.equal(certify(interrupted).status, 1);
  assert.equal(backfill('--maintenance-id', interrupted).status, 1);
  await checkColdStart(runtimeUri, sellers[0], 503);
  const replacement = begin('--recover');
  assert.equal(provision('--apie', '--maintenance-id', interrupted).status, 1);
  ok(provision('--apie', '--maintenance-id', replacement));
  await checkColdStart(runtimeUri, sellers[0], 503);
  assert.deepEqual(JSON.parse(ok(certify(replacement))), { mode: 'certify', scanned: 80000, invalid: 0 });
  await checkColdStart(runtimeUri, sellers[0], 200);
  assert.equal(await offers.countDocuments(), 80000);
});
