const { spawn, execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { mkdtemp, mkdir, readFile, rm, writeFile } = require('node:fs/promises');
const { createServer } = require('node:net');
const { tmpdir } = require('node:os');
const { basename, dirname, join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { parseArgs } = require('node:util');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');
const { rehearsalDb } = require('../utils/catalogStorage');

const host = '127.0.0.1';
const replica = 'catalogPreview';
const tempPrefix = 'lekhon-catalog-preview-';
const tempRoot = resolve(tmpdir());
const redirect = resolve(__dirname, '../../redirect');
const provision = join(__dirname, 'provisionCatalogStorage.js');
const makeSecret = () => randomBytes(32).toString('hex');
const options = { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 1500 };
const openClient = (uri) => new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 750 });
const runNode = (file, args, env = {}, cwd = __dirname) => execFileSync(process.execPath, [file, ...args], {
  encoding: 'utf8', cwd, env: { ...process.env, ...env }, windowsHide: true,
});

async function freePort() {
  const listener = createServer().listen(0, host);
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((resolveClose, reject) => listener.close(error => error ? reject(error) : resolveClose()));
  return port;
}

async function untilReady(isReady, mongo) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (mongo.exitCode !== null || mongo.signalCode !== null) throw new Error('MongoDB exited during fixture startup.');
    if (await isReady()) return;
    await delay(350);
  }
  throw new Error('The fixture MongoDB replica set did not become ready.');
}

async function prepareStorage(mongo, port) {
  const address = `${host}:${port}`;
  const uri = (db, credentials = '') => `mongodb://${credentials}${address}/${db}?directConnection=true`;
  const bootstrap = openClient(uri('admin'));
  try {
    await untilReady(async () => {
      try { await bootstrap.connect(); return true; } catch { return false; }
    }, mongo);
    await bootstrap.db().command({ replSetInitiate: { _id: replica, members: [{ _id: 0, host: address }] } });
    await untilReady(async () => (await bootstrap.db().command({ hello: 1 })).isWritablePrimary, mongo);
    const password = makeSecret();
    await bootstrap.db().command({ createUser: 'previewAdmin', pwd: password, roles: ['root'] });
    const admin = await openClient(uri('admin', `previewAdmin:${password}@`)).connect();
    try {
      const db = admin.db(rehearsalDb);
      const roles = JSON.parse(runNode(provision, ['--print-roles']));
      for (const role of roles) await db.command({ createRole: role.role, privileges: role.privileges, roles: role.roles });
      const setupPassword = makeSecret();
      const runtimePassword = makeSecret();
      await db.command({ createUser: 'previewSetup', pwd: setupPassword, roles: ['catalogPilotSetup'] });
      await db.command({ createUser: 'previewRuntime', pwd: runtimePassword, roles: ['catalogPilotRuntime'] });
      runNode(provision, [], { CATALOG_PILOT_SETUP_MONGODB_URI: uri(rehearsalDb, `previewSetup:${setupPassword}@`) });
      const accounts = Object.fromEntries(['seller', 'reviewer'].map((name) => [name, {
        _id: new mongoose.Types.ObjectId(), username: `Preview ${name}`, role: name === 'reviewer' ? 'admin' : 'user',
        isSeller: name === 'seller', isActive: true, isVerified: true, isGuest: false, authVersion: 0,
      }]));
      await db.collection(User.collection.name).insertMany(Object.values(accounts));
      await mongoose.connect(uri(rehearsalDb, `previewRuntime:${runtimePassword}@`), options);
      return accounts;
    } finally { await admin.close(); }
  } finally { await bootstrap.close(); }
}

function mountPreview(app, buildDir, accounts) {
  const { protect } = require('../middleware/auth');
  app.use('/api/catalog-pilot/webhooks/razorpay', express.raw({ type: 'application/json', inflate: false }));
  app.use(express.json());
  app.get('/', (req, res) => res.redirect('/__preview/seller'));
  app.get('/__preview/:name', (req, res) => {
    const chooseType = req.params.name === 'add-product';
    const accountName = chooseType ? 'seller' : req.params.name;
    if (!Object.hasOwn(accounts, accountName)) return res.sendStatus(404);
    const account = accounts[accountName];
    const route = chooseType ? '/seller/add-product' : account.isSeller ? '/seller/catalog-pilot' : '/admin/catalog-pilot';
    const token = jwt.sign({ id: String(account._id), authVersion: 0, tokenType: 'access' }, process.env.JWT_SECRET, { expiresIn: '1h' });
    res.set('Cache-Control', 'no-store').send(`<!doctype html><title>Catalog pilot</title><script>sessionStorage.setItem("token",${JSON.stringify(token)});location.replace(${JSON.stringify(route)});</script>`);
  });
  app.get('/api/auth/me', protect, (req, res) => {
    const user = Object.values(accounts).find(account => String(account._id) === String(req.user._id));
    if (!user) return res.sendStatus(403);
    return res.json({ user });
  });
  app.get('/api/seller/store/settings', protect, (req, res) => {
    if (!req.user.isSeller) return res.sendStatus(403);
    return res.json({ success: true, settings: { storeName: 'Preview Store', region: 'India' } });
  });
  app.get('/api/social/notifications/unread-count', (req, res) => res.json({ count: 0 }));
  app.use('/api/catalog-pilot', require('../routes/catalogPilotRoutes'));
  app.use(express.static(buildDir));
  app.get(['/seller/add-product', '/seller/catalog-pilot', '/admin/catalog-pilot'], (req, res) => res.sendFile(join(buildDir, 'index.html')));
  app.get('/marketplace/catalog-preview/:listingId', (req, res) => res.sendFile(join(buildDir, 'index.html')));
  app.get('/checkout/offer-pilot/:listingId', (req, res) => res.sendFile(join(buildDir, 'index.html')));
}

