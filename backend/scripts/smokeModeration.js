// Launch only an isolated loopback replica set. Never load the application .env.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const mongoose = require('mongoose');
const { MongoClient } = mongoose.mongo;
const { randomBytes } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const Product = require('../models/Product');
const User = require('../models/User');
const { CatalogListing, CatalogOffer, CatalogQcDecision } = require('../models/catalogFoundation');
const {
  ModerationFlag: Flag,
  ModerationGrant: Grant,
  ModerationSample: Sample,
  ModerationSettings: Settings,
  ModerationEvidence: Evidence,
} = require('../models/marketplaceModeration');
const { provision } = require('./provisionModeration');
const { stage, stock } = require('../services/moderationListing');
const { decide, sellerAction, role, sweep, invalidate } = require('../services/moderationService');
const { closeRegistrar } = require('../services/moderationEvidence');
const checkout = require('../services/moderationCheckout');
const id = () => new mongoose.Types.ObjectId();
const seller = id(),
  admin = id(),
  junior = id();
const dimensions = { weightGrams: 150, lengthMm: 200, widthMm: 120, heightMm: 18 };
const original = () =>
  new Product({
    sellerId: seller,
    qcManaged: true,
    status: 'draft',
    title: 'Indigo ruled notebook',
    description: 'A cloth bound notebook with one hundred ruled pages and a soft blue cover.',
    category: ['Books and stationery'],
    countryOfOrigin: 'India',
    type: 'physical',
    searchKeywords: ['journal'],
    physical: { sku: 'paper-1', stock: 5, shippingZones: ['India'], returnWindowDays: 7 },
    price: 200,
    images: ['https://example.invalid/a', 'https://example.invalid/b'],
  });
const request = () => ({
  requestKey: randomBytes(12).toString('hex'),
  status: 'submitted',
  declarations: {
    templateKey: 'notebook-v1',
    contents: 'One notebook',
    packageKind: 'single',
    dispatch: 'IN',
    domestic: true,
    imported: 'no',
    dispatchPincode: '110001',
    destinationPincodes: ['110001'],
    sellingStates: ['Delhi'],
    rows: [
      { id: 'default', itemMeasurements: dimensions, packageMeasurements: dimensions, alt: ['Cover', 'Pages'] },
    ],
  },
});
const checks = Object.fromEntries(
  [
    'seller_store',
    'listing_accuracy',
    'category_compliance',
    'origin',
    'delivery',
    'package_contents',
    'product_identity',
  ].map((k) => [k, 'Test case record 1 ' + k])
);
const confirmOffer = (variantId) => ({ variantId, packPhoto: 0, result: 'verified' });
const verify = {
  action: 'verify',
  checks,
  validUntil: new Date(Date.now() + 86400000),
  confirmed: true,
  variants: ['default'],
  offers: [confirmOffer('default')],
  dispatchPincode: '110001',
  destinationPincodes: ['110001'],
};

