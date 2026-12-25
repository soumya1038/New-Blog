const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { join } = require('node:path');
const { after, test } = require('node:test');
after(require('../utils/redisRateLimitStore').closeRedisRateLimitStore);
const { randomBytes } = require('node:crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const models = require('../models/catalogFoundation');
const User = require('../models/User');
const { isCatalogRehearsalUri } = require('../utils/catalogStorage');
const { EVIDENCE_FIELDS } = require('../utils/catalogQcPolicy');
const { checkPhase4Intelligence } = require('./apiePhase4IntelligenceFixture');
const { checkPhase3Governance } = require('./apiePhase3GovernanceFixture');
const { stageApiePhase2Evidence } = require('./apiePhase2EvidenceFixture');

const uri = process.env.CATALOG_APIE_TEST_URI;
const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGP8YG7DAAZMEIqBgQEAGeYBZyHVxXMAAAAASUVORK5CYII=', 'base64');
const photo2 = Buffer.from('UklGRjgAAABXRUJQVlA4ICwAAADwAQCdASoDAAIAAUAmJaACdLoB+AAF9AAA/vFNr/xDPR6l4f/zBK/INyoAAA==', 'base64');

const photo3 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAARSURBVBhXY1iqpfUfhBlgDABE1gfhtGwtiwAAAABJRU5ErkJggg==', 'base64');
const photo4 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAAQSURBVBhXY2Bg+P8fgqEMAD/SB/nX2+9yAAAAAElFTkSuQmCC', 'base64');

test('APIE workspace reviews one immutable submission and isolates private Listings', {
  skip: !uri && process.env.CATALOG_APIE_REQUIRE_INTEGRATION !== 'true' && 'requires a fresh loopback replica set',
  timeout: 150000,
}, async t => {
  const setup = process.env.CATALOG_APIE_TEST_SETUP_URI || uri;
  const governance = process.env.CATALOG_APIE_TEST_GOVERNANCE_URI || uri;
  const operator = process.env.CATALOG_APIE_TEST_SKU_URI || uri;
  const runtime = process.env.CATALOG_APIE_TEST_RUNTIME_URI || uri;
  assert.ok([uri, setup, governance, operator, runtime].every(value =>
    isCatalogRehearsalUri(value) && new URL(value).host === new URL(uri).host));
  const root = await new mongoose.mongo.MongoClient(uri).connect();
  t.after(() => root.close());
  const fixture = root.db();
  assert.equal((await fixture.listCollections().toArray()).length, 0);
  const cli = (name, env, ...args) => execFileSync(process.execPath, [join(__dirname, name), ...args],
    { env: { ...process.env, ...env, NODE_ENV: 'test', CATALOG_APIE_ENABLED: 'false', CATALOG_PHYSICAL_PILOT_ENABLED: 'false' }, timeout: 15000 });
  cli('provisionCatalogStorage.js', { CATALOG_PILOT_SETUP_MONGODB_URI: setup }, '--apie');
  cli('seedApieBookmarkSchema.js', { CATALOG_APIE_GOVERNANCE_MONGODB_URI: governance }, '--register');
  cli('seedApieBookmarkSchema.js', { CATALOG_APIE_GOVERNANCE_MONGODB_URI: governance }, '--activate', 'workspace-fixture');
  cli('reconcileApieSellerSkus.js', { CATALOG_APIE_SKU_MONGODB_URI: operator }, '--certify', 'workspace-fixture');
  const accounts = Object.fromEntries(Object.entries({ seller: ['user', true], other: ['user', true], reviewer: ['admin', false],
    dual: ['admin', true] }).map(([name, [role, isSeller]]) => [name, {
    _id: new mongoose.Types.ObjectId(), username: `apie-fixture-${name}`, role, isSeller, isVerified: true, isActive: true,
    isGuest: false, authVersion: 0,
  }]));
  await fixture.collection(User.collection.name).insertMany(Object.values(accounts));
  const flags = { NODE_ENV: 'test', CATALOG_APIE_ENABLED: 'true', CATALOG_PHYSICAL_PILOT_ENABLED: 'true',
    CATALOG_PILOT_SELLER_SKU_ENFORCED: 'true', JWT_SECRET: randomBytes(32).toString('hex') };
  const prior = Object.fromEntries(Object.keys(flags).map(key => [key, process.env[key]]));
  Object.assign(process.env, flags);
  t.after(() => {
    for (const [key, value] of Object.entries(prior)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  });
  await mongoose.connect(runtime, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 });
  t.after(() => mongoose.disconnect());
  const server = express().use(express.json()).use('/v1', require('../routes/catalogListingRoutes'))
    .use('/legacy', require('../routes/catalogPilotRoutes')).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const call = async (actor, method, path, body) => {
    const token = actor && jwt.sign({ id: String(accounts[actor]._id), tokenType: 'access', authVersion: 0 }, flags.JWT_SECRET);
    const form = body instanceof FormData;
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, signal: AbortSignal.timeout(10000),
      headers: { Connection:'close', ...(token && { Authorization: `Bearer ${token}` }), ...(!form && { 'Content-Type': 'application/json' }) },
      body: form ? body : JSON.stringify(body),
    });
    const type = response.headers.get('content-type') || '';
    return { status: response.status, cache: response.headers.get('cache-control'),
      ...(type.startsWith('image/') ? { image: Buffer.from(await response.arrayBuffer()) } : await response.json()) };
  };
  let index = 0;
  const requestId = () => `apie-workspace-test-${++index}`;
  const create = actor => call(actor, 'POST', '/v1/seller/drafts', { categoryKey: 'handmade-bookmark', clientRequestId: requestId() });
  const created = await create('dual');
  assert.equal(created.status, 200, JSON.stringify(created));
  const id = created.draft.id;
  const seller = 'dual';
  const path = `/v1/seller/drafts/${id}`;
  const review = `/v1/admin/reviews/${id}`;
  const edit = (rev, body) => call(seller, 'PATCH', path, { expectedRevision: rev, clientRequestId: requestId(), ...body });
  const read = () => call(seller, 'GET', path);
  const compile = revision => call(seller, 'POST', `${path}/compile`, { expectedRevision: revision });
  const upload = async (bytes, key = requestId(), type = 'image/png') => {
    const body = new FormData();
    body.append('clientRequestId', key);
    body.append('expectedRevision', '0');
    body.append('photo', new Blob([bytes], { type }), 'fixture-photo');
    return call(seller, 'POST', `${path}/photos`, body);
  };
  assert.equal((await call('other', 'GET', path)).status, 404);
  assert.equal((await call('other', 'GET', '/v1/admin/availability')).status, 403);
  assert.equal((await call(seller, 'GET', '/v1/seller/drafts')).page.items[0].id, id);
  const submissions = () => call(seller, 'GET', '/v1/seller/drafts?submissionsOnly=true');
  assert.ok(!(await submissions()).page.items.some(item => item.id === id));
  const firstKey = requestId();
  const first = await upload(photo, firstKey);
  const second = await upload(photo2, requestId(), 'image/webp');
  assert.equal(first.status, 200, JSON.stringify(first));
  assert.equal(second.status, 200, JSON.stringify(second));
  const third = await upload(photo3);
  const fourth = await upload(photo4);
  assert.equal(third.status, 200, JSON.stringify(third));
  assert.equal(fourth.status, 200, JSON.stringify(fourth));
  assert.deepEqual((await upload(photo, firstKey)).photo, first.photo);
  assert.equal((await call('other', 'GET', `${path}/photos/${first.photo.id}`)).status, 404);
  assert.equal((await call(seller, 'GET', `${path}/photos`)).photos.length, 4);
  const dims = { weightGrams: 10, lengthMm: 150, widthMm: 25, heightMm: 2 };
  const terms = (sku, packQuantity) => ({ sellerSku: sku, stock: packQuantity === 1 ? 0 : 8,
    sellingPricePaise: packQuantity === 1 ? 12990 : 28955, returnWindowDays: packQuantity === 1 ? 7 : 14,
    floorPricePaise: 7500, options: { packQuantity }, itemMeasurements: dims, packageMeasurements: dims });
  const edited = await edit(0, {
    claims: [{ field: 'title', value: 'Hand-painted paper bookmark' },
      { field: 'description', value: 'A sturdy bookmark with blue botanical artwork painted on handmade Indian paper.' }],
    variantAxes: [{ key: 'packQuantity', values: [1, 3, 5] }],
    variantOffers: [terms('AP2-ONE', 1), terms('AP2-FIVE', 5)],
    origin: { countryCode: 'IN', importedStock: false }, delivery: { dispatchCountryCode: 'IN', scope: 'domestic_only' },
    packageContents: { kind: 'single' }, searchKeywords: ['bookmark'],
  });
  assert.equal(edited.status, 200, JSON.stringify(edited));
  assert.equal((await edit(0, { searchKeywords: ['stale edit'] })).status, 409);
  assert.deepEqual((await read()).draft.listing.searchKeywords, ['bookmark']);
  const offerKeys = (await read()).draft.listing.offers.map(row => row.key);
  assert.equal(offerKeys.length, 2);
  const photoIds = [first, second, third, fourth].map(row => row.photo.id);
  const variantGalleries = [{ variantKey: offerKeys[0], photoIds: [third.photo.id, first.photo.id] },
    { variantKey: offerKeys[1], photoIds: [fourth.photo.id, second.photo.id] }];
  const gallery = await edit(edited.draft.revision, {
    photoIds,
    photoDetails: photoIds.map((photoId, index) => ({ photoId, alt: 'Photo ' + (index + 1), variantKeys: [offerKeys[index % 2]] })),
    variantGalleries,
  });
  assert.equal(gallery.status, 200, JSON.stringify(gallery));
  const submit = async revision => {
    const built = await compile(revision);
    assert.equal(built.compilation?.eligible, true, JSON.stringify(built));
    const body = { expectedRevision: revision, snapshotHash: built.compilation.snapshotHash, clientRequestId: requestId() };
    const result = await call(seller, 'POST', `${path}/submit`, body);
    assert.equal(result.status, 200, JSON.stringify(result));
    assert.deepEqual((await call(seller, 'POST', `${path}/submit`, body)).draft, result.draft);
    return { revision: result.draft.revision, hash: body.snapshotHash };
  };
  const submitted = await submit(gallery.draft.revision);
  assert.equal((await submissions()).page.items.find(item => item.id === id)?.status, 'submitted');
  assert.equal((await call('other', 'GET', review)).status, 403);
  assert.equal((await call('reviewer', 'GET', `${review}/photos/${first.photo.id}`)).status, 200);
  const decision = (outcome, submission, fields = {}) => ({
    expectedRevision: submission.revision, snapshotHash: submission.hash, clientRequestId: requestId(), outcome, ...fields,
  });
  const reject = decision('rejected', submitted, { reason: 'Please state the pack quantity in the description.' });
  assert.equal((await call(seller, 'POST', review, reject)).status, 403);
  assert.equal((await call('reviewer', 'POST', review,
    decision('approved', submitted, { evidence: {}, compliance: 'not_applicable' }))).status, 400);
  const rejected = await call('reviewer', 'POST', review, reject);
  assert.equal(rejected.status, 200);
  assert.equal((await submissions()).page.items.find(item => item.id === id)?.status, 'rejected');
  assert.deepEqual((await call('reviewer', 'POST', review, reject)).draft, rejected.draft);
  const readRejected = (await read()).draft;
  assert.equal(readRejected.reviewHistory[0].reason, reject.reason);
  assert.equal(readRejected.submittedCompilation.snapshotHash, submitted.hash);
  const reopened = await call(seller, 'POST', `${path}/reopen`, { expectedRevision: rejected.draft.revision, clientRequestId: requestId() });
  assert.equal(reopened.status, 200);
  assert.ok(!(await submissions()).page.items.some(item => item.id === id));
  const description = readRejected.claims.find(row => row.field === 'description');
  const corrected = await edit(reopened.draft.revision, { claims: [{ field: 'description', supersedes: description.id,
    value: 'A hand-painted paper bookmark available as one bookmark or a pack of five matching bookmarks.' }] });
  const current = await submit(corrected.draft.revision);
  assert.notEqual(current.hash, submitted.hash);
  assert.equal((await call('reviewer', 'POST', review, decision('rejected', submitted, { reason: 'Stale' }))).status, 409);
  assert.equal(await stageApiePhase2Evidence(fixture, uri, id), 6);
  const view = (await call('reviewer', 'GET', review)).review;
  assert.equal(view.evidence.length, 6);
  assert.equal(view.submittedRevision, current.revision);
  assert.deepEqual(view.compiled.snapshot.listing.variantGalleries, variantGalleries);
  assert.deepEqual(view.compiled.snapshot.listing.offers.map(row => [row.returnWindowDays, row.stock, row.floorPricePaise]), [[7, 0, 7500], [14, 8, 7500]]);
  const evidence = Object.fromEntries(Object.entries(EVIDENCE_FIELDS).map(([field, kind]) =>
    [field, view.evidence.find(row => row.kind === kind).id]));
  const approved = decision('approved', current, { evidence, compliance: 'not_applicable' });
  const offers = fixture.collection(models.CatalogOffer.collection.name);
  const offerId = view.compiled.snapshot.listing.offers[0].offerId;
  await offers.updateOne({ _id: offerId }, { $inc: { stock: 1 } });
  assert.equal((await call('reviewer', 'POST', review, approved)).status, 409);
  await offers.updateOne({ _id: offerId }, { $inc: { stock: -1 } });
  const [win, retry] = await Promise.all([call('reviewer', 'POST', review, approved), call('reviewer', 'POST', review, approved)]);
  assert.equal(win.status, 200, JSON.stringify(win));
  assert.equal((await submissions()).page.items.find(item => item.id === id)?.status, 'approved');
  assert.deepEqual(win.draft, retry.draft);
  assert.equal(await fixture.collection(models.CatalogListing.collection.name).countDocuments({ 'approval.source': 'apie_private' }), 2);
  const audits = await fixture.collection(models.CatalogQcDecision.collection.name)
    .find({ subjectId: new mongoose.Types.ObjectId(id) }).sort({ revision: 1 }).toArray();
  assert.deepEqual(audits.map(row => [row.outcome, row.apieSnapshotHash]),
    [['rejected', submitted.hash], ['approved', current.hash]]);
  assert.equal(audits[1].checks.length, 4);
  assert.equal(audits[1].variantOffers.length, 2);
  assert.equal(await fixture.collection(models.CatalogCompilation.collection.name).countDocuments({ draftId: new mongoose.Types.ObjectId(id) }), 2);
  const privatePath = `${path}/preview`;
  const result = await call(seller, 'GET', privatePath);
  assert.equal(result.status, 200);
  assert.equal(result.cache, 'private, no-store');
  assert.equal(result.preview.snapshotHash, current.hash);
  assert.equal(result.preview.offers.length, 2);
  assert.ok(result.preview.offers.every(row => row.photos.length === 2 && !row.sellerSku && row.floorPricePaise === undefined));
  assert.deepEqual(result.preview.offers.map(row => row.photos.map(photo => photo.id)), variantGalleries.map(row => row.photoIds));
  assert.deepEqual(result.preview.offers.map(row => row.returnWindowDays), [7, 14]);
  assert.equal((await call('other', 'GET', privatePath)).status, 404);
  assert.equal((await call(null, 'GET', privatePath)).status, 401);
  assert.equal((await call('reviewer', 'GET', `${review}/preview`)).status, 200);
  assert.equal((await call(seller, 'GET', `${privatePath}/photos/${first.photo.id}`)).status, 200);
  assert.equal((await call('other', 'GET', `${privatePath}/photos/${first.photo.id}`)).status, 404);
  assert.equal((await call('other', 'GET', `/legacy/buyer-preview/${result.preview.offers[0].listingId}`)).status, 404);
  await checkPhase3Governance({ t, fixture, uri, governance, cli, call, requestId, photo, photo2, privatePath, seller });
  await checkPhase4Intelligence({ t, fixture, call, requestId, seller, firstPhoto: first.photo.id, photo, photo2 });
  process.env.NODE_ENV = 'production';
  assert.equal((await call(seller, 'POST', path + '/intelligence', {})).status, 404);
  assert.equal((await call('reviewer', 'GET', `${review}/preview`)).status, 404);
});
