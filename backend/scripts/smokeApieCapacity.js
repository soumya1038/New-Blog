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
const { CatalogOffer, CatalogSchemaHead } = require('../models/catalogFoundation');
const User = require('../models/User');
const { isCatalogRehearsalUri, requireReplicaSetPrimary } = require('../utils/catalogStorage');
const { SELLER_SKU_INDEX } = require('../utils/catalogSellerSku');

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
  const oldGrant = { resource: { db: db.databaseName, collection: CatalogSchemaHead.collection.name }, actions: ['update'] };
  await db.command({ grantPrivilegesToRole: 'catalogApieRuntime', privileges: [oldGrant] });
  const applyRoles = () => ok(cli('provisionCatalogStorage.js', {
    CATALOG_APIE_ROLE_ADMIN_MONGODB_URI: fixtureUri,
  }, '--apply-apie-roles'));
  applyRoles();
  applyRoles();
  const limited = await new MongoClient(runtimeUri, { serverSelectionTimeoutMS: 5000 }).connect();
  t.after(() => limited.close());
  const provision = () => ok(cli('provisionCatalogStorage.js', { CATALOG_PILOT_SETUP_MONGODB_URI: setupUri }, '--apie'));
  provision();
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
  const certify = () => cli('reconcileApieSellerSkus.js', { CATALOG_APIE_SKU_MONGODB_URI: skuUri },
    '--certify', 'capacity-fixture-operator');
  const invalid = certify();
  assert.equal(invalid.status, 1);
  assert.deepEqual(JSON.parse(invalid.stdout), { mode: 'certify', scanned: 1, invalid: 1 });
  await checkColdStart(runtimeUri, sellers[0], 503);
  const backfill = ok(cli('reserveCatalogSellerSkus.js', { CATALOG_SKU_RESERVATION_MONGODB_URI: fixtureUri }, '--execute'));
  assert.equal(JSON.parse(backfill).updated, 1);
  assert.deepEqual(JSON.parse(ok(certify())), { mode: 'certify', scanned: 1, invalid: 0 });
  let count = 1;
  for (const target of [10000, 10001, 20000, 80000]) {
    while (count < target) {
      const batch = Math.min(1000, target - count);
      await offers.insertMany(Array.from({ length: batch }, (_, offset) => row(count + offset)));
      count += batch;
    }
    assert.equal(await offers.countDocuments(), target);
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
  provision();
  await checkColdStart(runtimeUri, sellers[0], 200);
  assert.equal(await offers.countDocuments(), 80000);
});