async function isolated(t) {
  process.env.NODE_ENV = 'test';
  const network = require('node:net');
  process.env.ENCRYPTION_KEY = randomBytes(32).toString('hex');
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.RATE_LIMIT_FAIL_OPEN = 'true';
  process.env.CATALOG_APIE_ENABLED = 'false';
  process.env.CATALOG_PILOT_ENABLED = 'false';
  const bin =
    process.env.MODERATION_TEST_MONGOD ||
    path.join(process.env.USERPROFILE || '', '.codex/tooling/mongodb-win32-x86_64-windows-7.0.28/bin/mongod.exe');
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'lekhon-qc-'));
  const probe = network.createServer();
  await new Promise((ok, reject) => probe.once('error', reject).listen(0, '127.0.0.1', ok));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const host = '127.0.0.1:' + port;
  const set = 'test' + randomBytes(5).toString('hex');
  const keyFile = path.join(dir, 'key');
  fs.writeFileSync(keyFile, randomBytes(96).toString('base64'), { mode: 0o600 });
  const startDatabase = () =>
    spawn(
      bin,
      [
        '--bind_ip',
        '127.0.0.1',
        '--dbpath',
        dir,
        '--port',
        String(port),
        '--replSet',
        set,
        '--keyFile',
        keyFile,
        '--auth',
        '--oplogSize',
        '32',
        '--wiredTigerCacheSizeGB',
        '0.25',
        '--logpath',
        path.join(dir, 'mongo.log'),
      ],
      { windowsHide: true, stdio: 'ignore' }
    );
  let server = startDatabase();
  const setup = new MongoClient('mongodb://' + host + '/?directConnection=true', {
    serverSelectionTimeoutMS: 7000,
  });
  t.after(async () => {
    await closeRegistrar();
    await mongoose.disconnect();
    await setup.close();
    if (server.exitCode === null) {
      server.kill();
      await Promise.race([new Promise((resolve) => server.once('exit', resolve)), delay(3000)]);
    }
    if (path.dirname(dir) === tmpdir() && path.basename(dir).startsWith('lekhon-qc-'))
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  await setup.connect();
  const hello = await setup.db('admin').command({ hello: 1 });
  assert.equal(hello.setName, undefined);
  assert.equal(server.exitCode, null);
  assert.ok(fs.existsSync(path.join(dir, 'mongo.log')));
  await setup.db('admin').command({ replSetInitiate: { _id: set, members: [{ _id: 0, host }] } });
  for (let i = 0; i < 100 && !(await setup.db('admin').command({ hello: 1 })).isWritablePrimary; i++)
    await delay(100);
  const secrets = Object.fromEntries(
    ['bootstrap', 'setup', 'runtime', 'registrar'].map((k) => [k, randomBytes(24).toString('hex')])
  );
  const uri = (user) =>
    'mongodb://' +
    user +
    ':' +
    secrets[user] +
    '@' +
    host +
    '/moderation_test?replicaSet=' +
    set +
    '&authSource=admin';
  await setup.db('admin').command({ createUser: 'bootstrap', pwd: secrets.bootstrap, roles: ['root'] });
  const connect = (user) =>
    mongoose.connect(uri(user), { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 12000 });
  await connect('bootstrap');
  const { atlasRoles } = require('./moderationAtlasRoles');
  const rolePlans = atlasRoles('moderation_test', 'test');
  const adminDb = mongoose.connection.client.db('admin');
  const hostModels = [
    User,
    Product,
    require('../models/SellerApplication'),
    require('../models/StoreSettings'),
    require('../models/Notification'),
    require('../models/TwoFactorChallenge'),
    require('../models/Cart'),
    require('../models/Review'),
    require('../models/Order'),
  ];
  for (const model of hostModels) await model.createCollection();
  await mongoose.connection.db.createCollection('counters');
  await require('../models/Order').createIndexes();
  for (const user of ['setup', 'runtime', 'registrar']) {
    const grants = rolePlans[user].actions.flatMap(({ action, resources }) => {
      const name = action.toLowerCase().replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      return resources.map(({ db, collection }) => ({ resource: { db, collection }, actions: [name] }));
    });
    await adminDb.command({ createRole: user, privileges: grants, roles: [] });
    await adminDb.command({ createUser: user, pwd: secrets[user], roles: [user] });
  }
  await mongoose.disconnect();
  await connect('setup');
  await require('../services/moderationStorage').verifyRole(mongoose.connection, 'setup');
  await provision();
  await provision();
  await mongoose.disconnect();
  process.env.MONGODB_URI = uri('runtime');
  process.env.MODERATION_REGISTRAR_URI = uri('registrar');
  await connect('runtime');
  await assert.rejects(Evidence.collection.insertOne({}), (e) => e.code === 13);
  await assert.rejects(
    mongoose.connection.db.collection('catalogevidencereferences').findOne({}),
    (e) => e.code === 13
  );
  await assert.rejects(CatalogQcDecision.collection.deleteOne({ _id: id() }), (e) => e.code === 13);
  await User.collection.insertMany(
    [
      [seller, 'user'],
      [admin, 'admin'],
      [junior, 'user'],
    ].map(([_id, role]) => ({
      _id,
      role,
      username: String(_id),
      isActive: true,
      isSeller: _id === seller,
      isVerified: true,
    }))
  );
  await require('../models/SellerApplication').collection.insertOne({
    userId: seller,
    status: 'approved',
    payoutMethod: { type: 'upi', upiId: 'sample' },
  });
  await require('../models/StoreSettings').collection.insertOne({ sellerId: seller, storeName: 'Local' });
  await Grant.create({ _id: junior, enabled: true, grantedBy: admin });
  await Settings.create({ _id: 'default', hours: { medium: 24, high: 4 }, samplePercent: 100 });
  async function interruptAndRecover(flagId) {
    const inventory = async () => ({
      flag: await Flag.findById(flagId).lean(),
      decisions: await CatalogQcDecision.countDocuments(),
      approved: await CatalogListing.countDocuments(),
      samples: await Sample.countDocuments(),
      notifications: await require('../models/Notification').countDocuments(),
      evidence: await Evidence.countDocuments(),
    });
    const before = await inventory();
    const session = await mongoose.startSession();
    session.startTransaction();
    const edit = await Flag.updateOne({ _id: flagId }, { $set: { status: 'resolved' } }, { session });
    assert.equal(edit.modifiedCount, 1);
    const start = performance.now();
    const stopped = new Promise((resolve) => server.once('exit', resolve));
    assert.equal(server.kill('SIGKILL'), true);
    await stopped;
    server = startDatabase();
    await session.abortTransaction();
    await session.endSession();
    await require('../services/moderationStorage').verifyRole(mongoose.connection, 'runtime');
    assert.deepEqual(await inventory(), before);
    await sweep();
    assert.deepEqual(await inventory(), before);
    console.log('Single-member restart and rollback verified in', Math.round(performance.now() - start), 'ms');
  }
  async function measure() {
    const monitor = new MongoClient(uri('bootstrap'));
    try {
      const { connections, metrics, mem } = await monitor.db('admin').command({ serverStatus: 1 });
      const stats = await monitor.db().command({ dbStats: 1 });
      return {
        connections: connections.current,
        conflicts: metrics.operation.writeConflicts,
        residentMB: mem.resident,
        bytes: stats.dataSize,
        indexBytes: stats.indexSize,
      };
    } finally {
      await monitor.close();
    }
  }
  return { measure, interruptAndRecover };
}
test(
  'physical moderation lifecycle on disposable storage',
  { timeout: process.env.MODERATION_PREVIEW ? 720000 : 180000 },
  async (t) => {
    const { measure, interruptAndRecover } = await isolated(t);
    const p = original(),
      req = request();
    await stage(p, req, true);
    await stage(original(), req, true);
    assert.equal(await Flag.countDocuments(), 1);
    assert.equal(await Product.countDocuments({ status: 'active' }), 0);
    const f = await Flag.findOne();
    const action = async (actor, body, flag = f) =>
      decide(flag.id, actor, { version: (await Flag.findById(flag.id)).__v, ...body });
    const approve = { action: 'approve', confirmed: true };
    await assert.rejects(action(seller, approve), /Reviewer/);
    await assert.rejects(action(junior, approve), /Claim/);
    await action(junior, { action: 'claim' });
    await assert.rejects(action(junior, approve), /evidence/);
    await assert.rejects(action(junior, verify), /Admin/);
    await action(junior, { action: 'request', message: 'Show binding', reasonCode: 'accuracy' });
    await assert.rejects(
      sellerAction(f.id, junior, { action: 'respond', message: 'photo', version: 2 }),
      /unavailable/
    );
    await sellerAction(
      f.id,
      seller,
      { action: 'respond', message: 'Cloth binding', version: 2 },
      {
        mimetype: 'image/png',
        buffer: await require('sharp')({ create: { width: 12, height: 16, channels: 3, background: '#abcdef' } })
          .png()
          .toBuffer(),
      }
    );
    await assert.rejects(action(admin, { ...verify, destinationPincodes: ['400001'] }), /PINs/);
    await assert.rejects(
      action(admin, { ...verify, offers: [{ ...confirmOffer('default'), packPhoto: 7 }] }),
      /gallery/
    );
    await assert.rejects(
      action(admin, { ...verify, checks: { ...checks, origin: 'synthetic_fixture' } }),
      /source/
    );
    await action(admin, verify);
    assert.equal(await Evidence.countDocuments(), 1);
    const version = (await Flag.findById(f.id)).__v;
    const race = await Promise.allSettled([1, 2].map(() => decide(f.id, junior, { version, ...approve })));
    if (race.every((r) => r.status === 'rejected')) throw race[0].reason;
    assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(await CatalogListing.countDocuments(), 1);
    assert.equal(await Sample.countDocuments(), 1);
    const live = await Product.findOne({ status: 'active' }).select('+searchKeywords');
    assert.equal(live.title, p.title);
    const address = { country: 'India', pin: '110001', state: 'Delhi', city: 'Delhi' };
    const binding = await checkout.check(live, null, address, null);
    await assert.rejects(checkout.check(live, null, { ...address, state: 'Goa' }, null));
    await assert.rejects(checkout.check(live, null, { ...address, pin: '110002' }, null));
    await mongoose.connection.transaction(async (session) => {
      await checkout.move(binding.qcOfferId, -1, session);
      await Product.updateOne({ _id: p._id }, { $inc: { 'physical.stock': -1 } }, { session });
    });
    assert.equal((await CatalogOffer.findById(binding.qcOfferId)).stock, 4);
    const edit = await Product.findById(p.id).select('+searchKeywords');
    edit.title = 'Updated Indigo notebook';
    await stage(edit, { ...request(), revision: 1, baseStock: JSON.stringify(stock(edit)) }, false);
    assert.equal((await Product.findById(p.id)).title, p.title);
    const next = await Flag.findOne({ revision: 2 });
    await Flag.updateOne({ _id: next.id }, { $set: { slaDeadline: new Date(0) } });
    await Promise.all([sweep(), sweep()]);
    await assert.rejects(action(junior, approve, next), /unavailable/);
    await action(admin, { action: 'reject', message: 'Wrong title', reasonCode: 'accuracy' }, next);
    await sellerAction(next.id, seller, {
      version: (await Flag.findById(next.id)).__v,
      action: 'appeal',
      message: 'Please reconsider',
    });
    const appeal = await Flag.findOne({ appealOf: next._id });
    const alternate = id();
    await User.collection.insertOne({
      _id: alternate,
      username: String(alternate),
      role: 'admin',
      isActive: true,
      isVerified: true,
    });
    await assert.rejects(action(admin, { ...verify, exception: 'No alternative' }, appeal), /different admin/);
    await User.updateOne({ _id: alternate }, { $set: { isActive: false } });
    await assert.rejects(action(admin, verify, appeal), /reason/);
    await assert.rejects(action(admin, { action: 'reject', exception: 'Only senior' }, appeal), /fresh review/);
    await action(admin, { ...verify, exception: 'Only senior' }, appeal);
    await action(admin, { ...approve, exception: 'Only senior' }, appeal);
    assert.equal((await Flag.findById(next.id)).outcome, 'reject');
    assert.equal((await Product.findById(p.id)).title, edit.title);
    await invalidate(p.id, admin, 'Revoked', appeal.id);
    assert.equal(await Product.countDocuments({ status: 'active' }), 0);
    await Grant.updateOne({ _id: junior }, { enabled: false });
    await assert.rejects(role(junior), /access/);
    assert.equal(await CatalogQcDecision.countDocuments(), 5);
    const http = await require('./moderationHttpFixture')(t, { admin, seller, junior, checks, verify, request });
    const qa = 'moderation/cases/' + f.id + '/qa';
    await http.call(admin, qa, { agrees: true, message: 'Correct outcome' }, 200, true);
    await http.call(admin, qa, { agrees: true, message: 'Repeat' }, 409, true);
    assert.equal((await http.call(admin, 'moderation/settings')).accuracy[0].correct, 1);
    const variantDoc = original();
    variantDoc.title = 'Pair of painted bamboo bookmarks';
    variantDoc.category = ['Handmade and local goods'];
    variantDoc.variantListings = ['Blue', 'Rose', 'White'].map((color, i) => ({
      id: color,
      sku: 'mark-' + i,
      active: i !== 2,
      stock: 5,
      price: 200 + i,
      values: { Color: color },
      images: ['https://example.invalid/' + color],
    }));
    const req2 = request();
    req2.declarations.templateKey = 'bookmark-v1';
    req2.declarations.rows = variantDoc.variantListings.map((v) => ({
      ...req2.declarations.rows[0],
      id: v.id,
      alt: [v.id],
    }));
    await stage(variantDoc, req2, true);
    const variantCase = await Flag.findOne({ productId: variantDoc._id });
    const verifyVariants = { ...verify, variants: ['Blue', 'Rose'], offers: ['Blue', 'Rose'].map(confirmOffer) };
    await assert.rejects(action(admin, { ...verify, variants: ['Blue'] }, variantCase), /every enabled/);
    await action(admin, verifyVariants, variantCase);
    const notifications = require('../models/Notification');
    const committed = await CatalogListing.countDocuments();
    const interrupt = t.mock.method(notifications.prototype, 'save', async () => {
      throw new Error('Notification unavailable');
    });
    await assert.rejects(action(admin, approve, variantCase), /Notification unavailable/);
    interrupt.mock.restore();
    assert.equal(await CatalogListing.countDocuments(), committed);
    assert.equal((await Product.findById(variantDoc.id)).status, 'draft');
    await action(admin, approve, variantCase);
    assert.equal(await CatalogListing.countDocuments(), committed + 2);
    const variantLive = await Product.findById(variantDoc.id);
    const order = await checkout.check(variantLive, 'Rose', address, null);
    const payment = require('../controllers/paymentController');
    http.app.post('/api/test-payment', require('../middleware/auth').protect, (req, res) => {
      req.headers['idempotency-key'] = req.body.key;
      return payment.createPaymentOrder(req, res);
    });
    const purchase = {
      items: [{ productId: variantDoc.id, variantId: 'Rose', qty: 1 }],
      shippingAddress: address,
      key: randomBytes(16).toString('hex'),
    };
    await http.call(admin, 'test-payment', { ...purchase, shippingAddress: { ...address, pin: '110002' } }, 409);
    await assert.rejects(checkout.check(variantLive, 'White', address, null));
    const proposed = await http.call(seller, 'marketplace/seller/products/' + variantDoc.id);
    const editBody = {
      ...req2,
      requestKey: randomBytes(14).toString('hex'),
      revision: 1,
      baseStock: JSON.stringify(proposed.review.baseStock),
      title: 'Hand painted bamboo bookmarks',
      galleryOrder: variantLive.variantListings.map((v) => ({ id: v.id, images: v.images })),
      variantListings: variantLive.variantListings.map((v) => ({
        id: v.id,
        price: v.price,
        stock: v.stock,
        sku: v.sku,
      })),
    };
    await http.call(seller, 'marketplace/seller/products/' + variantDoc.id, editBody, 200, false, 'PUT');
    const revised = await Flag.findOne({ productId: variantDoc.id, revision: 2 });
    await action(admin, verifyVariants, revised);
    const reservation = await http.call(admin, 'test-payment', purchase);
    const retry = await http.call(admin, 'test-payment', purchase);
    assert.ok(retry.reused && reservation.orderId === retry.orderId);
    assert.equal((await CatalogOffer.findById(order.qcOfferId)).stock, 4);
    const reserved = await require('../models/Order').findById(reservation.orderId);
    assert.equal(reserved.items[0].deliveryState, 'Delhi');
    assert.equal(reserved.items[0].qcListingId, order.qcListingId);
    await assert.rejects(action(admin, approve, revised), /Stock/);
    assert.equal((await Product.findById(variantDoc.id)).title, variantDoc.title);
    await action(admin, { action: 'changes', message: 'Confirm current stock', reasonCode: 'accuracy' }, revised);
    const correction = await http.call(seller, 'marketplace/seller/products/' + variantDoc.id);
    assert.equal(correction.review.stockChanged, true);
    assert.equal(correction.product.variantListings[1].stock, 4);
    assert.equal(correction.product.physical.stock, 9);
    await Product.updateOne({ _id: variantDoc.id }, { $set: { qcValidUntil: new Date(0) } });
    assert.equal(await Product.findOne({ _id: variantDoc.id, status: 'active' }), null);
    await http.call(admin, 'test-payment', purchase, 409);
    await sweep();
    assert.equal((await Product.findById(variantDoc.id)).status, 'paused');
    const pending = original();
    pending.title = 'Unbleached cotton notebook';
    pending.physical.sku = 'qa-pending';
    await stage(pending, request(), true);
    const pendingFlag = await Flag.findOne({ productId: pending._id });
    const itemPath = 'moderation/cases/' + pendingFlag.id;
    const grant = async (enabled) =>
      http.call(
        admin,
        'moderation/settings',
        { username: String(junior), enabled },
        200,
        'manage_reviewers',
        'PUT'
      );
    await grant(true);
    assert.equal((await http.call(junior, itemPath)).claimOnly, true);
    await http.call(junior, itemPath + '/claim', { version: 0 });
    await grant(false);
    await http.call(junior, itemPath, null, 403);
    await http.call(junior, itemPath + '/decide', { action: 'reject', version: 1 }, 403, true);
    assert.equal((await Flag.findById(pendingFlag.id)).assignedTo, undefined);
    assert.ok((await http.call(admin, 'moderation/metrics')).operations.length);
    const legacy = original();
    legacy.qcManaged = undefined;
    legacy.status = 'active';
    legacy.title = 'Legacy item';
    await legacy.save();
    const beforeLegacy = await Product.findById(legacy.id).lean();
    const unsupported = original();
    unsupported.category = ['Electronics'];
    unsupported.title = 'Outside the rollout';
    const excluded = request();
    excluded.declarations.templateKey = '';
    await stage(unsupported, excluded, true);
    const outside = await Flag.findOne({ productId: unsupported._id });
    assert.equal(outside.flagType, 'compliance_doc');
    await assert.rejects(action(admin, verify, outside), /category/);
    await action(admin, { action: 'hold', reasonCode: 'category', message: 'Internal rule pending' }, outside);
    assert.equal(
      JSON.stringify(await http.call(seller, 'moderation/seller')).includes('Internal rule pending'),
      false
    );
    await action(
      admin,
      { action: 'changes', reasonCode: 'category', message: 'Please check the category' },
      outside
    );
    const corrected = await Product.findById(outside.productId).select('+searchKeywords');
    corrected.category = ['Books and stationery'];
    await stage(corrected, { ...request(), revision: 1 }, false);
    const resubmitted = await Flag.findOne({ productId: outside.productId, revision: 2 });
    assert.equal(resubmitted.status, 'pending');
    assert.equal(resubmitted.evidenceId, undefined);
    await sweep();
    assert.deepEqual(await Product.findById(legacy.id).lean(), beforeLegacy);
    if (process.env.MODERATION_RECOVERY === 'true') {
      await interruptAndRecover(resubmitted._id);
      assert.equal((await http.call(admin, 'moderation/cases/' + resubmitted.id)).flag.status, 'pending');
    }
    if (process.env.MODERATION_LOAD === 'true') await require('./moderationLoad')(http, admin, measure);
    if (process.env.MODERATION_PREVIEW === 'true') await require('./moderationPreview')(http, admin, seller);
  }
);