async function run() {
  const { values } = parseArgs({ options: {
    port: { type: 'string', default: '60954' }, mongod: { type: 'string', default: 'mongod' },
    'sandbox-payments': { type: 'boolean' }, 'sandbox-shipping': { type: 'boolean' },
  } });
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('--port must be between 1024 and 65535.');
  const providerEnv = {};
  const localEnv = values['sandbox-payments'] || values['sandbox-shipping']
    ? require('dotenv').parse(await readFile(resolve(__dirname, '../.env'))) : {};
  if (values['sandbox-payments']) {
    const { RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET } = localEnv;
    if (!/^rzp_test_[A-Za-z0-9]+$/.test(RAZORPAY_KEY_ID || '') || !RAZORPAY_KEY_SECRET?.trim()) {
      throw new Error('--sandbox-payments requires a Razorpay Test Mode key and secret in backend/.env.');
    }
    Object.assign(providerEnv, { RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, ...(RAZORPAY_WEBHOOK_SECRET && { RAZORPAY_WEBHOOK_SECRET }) });
  }
  if (values['sandbox-shipping']) {
    const { SHIPROCKET_EMAIL, SHIPROCKET_PASSWORD } = localEnv;
    if (!SHIPROCKET_EMAIL || !SHIPROCKET_PASSWORD) throw new Error('--sandbox-shipping requires the Shiprocket sandbox credentials in backend/.env.');
    Object.assign(providerEnv, { CATALOG_SHIPROCKET_SANDBOX_ENABLED: 'true', SHIPROCKET_EMAIL, SHIPROCKET_PASSWORD });
  }
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => req.get('host') === `${host}:${port}` ? next() : res.sendStatus(403));
  const server = app.listen(port, host);
  await once(server, 'listening');
  let root;
  let mongo;
  let stopCheckoutExpiry;
  let closing;
  let ready = false;
  let stopRequested = false;
  const close = () => closing ??= (async () => {
    stopCheckoutExpiry?.();
    server.closeAllConnections();
    await new Promise(resolveClose => server.close(resolveClose));
    await mongoose.disconnect();
    if (mongo?.pid && mongo.exitCode === null && mongo.signalCode === null) {
      const exited = once(mongo, 'exit');
      mongo.kill();
      await exited;
    }
    if (root && dirname(root) === tempRoot && basename(root).startsWith(tempPrefix)) await rm(root, { recursive: true, force: true, maxRetries: 3 });
  })();
  const stop = () => close().catch(() => { process.exitCode = 1; });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
    stopRequested = true;
    if (ready) stop();
  });
  try {
    root = await mkdtemp(join(tempRoot, tempPrefix));
    const dbPath = join(root, 'db');
    const keyPath = join(root, 'replica.key');
    await mkdir(dbPath);
    await writeFile(keyPath, makeSecret(), { mode: 0o600 });
    const mongoPort = await freePort();
    mongo = spawn(values.mongod, [
      '--bind_ip', host, '--port', String(mongoPort), '--dbpath', dbPath, '--replSet', replica, '--keyFile', keyPath,
      '--logpath', join(root, 'mongod.log'),
    ], { stdio: 'ignore', windowsHide: true });
    await new Promise((resolveSpawn, reject) => mongo.once('spawn', resolveSpawn).once('error', reject));
    const accounts = await prepareStorage(mongo, mongoPort);
    if (stopRequested) return await close();
    const buildDir = join(root, 'frontend');
    const vite = join(dirname(require.resolve('vite/package.json', { paths: [redirect] })), 'bin', 'vite.js');
    const origin = `http://${host}:${port}`;
    runNode(vite, ['build', '--mode', 'development', '--outDir', buildDir], { REACT_APP_API_URL: origin }, redirect);
    Object.assign(process.env, {
      NODE_ENV: 'development', CATALOG_PHYSICAL_PILOT_ENABLED: 'true', CATALOG_PILOT_SELLER_SKU_ENFORCED: 'true', JWT_SECRET: makeSecret(),
    }, providerEnv);
    if (mongo.exitCode !== null || mongo.signalCode !== null) throw new Error('MongoDB stopped before the pilot was ready.');
    mountPreview(app, buildDir, accounts);
    stopCheckoutExpiry = require('../services/catalogCheckoutService').startCheckoutExpiry();
    mongo.once('exit', () => {
      if (!closing) stop();
    });
    ready = true;
    console.log(`Add Product chooser ${origin}/__preview/add-product`);
    console.log(`Seller preview ${origin}/__preview/seller`);
    console.log(`Reviewer preview ${origin}/__preview/reviewer`);
  } catch (error) {
    await close();
    throw error;
  }
}

run().catch(error => {
  const reason = error.code === 'ENOENT' ? 'Point --mongod at a local MongoDB server executable.' : (error.code || error.name);
  console.error(`Catalog preview could not start. ${reason}`);
  process.exitCode = 1;
});
