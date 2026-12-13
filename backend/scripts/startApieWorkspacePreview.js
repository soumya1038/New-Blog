const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { existsSync } = require('node:fs');
const { join, resolve } = require('node:path');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');
const { isCatalogRehearsalUri, requireReplicaSetPrimary } = require('../utils/catalogStorage');
const { stageApiePhase2Evidence } = require('./apiePhase2EvidenceFixture');

const variables = ['CATALOG_APIE_TEST_URI', 'CATALOG_APIE_TEST_SETUP_URI', 'CATALOG_APIE_TEST_GOVERNANCE_URI',
  'CATALOG_APIE_TEST_SKU_URI', 'CATALOG_APIE_TEST_RUNTIME_URI'];
const [rootUri, setupUri, governanceUri, skuUri, runtimeUri] = variables.map(key => process.env[key]);
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(path|node_path|systemroot|comspec|temp|tmp|userprofile|windir|localappdata|appdata|pathext)$/i.test(key)));
const cwd = resolve(__dirname, '..');
const host = '127.0.0.1';
const run = (args, extra) => execFileSync(process.execPath, args, {
  cwd, env: { ...env, NODE_ENV: 'test', ...extra }, encoding: 'utf8', timeout: 30000, windowsHide: true,
});
const cli = (file, args, extra) => run([join(__dirname, file), ...args], extra);

const registerConditionalFixture = (version) => run(['-e', [
  "const mongoose = require('mongoose');",
  "const { registerBookmark, previewActivation, activateBookmark } = require('./services/catalogSchemaRegistryService');",
  "const { bookmarkPayload } = require('./utils/catalogSchemaRules');",
  "const version = Number(process.argv[1]);",
  '(async () => {',
  '  await mongoose.connect(process.env.FIXTURE_GOVERNANCE_URI, { autoCreate: false, autoIndex: false });',
  "  const detail = { key: 'fixtureNote', label: 'Test detail for Botanical Bookmark', type: 'text', scope: 'product',",
  "    required: true, minLength: 1, maxLength: 80, condition: { field: 'title', operator: 'eq', value: 'Botanical Bookmark' } };",
  '  await registerBookmark(version, { ...bookmarkPayload, fields: [...bookmarkPayload.fields, detail] });',
  '  const impact = await previewActivation(version);',
  "  await activateBookmark({ version, expectedVersion: impact.currentVersion, actorRef: 'browser-fixture',",
  '    expectedAffectedDrafts: impact.affectedDrafts });',
  "})().catch(error => { console.error(error.name); process.exitCode = 1; }).finally(() => mongoose.disconnect());",
].join('\n'), String(version)], { FIXTURE_GOVERNANCE_URI: governanceUri });

function createAccounts() {
  return Object.fromEntries(Object.entries({ seller: ['user', true], reviewer: ['admin', false], other: ['user', true] })
    .map(([actor, [role, isSeller]]) => [actor, {
      _id: new mongoose.Types.ObjectId(), username: 'apie-fixture-' + actor, name: 'APIE Fixture ' + actor,
      role, isSeller, isActive: true, isVerified: true, isGuest: false, authVersion: 0,
    }]));
}

