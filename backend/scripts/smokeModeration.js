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
  ModerationEvent: Audit,
} = require('../models/marketplaceModeration');
const { provision } = require('./provisionModeration');
const { stage, stock } = require('../services/moderationListing');
const { decide, sellerAction, role, sweep, invalidate } = require('../services/moderationService');
const { closeRegistrar } = require('../services/moderationEvidence');
const checkout = require('../services/moderationCheckout');
const id = () => new mongoose.Types.ObjectId();
const seller = id(),
  secondSeller = id(),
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
  process.env.OFFER_CAMPAIGNS_ENABLED = 'false';
  process.env.COMMISSION_RATE = '0';
  process.env.RAZORPAYX_AUTO_PAYOUTS = 'false';
  if (process.env.CAMPAIGN_LOAD === 'true') process.env.COUPON_VALIDATE_RATE_LIMIT_MAX = '1000';
  process.env.RAZORPAY_FEE_RATE = '2.36';
  process.env.PLATFORM_TRANSACTION_FEE = '0';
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
  const rolePlans = atlasRoles('moderation_test', 'test', { developmentSimulation: true });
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
    require('../models/Coupon'),
    require('../models/CouponHold'),
    require('../models/PriceChangeRequest'),
    require('../models/SellerEarning'),
    require('../models/Payout'),
    require('../models/OrderReturn'),
    require('../models/FinancialEvent'),
    ...Object.values(require('../models/OfferReconciliation')),
    ...Object.values(require('../models/OfferCampaign')),
  ];
  for (const model of hostModels) await model.createCollection();
  await mongoose.connection.db.createCollection('counters');
  await require('../models/Order').createIndexes();
  await require('../models/Coupon').createIndexes();
  await require('../models/CouponHold').createIndexes();
  await require('../models/PriceChangeRequest').createIndexes();
  const applicationId = id();
  await require('./provisionOperationsIndexes').provisionSimulation(mongoose.connection.db, true);
  await mongoose.connection.db.collection('adPreviewSellers').insertOne({
    _id: seller, applicationId, attemptNumber: 1, kycVerified: true, gstVerified: true,
    validUntil: new Date(Date.now() + 3600000), paused: false, trustScore: 85, availablePaise: 10000,
  });
  await require('../models/SellerEarning').createIndexes();
  await require('../models/FinancialEvent').createIndexes();
  for (const model of Object.values(require('../models/OfferReconciliation'))) await model.createIndexes();
  for (const model of Object.values(require('../models/OfferCampaign'))) await model.createIndexes();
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
      [secondSeller, 'user'],
      [admin, 'admin'],
      [junior, 'user'],
    ].map(([_id, role]) => ({
      _id,
      role,
      username: String(_id),
      isActive: true,
      isSeller: _id === seller || _id === secondSeller,
      isVerified: true,
    }))
  );
  await require('../models/SellerApplication').collection.insertOne({
    _id: applicationId,
    attemptNumber: 1,
    userId: seller,
    status: 'approved',
    payoutMethod: { type: 'upi', upiId: 'sample' },
  });
  await require('../models/StoreSettings').collection.insertOne({ sellerId: seller, storeName: 'Local' });
  await Grant.create({ _id: junior, enabled: true, grantedBy: admin });
  await Settings.create({ _id: 'default', hours: { medium: 24, high: 4 }, samplePercent: 100 });
  async function restartReplica() {
    const stopped = new Promise(resolve => server.once('exit', resolve));
    assert.equal(server.kill('SIGKILL'), true);
    await stopped;
    server = startDatabase();
  }
  async function interruptAndRecover(flagId) {
    const inventory = async () => ({
      flag: await Flag.findById(flagId).lean(),
      decisions: await CatalogQcDecision.countDocuments(),
      approved: await CatalogListing.countDocuments(),
      samples: await Sample.countDocuments(),
      notifications: await require('../models/Notification').countDocuments(),
      evidence: await Evidence.countDocuments(),
      audit: await Audit.find({ flagId }).sort({ _id: 1 }).lean(),
    });
    const before = await inventory();
    const session = await mongoose.startSession();
    session.startTransaction();
    const edit = await Flag.updateOne({ _id: flagId }, { $set: { status: 'resolved' } }, { session });
    assert.equal(edit.modifiedCount, 1);
    const start = performance.now();
    await restartReplica();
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
  return { measure, interruptAndRecover, restartReplica };
}
test(
  'physical moderation lifecycle on disposable storage',
  { timeout: process.env.MODERATION_PREVIEW ? 720000 : 180000 },
  async (t) => {
    const { measure, interruptAndRecover, restartReplica } = await isolated(t);
    t.mock.method(require('../jobs/queueService'), 'enqueueEmailJob', async () => {});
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
    const address = { country: 'India', pin: '110001', state: 'Delhi', city: 'Delhi',
      name: 'Test Buyer', phone: '9999900000', addressLine1: '1 Sample Lane' };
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
      floor: 180,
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
    const estimate = pin => http.call(seller, 'marketplace/' + variantDoc.id +
      '/delivery-estimate?variantId=Rose&pincode=' + pin);
    const covered = (await estimate('110001')).estimate;
    assert.equal(covered.serviceability, 'eligible');
    assert.equal(covered.deliverable, null);
    const outsideCoverage = (await estimate('700019')).estimate;
    assert.equal(outsideCoverage.serviceability, 'unavailable');
    assert.equal(outsideCoverage.deliverable, false);
    const payment = require('../controllers/paymentController');
    http.app.use('/api/coupons', require('../routes/couponRoutes'));
    await require('./sellerWorkflowFixture')({ http, seller, admin, junior, product: variantLive });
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
    const terms = { code: 'DELHI20', usageLimit: 1, applicableProducts: [variantDoc.id], states: ['Delhi'],
      discountType: 'flat', discountValue: 20, validUntil: new Date(Date.now() + 3600000).toISOString() };
    await http.call(seller, 'coupons', { ...terms, code: 'TOODEEP', discountValue: 21 }, 409);
    await http.call(seller, 'coupons', terms, 201);
    const quote = await http.call(admin, 'coupons/validate', {
      codes: [terms.code], cartItems: purchase.items, shippingAddress: address,
    });
    assert.equal(quote.discount, 20);
    assert.ok(!JSON.stringify(quote).includes('floor'));
    const holdBody = { codes: [terms.code], cartItems: purchase.items, shippingAddress: address };
    const early = await http.call(junior, 'coupons/hold', holdBody);
    await require('../models/CouponHold').updateOne({ _id: junior }, { $set: { expiresAt: new Date(0) } });
    const held = await http.call(admin, 'coupons/hold', holdBody);
    await http.call(junior, 'test-payment', { ...purchase, couponHoldId: early.holdId,
      couponQuote: early.couponQuote, couponCodes: [terms.code] }, 409);
    assert.ok(Date.parse(held.expiresAt) - Date.parse(held.serverNow) <= 300000);
    assert.ok(Date.parse(held.expiresAt) - Date.parse(held.serverNow) > 290000);
    const refreshed = await http.call(admin, 'coupons/hold', holdBody);
    assert.equal(refreshed.expiresAt, held.expiresAt);
    assert.equal(refreshed.holdId, held.holdId);
    await http.call(junior, 'coupons/hold', holdBody, 409);
    purchase.couponHoldId = held.holdId;
    purchase.couponCodes = [terms.code];
    purchase.couponQuote = quote.couponQuote;
    await assert.rejects(checkout.check(variantLive, 'White', address, null));
    const event = {
      requestId: require('node:crypto').randomUUID(), name: 'Delhi book week', kind: 'percent', value: 2000, minimumBasisPoints: 500, commissionBasisPoints: 100,
      priority: 2, states: ['Delhi'], startsAt: new Date(Date.now() + 3600000), endsAt: new Date(Date.now() + 7200000),
    };
    await http.call(seller, 'coupons/admin/events', event, 403);
    const created = await http.call(admin, 'coupons/admin/events', event, 201);
    assert.equal((await http.call(admin, 'coupons/admin/events', event, 201)).event._id, created.event._id);
    await http.call(admin, 'coupons/admin/events', { ...event, value: 3000 }, 409);
    // A burst must never share private floors or consent across sellers or pages.
    const [offers, other, nextProducts, nextEvents] = await Promise.all([
      http.call(seller, 'coupons/invitations'),
      http.call(secondSeller, 'coupons/invitations'),
      http.call(seller, 'coupons/invitations?productPage=2'),
      http.call(seller, 'coupons/invitations?page=2'),
      http.call(junior, 'coupons/invitations', undefined, 403),
    ]);
    assert.deepEqual(other.offers, []);
    assert.deepEqual(other.accepted, []);
    assert.equal(offers.events.length, 1);
    assert.equal(offers.productPage, 1);
    assert.equal(offers.billingEnabled, false);
    await http.call(seller, 'coupons/invitations?page=0', undefined, 400);
    assert.deepEqual(nextProducts.offers, []);
    assert.deepEqual(nextEvents.events, []);
    const choice = offers.offers.find(row => row.variantId === 'Rose');
    assert.ok(choice);
    const join = { eventId: created.event._id, revision: 1, offerId: choice.offerId, approval: choice.approval, accept: true };
    // A price drift must invalidate the old invitation as well as the ad target.
    const changeRose = price => Product.updateOne({ _id: variantDoc.id, 'variantListings.id': 'Rose' },
      { $set: { 'variantListings.$.price': price } });
    await changeRose(202);
    assert.equal((await http.call(seller, 'coupons/invitations')).offers.some(o => o.offerId === choice.offerId), false);
    await http.call(seller, 'coupons/participation/quote', join, 409);
    await http.call(seller, 'coupons/participation', join, 409);
    await changeRose(201);
    await http.call(seller, 'coupons/participation', { ...join, revision: 2 }, 409);
    await http.call(seller, 'coupons/participation', join);
    await http.call(seller, 'coupons/participation', join);
    assert.equal((await http.call(seller, 'coupons/invitations')).accepted.length, 1);
    await changeRose(202);
    await http.call(seller, 'coupons/participation', { ...join, accept: false });
    await changeRose(201);
    assert.equal((await http.call(seller, 'coupons/invitations')).accepted.length, 0);
    await http.call(seller, 'coupons/participation', join);
    const editEvent = 'coupons/admin/events/' + created.event._id;
    await http.call(admin, editEvent, { ...event, revision: 1, value: 2500 }, 200, false, 'PUT');
    assert.equal((await http.call(seller, 'coupons/invitations')).accepted.length, 0);
    await http.call(admin, editEvent, { revision: 1, end: true }, 409, false, 'PUT');
    await http.call(admin, editEvent, { revision: 2, end: true }, 200, false, 'PUT');
    assert.equal((await http.call(seller, 'coupons/invitations')).events.length, 0);
    process.env.OFFER_CAMPAIGNS_ENABLED = 'true';
    const sale = { ...event, billable: true, startsAt: new Date(Date.now() - 10000).toISOString(),
      requestId: require('node:crypto').randomUUID(), commissionBasisPoints: 1000 };
    const liveEvent = (await http.call(admin, 'coupons/admin/events', sale, 201)).event;
    const accept = { ...join, eventId: liveEvent._id, billable: true };
    const preview = await http.call(seller, 'coupons/participation/quote', { ...accept, price: 1 });
    assert.deepEqual(preview.estimate, { eligible: true, merchandisePaise: 18000, eventDiscountPaise: 2100,
      commissionPaise: 210, platformPaise: 0, gatewayPaise: 425, netPaise: 17365 });
    await http.call(seller, 'coupons/participation/quote', { ...accept, revision: 99 }, 409);
    await http.call(seller, 'coupons/participation', { ...accept, billable: false }, 409);
    await http.call(seller, 'coupons/participation', accept);
    // Even an accepted rehearsal invitation cannot change a disabled quote.
    process.env.OFFER_CAMPAIGNS_ENABLED = 'false';
    const disabledQuote = await http.call(admin, 'coupons/quote', {
      cartItems: purchase.items, shippingAddress: address, eventDiscount: 200, billable: true,
    });
    assert.equal(disabledQuote.breakdown.eventDiscount, undefined);
    assert.equal(disabledQuote.breakdown.total, 201);
    process.env.OFFER_CAMPAIGNS_ENABLED = 'true';
    try {
      process.env.NODE_ENV = 'production';
      assert.equal(require('../services/offerCampaignPricing').enabled(), false);
    } finally {
      process.env.NODE_ENV = 'test';
    }
    await http.call(seller, 'coupons', { ...terms, code: 'LOCKED' }, 409);
    await http.call(seller, 'coupons/participation', { ...accept, accept: false }, 409);
    const instant = await http.call(admin, 'coupons/quote', {
      cartItems: purchase.items, shippingAddress: address,
    });
    assert.equal(instant.breakdown.eventDiscount, 21);
    assert.equal(instant.lines[0].eventDiscountPaise, 2100);
    assert.equal(instant.lines[0].eventName, sale.name);
    assert.ok(!/floor|commission|approval/i.test(JSON.stringify(instant)));
    if (process.env.CAMPAIGN_LOAD === 'true') {
      for (const count of [4, 40, 400]) {
        const before = await measure();
        const cpu = process.cpuUsage();
        const start = performance.now();
        const times = await Promise.all(Array.from({ length: count }, async (_, index) => {
          const due = 12000 * index / count;
          await delay(due);
          const response = await http.call(admin, 'coupons/quote', { cartItems: purchase.items, shippingAddress: address });
          assert.equal(response.breakdown.eventDiscount, 21);
          return performance.now() - start - due;
        }));
        const used = process.cpuUsage(cpu);
        const after = await measure();
        console.log(JSON.stringify({ campaignQuotes: count, elapsedMs: Math.round(performance.now() - start),
          p95Ms: Math.ceil(times.sort((a, b) => a - b)[Math.ceil(count * 0.95) - 1]),
          cpuMs: Math.round((used.user + used.system) / 1000), rssMiB: Math.round(process.memoryUsage().rss / 1048576),
          conflicts: after.conflicts - before.conflicts, dbMiB: after.residentMB, connections: after.connections }));
      }
    }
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
    await assert.rejects(action(admin, approve, revised), /campaign/i);
    await http.call(admin, 'test-payment', purchase, 409);
    await http.call(junior, 'test-payment', { items: purchase.items, shippingAddress: address,
      key: randomBytes(16).toString('hex'), eventDiscount: 200 }, 409);
    const refreshedHold = await http.call(admin, 'coupons/hold', { ...holdBody, holdId: held.holdId });
    assert.equal(refreshedHold.expiresAt, held.expiresAt);
    assert.equal(refreshedHold.breakdown.couponDiscount, 20);
    assert.equal(refreshedHold.breakdown.eventDiscount, 1);
    purchase.couponQuote = refreshedHold.couponQuote;
    purchase.couponHoldId = refreshedHold.holdId;
    purchase.eventDiscount = 190;
    purchase.commissionBasisPoints = 0;
    const reservation = await http.call(admin, 'test-payment', purchase);
    assert.equal(reservation.amount, 18000);
    assert.equal(reservation.breakdown.eventDiscount, 1);
    const retry = await http.call(admin, 'test-payment', purchase);
    assert.equal(reservation.couponExpiresAt, held.expiresAt);
    assert.equal(retry.couponExpiresAt, held.expiresAt);
    assert.ok(retry.reused && reservation.orderId === retry.orderId);
    assert.equal((await CatalogOffer.findById(order.qcOfferId)).stock, 4);
    const reserved = await require('../models/Order').findById(reservation.orderId);
    assert.equal(reserved.items[0].deliveryState, 'Delhi');
    assert.equal(reserved.items[0].couponDiscountMinor, 2000);
    assert.equal(reserved.items[0].eventDiscountMinor, 100);
    assert.equal(reserved.items[0].chargedMinor, 18000);
    assert.equal(retry.breakdown.eventDiscount, 1);
    assert.equal(reserved.sellerPricing, undefined);
    const receipt = await require('../models/Order').findById(reservation.orderId).select('+sellerPricing');
    assert.equal(receipt.sellerPricing[0].event.commissionPaise, 10);
    assert.equal(receipt.sellerPricing[0].event.eventId, liveEvent._id);
    assert.equal(reserved.items[0].qcListingId, order.qcListingId);
    await assert.rejects(action(admin, approve, revised), /Stock/);
    assert.equal((await Product.findById(variantDoc.id)).title, variantDoc.title);
    await action(admin, { action: 'changes', message: 'Confirm current stock', reasonCode: 'accuracy' }, revised);
    const correction = await http.call(seller, 'marketplace/seller/products/' + variantDoc.id);
    assert.equal(correction.review.stockChanged, true);
    assert.equal(correction.product.variantListings[1].stock, 4);
    assert.equal(correction.product.physical.stock, 9);
    const blue = offers.offers.find(row => row.variantId === 'Blue');
    const blueBuy = { items: [{ productId: variantDoc.id, variantId: 'Blue', qty: 2 }],
      shippingAddress: address, key: randomBytes(16).toString('hex') };
    const blueQuote = () => http.call(junior, 'coupons/quote', { cartItems: blueBuy.items, shippingAddress: address });
    assert.equal((await blueQuote()).breakdown.eventDiscount, undefined);
    for (const [name, commissionBasisPoints, states] of [
      ['Wrong region', 0, ['Goa']], ['Higher fee', 2000, []], ['Blue offer', 1000, ['Delhi']],
    ]) {
      const next = await http.call(admin, 'coupons/admin/events', { ...sale, requestId: require('node:crypto').randomUUID(),
        name, states, commissionBasisPoints, minimumBasisPoints: 100, value: 703, kind: 'amount' }, 201);
      await http.call(seller, 'coupons/participation', { ...accept, eventId: next.event._id,
        offerId: blue.offerId, approval: blue.approval });
    }
    process.env.COMMISSION_RATE = '3';
    const bluePrice = await blueQuote();
    assert.equal(bluePrice.lines[0].eventName, 'Blue offer');
    assert.equal(bluePrice.breakdown.eventDiscount, 14.06);
    assert.equal(bluePrice.breakdown.platformFee, 11.58);
    const blueReservation = await http.call(junior, 'test-payment', { ...blueBuy, couponQuote: bluePrice.couponQuote });
    assert.equal(blueReservation.amount, 39752);
    process.env.COMMISSION_RATE = '0';
    await Product.updateOne({ _id: variantDoc.id }, { $set: { qcValidUntil: new Date(0) } });
    assert.equal(await Product.findOne({ _id: variantDoc.id, status: 'active' }), null);
    await http.call(admin, 'test-payment', purchase, 409);
    await http.call(admin, 'coupons/admin/events/' + liveEvent._id, { revision: 1, end: true }, 200, false, 'PUT');
    const earnings = require('../controllers/earningsController');
    const { protect, sellerAuth } = require('../middleware/auth');
    http.app.post('/api/test-verify', protect, payment.verifyPayment);
    http.app.get('/api/test-earnings', sellerAuth, earnings.getMyEarnings);
    t.mock.method(require('../jobs/queueService'), 'enqueueMarketplaceJob', async () => {});
    const confirm = (paymentId, purchase = reservation) => ({
      orderId: purchase.orderId, razorpay_payment_id: paymentId, razorpay_order_id: purchase.razorpayOrderId,
      razorpay_signature: require('node:crypto').createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
        .update(purchase.razorpayOrderId + '|' + paymentId).digest('hex'),
    });
    await http.call(admin, 'test-verify', confirm('pay_wrong'), 400);
    assert.equal((await http.call(seller, 'test-earnings')).total, 0);
    await http.call(admin, 'test-verify', confirm('pay_right'));
    await http.call(admin, 'test-verify', confirm('pay_right'));
    http.app.get('/api/test-stats', sellerAuth, require('../controllers/sellerController').getSellerStats);
    const stats = (await http.call(seller, 'test-stats')).stats;
    assert.equal(stats.totalRevenue, 180);
    assert.deepEqual(Object.values(stats.revenueByDay), [180]);
    const statement = await http.call(seller, 'test-earnings');
    assert.equal(statement.total, 1);
    assert.equal(statement.earnings[0].grossAmount, 180);
    assert.equal(statement.earnings[0].gatewayFee, 4.25);
    assert.equal(statement.earnings[0].eventCommission, 0.10);
    assert.equal(statement.earnings[0].netAmount, 175.65);
    assert.equal(statement.summary.totalFees, 4.35);
    assert.equal(statement.summary.totalEventCommission, 0.10);
    await Promise.all([1, 2].map(() => http.call(junior, 'test-verify', confirm('pay_blue', blueReservation))));
    const bothPaid = await http.call(seller, 'test-earnings');
    assert.equal(bothPaid.total, 2);
    const second = bothPaid.earnings.find(row => row.orderId._id === blueReservation.orderId);
    assert.deepEqual([second.grossAmount, second.platformFee, second.gatewayFee, second.eventCommission,
      second.netAmount], [385.94, 11.58, 9.11, 1.41, 363.84]);
    http.app.post('/api/test-cancel/:id', protect, require('../controllers/orderController').cancelOrder);
    const cancelled = await http.call(junior, 'test-cancel/' + blueReservation.orderId, {});
    assert.equal(cancelled.order.sellerPricing, undefined);
    assert.equal(cancelled.order.items[0].qcApproval, undefined);
    assert.equal(cancelled.order.items[0].qcOfferId, undefined);
    assert.equal(cancelled.order.items[0].chargedMinor, 38594);
    await http.call(junior, 'test-cancel/' + blueReservation.orderId, {}, 400);
    assert.deepEqual(http.refunds, [{ id: 'pay_blue', amount: 39752 }]);
    const blueStatus = async () => (await require('../models/Order').findById(blueReservation.orderId))
      .payment.cancellationRefundStatus;
    assert.equal(await blueStatus(), 'pending');
    process.env.RAZORPAY_WEBHOOK_SECRET = randomBytes(32).toString('hex');
    const notifyRefund = async amount => {
      const body = Buffer.from(JSON.stringify({ event: 'refund.processed', payload: { refund: { entity: {
        id: 'refund_test_1', order_id: blueReservation.razorpayOrderId, payment_id: 'pay_blue',
        status: 'processed', currency: 'INR', amount,
      } } } }));
      const signature = require('node:crypto').createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
        .update(body).digest('hex');
      const response = { status(n) { this.code = n; return this; }, json(data) { this.data = data; } };
      await payment.razorpayWebhook({ body, headers: { 'x-razorpay-signature': signature } }, response);
      if (response.code === 503) return 503;
      assert.equal(response.data.success, true);
      return 200;
    };
    await notifyRefund(39751);
    assert.equal(await blueStatus(), 'pending');
    const confirmed = await Promise.all([notifyRefund(39752), notifyRefund(39752)]);
    assert.ok(confirmed.includes(200));
    assert.equal(await notifyRefund(39752), 200);
    assert.equal(await blueStatus(), 'confirmed');
    const foreign = await require('../models/SellerEarning').create({ sellerId: seller, orderId: id(),
      grossAmount: 100, netAmount: 100, currency: 'USD', status: 'available' });
    const afterCancel = await http.call(seller, 'test-earnings');
    assert.equal(afterCancel.summary.available, 0);
    assert.equal(afterCancel.earnings.find(row => row.orderId?._id === reservation.orderId).totalFees, 4.35);
    assert.equal(afterCancel.summary.totalNet, 175.65);
    assert.equal(afterCancel.summary.totalEventCommission, 0.10);
    // Advance only the isolated fixture's payout hold. Automatic transfers are off.
    await require('../models/SellerEarning').updateOne({ orderId: reservation.orderId },
      { $set: { status: 'available', holdUntil: new Date(0), availableAt: new Date(0) } });
    http.app.post('/api/test-payout', sellerAuth, earnings.requestPayout);
    // A concurrent change after reading the batch must leave no orphaned payout.
    const ledger = require('../models/SellerEarning');
    await ledger.updateOne({ orderId: reservation.orderId }, { $set: { netAmount: 175.66 } });
    await http.call(seller, 'test-payout', {}, 409);
    await ledger.updateOne({ orderId: reservation.orderId }, { $set: { netAmount: 175.65 } });
    const claim = t.mock.method(ledger, 'updateMany', () => ({
      maxTimeMS: async () => ({ modifiedCount: 0 }),
    }));
    await http.call(seller, 'test-payout', {}, 409);
    claim.mock.restore();
    assert.equal(await require('../models/Payout').countDocuments({ sellerId: seller }), 0);
    const payout = await http.call(seller, 'test-payout', {});
    assert.equal(payout.payout.amount, 175.65);
    assert.equal(payout.payout.status, 'queued');
    assert.equal(payout.payoutBatch.count, 1);
    assert.equal((await require('../models/SellerEarning').findById(foreign._id)).status, 'available');
    await http.call(seller, 'test-payout', {}, 400);
    http.app.use('/api/test-seller', require('../routes/earningsRoutes'));
    const paidPath = 'test-seller/admin/payouts/' + payout.payout._id + '/mark-paid';
    const settle = (reference, status = 200) => http.call(admin, paidPath, { reference, amount: 1 },
      status, 'admin_mark_payout_paid', 'PATCH');
    await http.call(seller, paidPath, { reference: 'test' }, 403, false, 'PATCH');
    const Payout = require('../models/Payout');
    await Payout.updateOne({ _id: payout.payout._id }, { $set: { amount: 175.66 } });
    await settle('test-settled', 409);
    assert.equal((await Payout.findById(payout.payout._id)).status, 'queued');
    assert.equal((await ledger.findOne({ orderId: reservation.orderId })).status, 'processing');
    await Payout.updateOne({ _id: payout.payout._id }, { $set: { amount: 175.65 } });
    const settled = await Promise.all([settle('test-settled'), settle('test-settled')]);
    assert.equal(settled.filter(r => r.reused).length, 1);
    assert.ok(settled.every(r => r.payout.status === 'processed' && r.payout.amount === 175.65));
    assert.equal((await ledger.findOne({ orderId: reservation.orderId })).status, 'paid_out');
    assert.equal((await http.call(seller, 'test-earnings')).summary.paidOut, 175.65);
    await settle('different-reference', 409);
    await require('./smokeFinanceReview')(t, { http, admin, seller, junior, restartReplica, payoutId: payout.payout._id,
      orderId: reservation.orderId, cancelledId: blueReservation.orderId });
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
    legacy.physical.sku = 'legacy-paper';
    await legacy.save();
    const beforeLegacy = await Product.findById(legacy.id).lean();
    const unsupported = original();
    unsupported.category = ['Other'];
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
    const legacyPath = 'moderation/seller/legacy/' + legacy.id;
    await http.call(null, legacyPath, null, 401);
    await http.call(admin, legacyPath, null, 403);
    const initial = await http.call(seller, legacyPath);
    assert.deepEqual(initial.blockers, []);
    assert.equal(initial.product.price, legacy.price);
    assert.deepEqual(initial.product.images, [...legacy.images]);
    const submission = (state) => {
      const { requestKey, declarations } = request();
      return { confirmed: true, version: state.version, revision: state.revision, requestKey, declarations };
    };
    const firstReview = submission(initial);
    await http.call(seller, legacyPath, { ...firstReview, price: 1 }, 400);
    await http.call(seller, legacyPath, { ...firstReview, version: 'old' }, 409);
    await http.call(seller, legacyPath, firstReview);
    const queued = await http.call(seller, legacyPath);
    assert.ok(queued.blockers.includes('in_review'));
    assert.equal(queued.product, undefined);
    assert.ok((await http.call(seller, legacyPath, firstReview)).replay);
    await http.call(seller, legacyPath, submission(initial), 409);
    assert.equal(await Flag.countDocuments({ productId: legacy._id }), 1);
    assert.deepEqual(await Product.findById(legacy.id).lean(), beforeLegacy);
    const reviewPath = async () => 'moderation/cases/' + (await http.call(admin,
      'moderation/cases?q=' + legacy.id)).items[0]._id + '/decide';
    const pendingReview = await reviewPath();
    await http.call(admin, pendingReview, { ...approve, version: 0 }, 409, true);
    await http.call(admin, pendingReview, { ...verify, version: 0 }, 200, true);
    await Product.updateOne({ _id: legacy._id }, { $set: { price: 199 } });
    await http.call(admin, pendingReview, { ...approve, version: 1 }, 409, true);
    assert.equal((await Product.findById(legacy.id)).qcManaged, undefined);
    await http.call(admin, pendingReview, { action: 'changes', version: 1, reasonCode: 'price',
      message: 'Submit the current price.' }, 200, true);
    await http.call(seller, legacyPath, submission(await http.call(seller, legacyPath)));
    const correctedPath = await reviewPath();
    await http.call(admin, correctedPath, { ...verify, version: 0 }, 200, true);
    await http.call(admin, correctedPath, { ...approve, version: 1 }, 200, true);
    const promoted = await Product.findById(legacy.id);
    assert.equal(promoted.qcManaged, true);
    assert.equal(promoted.price, 199);
    assert.equal(promoted.status, 'active');
    assert.equal(await Product.countDocuments({ slug: legacy.slug }), 1);
    const approvedBinding = await checkout.check(promoted, null, address, null);
    assert.equal((await CatalogOffer.findById(approvedBinding.qcOfferId)).sellingPricePaise, 19900);
    assert.ok((await http.call(seller, legacyPath, firstReview)).replay);
    console.log('PASS legacy QC, stale price rollback, same-product approval and checkout');
    process.env.OFFER_CAMPAIGNS_ENABLED = 'false';
    await require('./smokeMarketplaceCategories')({ seller, admin, original, request, http, verify, action, approve, address });
    // A second listing must not take the seller's published SKU, even
    // through a case-only change. The failed approval must be atomic.
    const duplicate = original();
    duplicate.title = 'Another ruled notebook';
    duplicate.physical.sku = 'LEGACY-PAPER';
    await stage(duplicate, request(), true);
    const collision = await Flag.findOne({ productId: duplicate._id });
    await action(admin, verify, collision);
    const snapshot = async () => ({
      decisions: await CatalogQcDecision.countDocuments(),
      listings: await CatalogListing.countDocuments(),
      offers: await CatalogOffer.countDocuments(),
      audit: await Audit.find({ flagId: collision._id }).sort({ _id: 1 }).lean(),
      review: await Flag.findById(collision._id).lean(),
      notices: await require('../models/Notification').countDocuments(),
    });
    const prior = await snapshot();
    assert.ok(prior.audit.length >= 2);
    await assert.rejects(action(admin, approve, collision), require('../utils/catalogSellerSku').isSellerSkuConflict);
    assert.deepEqual(await snapshot(), prior);
    assert.equal(await Product.countDocuments({ _id: duplicate._id, status: 'active' }), 0);
    assert.equal((await checkout.check(promoted, null, address, null)).qcOfferId, approvedBinding.qcOfferId);
    console.log('PASS duplicate seller SKU keeps original Offer, review, audit, notices and publication intact');
    if (process.env.MODERATION_RECOVERY === 'true') {
      await interruptAndRecover(resubmitted._id);
      assert.equal((await http.call(admin, 'moderation/cases/' + resubmitted.id)).flag.status, 'pending');
    }
    if (process.env.MODERATION_LOAD === 'true') await require('./moderationLoad')(http, admin, measure);
    if (process.env.MODERATION_PREVIEW === 'true') await require('./moderationPreview')(http, admin, seller);
  }
);