async function start() {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(variables.map(key => process.env[key]).every(isCatalogRehearsalUri));
  const uris = variables.map(key => new URL(process.env[key]));
  assert.ok(uris.every(uri => uri.host === uris[0].host && uri.username));
  assert.equal(new Set(uris.map(uri => uri.username)).size, uris.length);
  assert.ok(!existsSync(join(cwd, '.env')), 'Use a fixture checkout without backend/.env.');
  const build = resolve(process.argv[2] || join(cwd, '../redirect/build-apie-acceptance'));
  assert.ok(existsSync(join(build, 'index.html')), 'Pass the output of a Vite development-mode build.');
  const client = await new mongoose.mongo.MongoClient(rootUri, { serverSelectionTimeoutMS: 5000 }).connect();
  let server;
  let closing;
  const close = () => closing ??= (async () => {
    if (server) {
      server.closeAllConnections();
      await new Promise(resolveClose => server.close(resolveClose));
    }
    await mongoose.disconnect();
    await client.close();
  })();
  try {
    const db = client.db();
    await requireReplicaSetPrimary(db);
    assert.equal((await db.listCollections({}, { nameOnly: true }).toArray()).length, 0, 'Use an empty fixture database.');
    cli('provisionCatalogStorage.js', ['--apie'], { CATALOG_PILOT_SETUP_MONGODB_URI: setupUri });
    const governance = { CATALOG_APIE_GOVERNANCE_MONGODB_URI: governanceUri };
    cli('seedApieBookmarkSchema.js', ['--register'], governance);
    cli('seedApieBookmarkSchema.js', ['--activate', 'browser-fixture'], governance);
    registerConditionalFixture(2);
    cli('reconcileApieSellerSkus.js', ['--certify', 'browser-fixture'], { CATALOG_APIE_SKU_MONGODB_URI: skuUri });
    const accounts = createAccounts();
    await db.collection(User.collection.name).insertMany(Object.values(accounts));
    const secret = randomBytes(32).toString('hex');
    const control = '/__fixture/' + randomBytes(18).toString('hex');
    Object.assign(process.env, {
      JWT_SECRET: secret, ENCRYPTION_KEY: randomBytes(32).toString('hex'), GROQ_API_KEY: 'synthetic-offline-fixture',
      CATALOG_APIE_ENABLED: 'true', CATALOG_PILOT_SELLER_SKU_ENFORCED: 'true',
      CATALOG_PHYSICAL_PILOT_ENABLED: 'false',
    });
    await mongoose.connect(runtimeUri, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 });
    const app = express().disable('x-powered-by');
    let interrupt = false;
    const origins = { seller: '/seller/dashboard?section=products', other: '/seller/dashboard?section=products',
      reviewer: '/admin/bookmark-reviews' };
    app.use((req, res, next) => req.get('host') === host + ':' + server.address().port ? next() : res.sendStatus(404));
    app.get(control + '/login/:actor', (req, res) => {
      const { actor } = req.params;
      if (!Object.hasOwn(accounts, actor)) return res.sendStatus(404);
      const destination = typeof req.query.to === 'string' ? req.query.to : origins[actor];
      if (!/^\/(?:seller|admin)\//.test(destination) || /[\r\n\\]/.test(destination)) return res.sendStatus(400);
      const token = jwt.sign({ id: String(accounts[actor]._id), tokenType: 'access', authVersion: 0 }, secret, { expiresIn: '1h' });
      const route = JSON.stringify(destination).replace(/</g, '\\u003c');
      return res.set('Cache-Control', 'private, no-store').send('<!doctype html><title>Fixture sign-in</title><script>' +
        'sessionStorage.setItem("token",' + JSON.stringify(token) + ');location.replace(' + route + ')</script>');
    });
    app.post(control + '/control/:action', express.json(), async (req, res) => {
      if (req.get('content-type') !== 'application/json') return res.sendStatus(415);
      try {
        const { action } = req.params;
        if (action === 'disable' || action === 'enable') {
          process.env.CATALOG_APIE_ENABLED = String(action === 'enable');
        } else if (action === 'interrupt-save') {
          interrupt = true;
        } else if (action === 'outdate') {
          registerConditionalFixture(3);
        } else if (action === 'evidence') {
          return res.json({ count: await stageApiePhase2Evidence(db, rootUri, req.body.id) });
        } else return res.sendStatus(404);
        return res.json({ action });
      } catch (error) {
        return res.status(400).json({ message: error.message });
      }
    });
    const { protect } = require('../middleware/auth');
    app.get('/api/auth/me', protect, (req, res) => res.json({ user: req.user }));
    app.use(express.json());
    app.use('/api/catalog/v1', (req, res, next) => {
      if (interrupt && req.method === 'PATCH' && req.path.startsWith('/seller/drafts/')) {
        interrupt = false;
        return res.status(503).json({ message: 'Synthetic interrupted save.' });
      }
      return next();
    }, require('../routes/catalogListingRoutes'));
    app.use('/api/seller', require('../routes/sellerRoutes'));
    app.use('/api/marketplace', require('../routes/productRoutes'));
    app.use('/api', (req, res) => res.status(404).json({ message: 'Unavailable in the isolated fixture.' }));
    app.use(express.static(build, { etag: false }));
    app.get(['/', '/seller/*', '/admin', '/admin/*'], (req, res) => res.sendFile(join(build, 'index.html')));
    server = app.listen(0, host);
    await once(server, 'listening');
    const origin = 'http://' + host + ':' + server.address().port;
    const login = Object.fromEntries(Object.keys(accounts).map(actor => [actor, origin + control + '/login/' + actor]));
    console.log(JSON.stringify({ origin, ...login, control: origin + control + '/control' }));
    const stop = () => close().catch(() => { process.exitCode = 1; });
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  } catch (error) {
    await close();
    throw error;
  }
}

start().catch(error => {
  console.error('[apie-workspace-fixture]', error.code || error.message);
  process.exitCode = 1;
});
