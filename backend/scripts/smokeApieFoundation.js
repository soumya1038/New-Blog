const assert = require('node:assert/strict');
const { test } = require('node:test');
const express = require('express');
const { once } = require('node:events');
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const router = require('../routes/catalogListingRoutes');
const legacyRouter = require('../routes/catalogPilotRoutes');
const models = require('../models/catalogFoundation');
const User = require('../models/User');
const { newIdentity, runCatalogTransaction } = require('../services/catalogFoundationService');
const { compileListing } = require('../services/catalogListingCompiler');
const { currentClaims } = require('../services/catalogClaimService');
const { registerBookmark, activateBookmark, previewActivation, pinnedSchema, fenceActiveSchema } = require('../services/catalogSchemaRegistryService');
const { isCatalogRehearsalUri, requireReplicaSetPrimary, requireCatalogIndexes } = require('../utils/catalogStorage');
const { BOOKMARK, bookmarkPayload, orderedFields, canonicalHash } = require('../utils/catalogSchemaRules');

const asOf = new Date('2026-06-01T00:00:00Z');
const payload = overrides => ({ ...bookmarkPayload, ...overrides });
const schema = overrides => {
  const data = payload(overrides);
  return { categoryKey: BOOKMARK, version: 1, payload: data, payloadHash: canonicalHash(data) };
};
const text = (key, extra) => ({ key, label: key, type: 'text', scope: 'product',
  required: true, minLength: 1, maxLength: 150, ...extra });
const assertion = (field, value, extra) => ({ id: field, field, value, source: 'seller_confirmed', actorRef: 'seller', ...extra });
const compile = (fields, claims, extra) =>
  compileListing({ schema: schema({ fields }), current: true, revision: 3, asOf, claims, ...extra });

test('bookmark seed preserves optional typed specifications and product-only defaults', () => {
  const fields = orderedFields(bookmarkPayload);
  assert.deepEqual(fields.filter(field => field.required).map(field => field.key), ['title', 'description']);
  assert.equal(fields.find(field => field.key === 'lengthMm').max, 500);
  assert.ok(bookmarkPayload.axes.some(axis => axis.key === 'packQuantity'));
  assert.equal(canonicalHash({ b: 2, a: 1 }), canonicalHash({ a: 1, b: 2 }));
  assert.notEqual(canonicalHash({ a: [1, 2] }), canonicalHash({ a: [2, 1] }));
});

test('schema rejects executable operators, invalid scopes, references, values and cycles', () => {
  const a = text('a', { condition: { field: 'b', operator: 'eq', value: 'yes' } });
  const b = text('b');
  const build = (first, second = b) => () => orderedFields(payload({ fields: [first, second] }));
  assert.throws(build(a, { ...b, condition: { field: 'a', operator: 'eq', value: 'yes' } }), /cycle/);
  assert.throws(build(a, { ...b, scope: 'variant' }), /dependency/);
  assert.throws(build(a, { ...b, required: false }), /dependency/);
  assert.throws(build(a, { ...b, type: 'boolean' }), /dependency/);
  assert.throws(build(a, text('c')), /dependency/);
  assert.throws(build({ ...a, condition: { ...a.condition, operator: 'eval' } }), /dependency/);
});

test('compiler distinguishes unresolved, not applicable and applicable while preserving false and zero', () => {
  const imported = { key: 'imported', label: 'Imported', type: 'boolean', scope: 'product', required: true };
  const importer = text('importer', { condition: { field: 'imported', operator: 'eq', value: true } });
  const count = { key: 'count', label: 'Count', type: 'number', scope: 'product', required: true, min: 0, max: 5 };
  const fields = [importer, count, imported];
  const unknown = compile(fields, [assertion('count', 0)]);
  assert.equal(unknown.applicability.find(row => row.field === 'importer').state, 'unresolved');
  assert.equal(unknown.questions[0].field, 'imported');
  assert.ok(unknown.diagnostics.some(row => row.code === 'DEPENDENCY_UNRESOLVED'));
  const local = compile(fields, [assertion('count', 0), assertion('imported', false)]);
  assert.equal(local.applicability.find(row => row.field === 'importer').state, 'not_applicable');
  assert.deepEqual(local.resolvedFacts.map(fact => fact.value), [false, 0]);
  assert.equal(local.eligible, true);
  const foreign = compile(fields, [assertion('count', 0), assertion('imported', true)]);
  assert.equal(foreign.applicability.find(row => row.field === 'importer').state, 'applicable');
  assert.equal(foreign.eligible, false);
  assert.deepEqual(local, compile(fields, [assertion('count', 0), assertion('imported', false)]));
});

test('placeholder and ambiguity diagnostics preserve original assertions and legitimate compounds', () => {
  const fields = [text('material'), text('title')];
  const title = assertion('title', 'Read or Remember Bookmark');
  for (const [value, code] of [['ＵＮＫＮＯＷＮ', 'PLACEHOLDER'], ['un\u200bknown', 'PLACEHOLDER'], ['Paper or wood', 'AMBIGUOUS_VALUE'],
    ['Cotton / silk', 'AMBIGUOUS_VALUE'], ['possibly cotton', 'AMBIGUOUS_VALUE'], [0, 'INVALID_VALUE']]) {
    const result = compile(fields, [title, assertion('material', value)]);
    assert.deepEqual(result.diagnostics.map(row => row.code), [code]);
  }
  for (const material of ['Paper and linen', '50% cotton / 50% polyester']) {
    assert.equal(compile(fields, [title, assertion('material', material)]).eligible, true);
  }
  assert.equal(compile([text('description')], [assertion('description',
    'This bookmark looks handmade, but I am not sure whether it is made of paper.')]).diagnostics[0].code, 'AMBIGUOUS_VALUE');
  const history = [assertion('material', 'Paper'), assertion('material', 'Wood', { id: 'wood' })];
  assert.deepEqual(compile([text('material')], history).diagnostics[0].claimIds, ['material', 'wood']);
  const withdrawn = [...history, assertion('material', undefined, { id: 'withdrawal', supersedes: 'wood', withdrawn: true })];
  assert.equal(compile([text('material')], currentClaims(withdrawn)).eligible, true);
  assert.equal(withdrawn.length, 3);
});

test('required evidence needs a matching, current and accepted document claim', () => {
  const fields = [text('material', { evidenceRequired: true })];
  const inferred = assertion('material', 'Paper', { source: 'inferred' });
  assert.equal(compile(fields, [inferred]).diagnostics[0].code, 'EVIDENCE_REQUIRED');
  assert.equal(compile(fields, [assertion('material', 'Paper')]).eligible, false);
  const claim = assertion('material', 'Paper', { source: 'document_supported', sourceHash: 'hash', sourceVersion: 'v1', evidenceId: 'proof' });
  const metadata = { claimId: claim.id, sourceHash: 'hash', sourceVersion: 'v1', reviewerId: 'reviewer',
    reviewedAt: new Date('2026-01-01Z'), expiresAt: new Date('2027-01-01Z'), status: 'accepted' };
  const assess = (changes, doc = claim) => compile(fields, [doc], { proof: new Map([['proof', { ...metadata, ...changes }]]) });
  const accepted = assess({});
  assert.equal(accepted.eligible, true);
  assert.equal(accepted.snapshot.resolvedFacts[0].provenance[0].review.reviewerId, 'reviewer');
  for (const changes of [{ status: 'pending' }, { status: 'revoked' }, { sourceVersion: 'v0' }, { reviewerId: 'seller' }]) {
    assert.equal(assess(changes).diagnostics[0].code, 'EVIDENCE_REQUIRED');
  }
  assert.equal(assess({ expiresAt: asOf }).diagnostics[0].code, 'EVIDENCE_EXPIRED');
  assert.equal(assess({}, { ...claim, value: 'TBD' }).diagnostics[0].code, 'PLACEHOLDER');
});

test('catalog and policy blockers are independent of field readiness', () => {
  const fields = [text('title')];
  const result = compile(fields, [assertion('title', 'Bookmark')], { current: false, listing: { offers: [] } });
  assert.deepEqual(result.readiness, { resolvedFields: 1, applicableFields: 1 });
  assert.deepEqual(result.diagnostics.map(row => row.code), ['SCHEMA_OUTDATED', 'OFFER_REQUIRED', 'SEARCH_TAGS_REQUIRED', 'PHOTOS_REQUIRED']);
  assert.equal(result.eligible, false);
});

test('generated roles keep claims, compilations and evidence append-only or read-only at runtime', () => {
  const roles = JSON.parse(execFileSync(process.execPath, [join(__dirname, 'provisionCatalogStorage.js'), '--print-roles'],
    { encoding: 'utf8' }));
  const role = name => roles.find(row => row.role === name);
  const actions = (name, model) => role(name).privileges.find(row => row.resource.collection === model.collection.name)?.actions;
  assert.deepEqual(actions('catalogApieRuntime', models.CatalogClaim), ['listIndexes', 'find', 'insert']);
  assert.deepEqual(actions('catalogApieRuntime', models.CatalogCompilation), ['listIndexes', 'find', 'insert']);
  assert.deepEqual(actions('catalogApieRuntime', models.CatalogSchemaVersion), ['listIndexes', 'find']);
  assert.deepEqual(actions('catalogApieRuntime', models.CatalogCheckout), ['listIndexes']);
  assert.deepEqual(actions('catalogPilotRuntime', models.CatalogEvidenceReference), ['find', 'listIndexes']);
  assert.equal(actions('catalogPilotRuntime', models.CatalogClaim), undefined);
});

const uri = process.env.CATALOG_APIE_TEST_URI;
const required = process.env.CATALOG_APIE_REQUIRE_INTEGRATION === 'true';
test('APIE replica-set acceptance: auth, retries, rollback, snapshots and schema races', {
  skip: !uri && !required && 'requires a dedicated empty loopback MongoDB replica set',
  timeout: 120000,
}, async t => {
  assert.ok(isCatalogRehearsalUri(uri), 'CATALOG_APIE_TEST_URI must target the loopback rehearsal database');
  const setupUri = process.env.CATALOG_APIE_TEST_SETUP_URI || uri;
  const governanceUri = process.env.CATALOG_APIE_TEST_GOVERNANCE_URI || uri;
  const runtimeUri = process.env.CATALOG_APIE_TEST_RUNTIME_URI;
  for (const roleUri of [setupUri, governanceUri, ...(runtimeUri ? [runtimeUri] : [])]) {
    assert.ok(isCatalogRehearsalUri(roleUri) && new URL(roleUri).host === new URL(uri).host,
      'Use separate role credentials for the same isolated fixture.');
  }
  const setupOptions = { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 };
  await mongoose.connect(uri, setupOptions);
  t.after(() => mongoose.disconnect());
  const db = mongoose.connection.db;
  await requireReplicaSetPrimary(db);
  assert.equal((await db.listCollections().toArray()).length, 0, 'use a fresh disposable database');
  const cli = (script, env, ...args) => execFileSync(process.execPath, [join(__dirname, script), ...args],
    { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 25000 });
  const provision = () => cli('provisionCatalogStorage.js', { CATALOG_PILOT_SETUP_MONGODB_URI: setupUri }, '--apie');
  const seed = (...args) => cli('seedApieBookmarkSchema.js',
    { CATALOG_APIE_GOVERNANCE_MONGODB_URI: governanceUri, NODE_ENV: 'test' }, ...args);
  cli('provisionCatalogStorage.js', { CATALOG_PILOT_SETUP_MONGODB_URI: setupUri });
  const prior = await new models.CatalogProduct({ ...newIdentity('LKP'), type: 'physical',
    title: 'Existing fixture product', legacyCategory: 'Handmade and local goods' }).save();
  const original = await models.CatalogProduct.findById(prior._id).lean();
  provision();
  provision();
  await requireCatalogIndexes(db, { includeApie: true });
  assert.deepEqual(await models.CatalogProduct.findById(prior._id).lean(), original);
  assert.equal(seed('--register'), seed('--register'));
  assert.equal(JSON.parse(seed('--preview')).affectedDrafts, 0);
  assert.equal(seed('--activate', 'ci-operator'), seed('--activate', 'ci-operator'));
  assert.equal(await models.CatalogSchemaAuditEvent.countDocuments(), 1);
  await assert.rejects(registerBookmark(1, payload({ label: 'Changed label' })), { statusCode: 409 });

  const env = { NODE_ENV: 'test', CATALOG_APIE_ENABLED: 'true', CATALOG_PHYSICAL_PILOT_ENABLED: 'true',
    CATALOG_PILOT_SELLER_SKU_ENFORCED: 'true', JWT_SECRET: 'apie-synthetic-local-signing-key' };
  const restored = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(restored)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const users = [true, true, false].map(isSeller => ({ _id: new mongoose.Types.ObjectId(),
    isSeller, isActive: true, isGuest: false, isVerified: true, authVersion: 0, role: 'user' }));
  await User.collection.insertMany(users);
  const tokens = users.map(user => jwt.sign({ id: String(user._id), authVersion: 0, tokenType: 'access' }, env.JWT_SECRET));
  const app = express();
  app.use(express.json());
  app.use('/v1', router);
  app.use('/legacy', legacyRouter);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const http = async (method, path, body, actor = 0, expected = 200) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json', ...(tokens[actor] && { Authorization: `Bearer ${tokens[actor]}` }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    const data = await response.json();
    if (expected) assert.equal(response.status, expected, JSON.stringify(data));
    return { status: response.status, ...data };
  };
  const schemaPath = `/v1/schemas/${BOOKMARK}/active`;
  await http('GET', schemaPath, null, -1, 401);
  await http('GET', schemaPath, null, 2, 403);
  process.env.NODE_ENV = 'production';
  await http('GET', schemaPath, null, 0, 404);
  process.env.NODE_ENV = 'test';
  assert.equal((await http('GET', schemaPath)).schema.version, 1);
  const create = requestId => http('POST', '/v1/seller/drafts', { categoryKey: BOOKMARK, clientRequestId: requestId });
  const [first, retry] = await Promise.all([create('apie-create-owner-01'), create('apie-create-owner-01')]);
  assert.deepEqual(first.draft, retry.draft);
  const path = `/v1/seller/drafts/${first.draft.id}`;
  const get = () => http('GET', path);
  const edit = (requestId, revision, body, expected = 200) =>
    http('PATCH', path, { clientRequestId: requestId, expectedRevision: revision, ...body }, 0, expected);
  const compileDraft = async (revision, target = path) =>
    (await http('POST', `${target}/compile`, { expectedRevision: revision })).compilation;
  await http('GET', path, null, 1, 404);
  await http('PATCH', path, { clientRequestId: 'apie-cross-seller-01', expectedRevision: 0, claims: [] }, 1, 404);
  await http('POST', `${path}/compile`, { expectedRevision: 0 }, 1, 404);
  await http('POST', `${path}/submit`, { expectedRevision: 0, clientRequestId: 'apie-cross-submit-01',
    snapshotHash: 'a'.repeat(64) }, 1, 404);
  await http('GET', `/legacy/drafts/${first.draft.id}`, null, 0, 404);
  assert.equal((await http('GET', '/legacy/drafts')).page.items.length, 0);
  const incomplete = await compileDraft(0);
  assert.equal(incomplete.eligible, false);
  const blocked = await http('POST', `${path}/submit`, { expectedRevision: 0, clientRequestId: 'apie-blocked-submit',
    snapshotHash: incomplete.snapshotHash }, 0, 409);
  assert.ok(blocked.details.diagnostics.some(row => row.code === 'MISSING_VALUE'));
  const confirm = (field, value) => ({ field, value });
  const initial = { claims: [confirm('title', 'Read or Remember Bookmark'),
    confirm('description', 'A paper bookmark printed in India with a floral design and a matte finish.')] };
  const edit1 = await edit('apie-initial-claims', 0, initial);
  assert.deepEqual((await edit('apie-initial-claims', 0, initial)).draft, edit1.draft);
  await edit('apie-initial-claims', 0, { claims: [] }, 409);
  await edit('apie-invalid-actor', 1, { claims: [{ ...confirm('material', 'Paper'), source: 'document_supported' }] }, 400);
  const concurrent = await Promise.all([
    edit('apie-racing-edit-01', 1, { claims: [confirm('finish', 'Matte')] }, null),
    edit('apie-racing-edit-02', 1, { claims: [confirm('finish', 'Glossy')] }, null),
  ]);
  assert.deepEqual(concurrent.map(row => row.status).sort(), [200, 409]);
  assert.equal((await get()).draft.claims.length, 3);
  const draft = await models.CatalogDraft.findById(first.draft.id).lean();
  const product = await models.CatalogProduct.findById(draft.productId).lean();
  assert.equal(product.title, initial.claims[0].value);
  assert.equal(draft.revision, 2);

  const dimensions = { weightGrams: 20, lengthMm: 180, widthMm: 30, heightMm: 2 };
  const offer = { sellerSku: 'APIE-BOOK-01', sellingPricePaise: 2000, stock: 0, itemMeasurements: dimensions,
    packageMeasurements: dimensions };
  const next = { offer, claims: [confirm('material', 'Paper')] };
  await models.CatalogProduct.collection.updateOne({ _id: draft.productId }, { $unset: { apieManaged: '' } });
  await edit('apie-aborted-write', 2, next, 409);
  assert.equal(await models.CatalogOffer.countDocuments({ productId: draft.productId }), 0);
  assert.equal((await get()).draft.claims.length, 3);
  assert.equal((await get()).draft.revision, 2);
  await models.CatalogProduct.collection.updateOne({ _id: draft.productId }, { $set: { apieManaged: true } });

  const conflict = await edit('apie-conflicting-facts', 2, { claims: [confirm('material', 'Paper'), confirm('material', 'Wood')] });
  const conflictCompiled = await compileDraft(conflict.draft.revision);
  const conflicts = conflictCompiled.diagnostics.find(row => row.code === 'CONFLICT' && row.field === 'material');
  assert.equal(conflicts.claimIds.length, 2);
  assert.equal((await models.CatalogProduct.findById(draft.productId).lean()).categoryAttributes?.material, undefined);
  const wood = (await get()).draft.claims.find(row => row.field === 'material' && row.value === 'Wood');
  const corrected = await edit('apie-withdraw-conflict', conflict.draft.revision, {
    claims: [{ field: 'material', supersedes: wood.id, withdraw: true }],
  });
  assert.ok((await get()).draft.claims.some(row => row.id === wood.id));
  assert.equal((await models.CatalogProduct.findById(draft.productId).lean()).categoryAttributes?.material, 'Paper');

  const photos = [1, 2].map((number) => ({ _id: new mongoose.Types.ObjectId(), draftId: draft._id, sellerId: users[0]._id,
    uploadKey: `apie-fixture-photo-${number}`, mimeType: 'image/png', byteSize: 1,
    sha256: String(number).repeat(64), bytes: Buffer.from([number]) }));
  await models.CatalogPhoto.collection.insertMany(photos);
  const photoIds = photos.map(photo => String(photo._id));
  const declarations = { origin: { countryCode: 'IN', importedStock: false },
    delivery: { dispatchCountryCode: 'IN', scope: 'domestic_only' }, packageContents: { kind: 'single' }, searchKeywords: ['bookmark'] };
  const readyPatch = { offer, ...declarations, photoIds, photoDetails: photoIds.map(photoId => ({ photoId, alt: 'Paper bookmark' })) };
  const readyDraft = await edit('apie-ready-draft-01', corrected.draft.revision, readyPatch);
  const ready = await compileDraft(readyDraft.draft.revision);
  assert.equal(ready.eligible, true, JSON.stringify(ready.diagnostics));
  assert.equal(ready.snapshot.listing.offers[0].stock, 0);
  assert.equal(ready.snapshotHash, (await compileDraft(readyDraft.draft.revision)).snapshotHash);
  const submit = { clientRequestId: 'apie-submit-ready-01', expectedRevision: readyDraft.draft.revision, snapshotHash: ready.snapshotHash };
  await http('POST', `${path}/submit`, { ...submit, snapshotHash: 'a'.repeat(64) }, 0, 409);
  const [submitted, duplicate] = await Promise.all([
    http('POST', `${path}/submit`, submit), http('POST', `${path}/submit`, submit),
  ]);
  assert.deepEqual(submitted.draft, duplicate.draft);
  const mismatchedRetry = await http('POST', `${path}/submit`, { ...submit, snapshotHash: 'a'.repeat(64) }, 0, 409);
  assert.match(mismatchedRetry.message, /different payload/);
  assert.equal(await models.CatalogCompilation.countDocuments(), 1);
  assert.equal(await models.CatalogListing.countDocuments(), 0);
  const persisted = await models.CatalogCompilation.findById(submitted.draft.compilationId).lean();
  assert.deepEqual(persisted.result.snapshot, ready.snapshot);
  assert.equal((await get()).draft.submittedCompilation.snapshotHash, ready.snapshotHash);
  await edit('apie-submitted-edit', submitted.draft.revision, { claims: [confirm('material', 'Wood')] }, 409);

  const races = await create('apie-create-for-race');
  const racingPath = `/v1/seller/drafts/${races.draft.id}`;
  const racingDraft = await models.CatalogDraft.findById(races.draft.id).lean();
  const racingPhotos = photos.map((photo, index) => ({ ...photo, _id: new mongoose.Types.ObjectId(), draftId: racingDraft._id,
    uploadKey: `apie-second-fixture-photo-${index}` }));
  await models.CatalogPhoto.collection.insertMany(racingPhotos);
  const racingIds = racingPhotos.map(photo => String(photo._id));
  const pending = await http('PATCH', racingPath, { clientRequestId: 'apie-race-ready-draft', expectedRevision: 0,
    ...declarations, claims: initial.claims, photoIds: racingIds,
    photoDetails: racingIds.map(photoId => ({ photoId, alt: 'Paper bookmark' })),
    variantAxes: [{ key: 'design', values: ['Floral', 'Plain'] }],
    variantOffers: [{ ...offer, sellerSku: 'APIE-BOOK-02', options: { design: 'Floral' } }],
    variantGalleries: [] },
  );
  const noGallery = await compileDraft(pending.draft.revision, racingPath);
  assert.ok(noGallery.diagnostics.some(row => row.code === 'VARIANT_GALLERY_REQUIRED'));
  const variantKey = noGallery.snapshot.listing.offers[0].key;
  const withGallery = await http('PATCH', racingPath, { clientRequestId: 'apie-race-add-gallery', expectedRevision: pending.draft.revision,
    photoIds: racingIds, photoDetails: racingIds.map(photoId => ({ photoId, alt: 'Paper bookmark', variantKeys: [variantKey] })),
    variantGalleries: [{ variantKey, photoIds: [...racingIds].reverse() }] });
  const racing = await compileDraft(withGallery.draft.revision, racingPath);
  assert.equal(racing.eligible, true, JSON.stringify(racing.diagnostics));
  assert.deepEqual(racing.snapshot.listing.variantGalleries[0].photoIds, [...racingIds].reverse());

  await registerBookmark(2, payload({ label: 'Handmade bookmark updated label' }));
  assert.equal((await previewActivation(2)).affectedDrafts, 1);
  // Establish a pre-activation snapshot and prove a stale writer cannot use it.
  const oldSession = await mongoose.startSession();
  try {
    oldSession.startTransaction({ readConcern: { level: 'snapshot' } });
    const pinned = await pinnedSchema(racingDraft.apieSchemaId, oldSession);
    const oldHead = await models.CatalogSchemaHead.findById(BOOKMARK).session(oldSession).lean();
    assert.equal(String(oldHead.schemaId), String(pinned._id));
    const [activation, attempt] = await Promise.allSettled([
      activateBookmark({ version: 2, expectedVersion: 1, expectedAffectedDrafts: 1, actorRef: 'ci-operator' }),
      http('POST', `${racingPath}/submit`, { clientRequestId: 'apie-submit-schema-race', expectedRevision: withGallery.draft.revision,
        snapshotHash: racing.snapshotHash }, 0, null),
    ]);
    assert.equal(attempt.status, 'fulfilled');
    if (activation.status === 'fulfilled') {
      assert.equal(attempt.value.status, 409);
      assert.equal(await models.CatalogCompilation.countDocuments(), 1);
    } else {
      assert.equal(activation.reason.statusCode, 409);
      assert.equal(attempt.value.status, 200);
      assert.equal(await models.CatalogCompilation.countDocuments(), 2);
      await activateBookmark({ version: 2, expectedVersion: 1, expectedAffectedDrafts: 0, actorRef: 'ci-operator' });
    }
    await assert.rejects(fenceActiveSchema(pinned, oldSession), error =>
      error.code === 112 && error.hasErrorLabel('TransientTransactionError'));
  } finally {
    if (oldSession.inTransaction()) await oldSession.abortTransaction();
    await oldSession.endSession();
  }
  assert.equal((await http('GET', schemaPath)).schema.version, 2);
  const previouslySaved = (await get()).draft.submittedCompilation;
  assert.equal(previouslySaved.schemaVersion, 1);
  assert.equal(previouslySaved.snapshotHash, ready.snapshotHash);
  const draftCount = await models.CatalogDraft.countDocuments();
  process.env.CATALOG_APIE_ENABLED = 'false';
  await http('GET', path, null, 0, 404);
  assert.equal(await models.CatalogDraft.countDocuments(), draftCount);
  await runCatalogTransaction(session => models.CatalogCompilation.findById(submitted.draft.compilationId).session(session).lean())
    .then(stored => assert.equal(canonicalHash(stored.result.snapshot), stored.snapshotHash));

  if (runtimeUri) {
    await mongoose.disconnect();
    await mongoose.connect(runtimeUri, setupOptions);
    process.env.CATALOG_APIE_ENABLED = 'true';
    process.env.CATALOG_PHYSICAL_PILOT_ENABLED = 'false';
    assert.equal((await get()).draft.submittedCompilation.snapshotHash, ready.snapshotHash);
    const restricted = await create('apie-restricted-role-01');
    await http('PATCH', `/v1/seller/drafts/${restricted.draft.id}`, { clientRequestId: 'apie-restricted-claim-01',
      expectedRevision: 0, claims: initial.claims, offer: { ...offer, sellerSku: 'APIE-BOOK-03' } });
    for (const model of [models.CatalogClaim, models.CatalogCompilation, models.CatalogSchemaVersion,
      models.CatalogEvidenceReference, models.CatalogPhoto]) {
      await assert.rejects(model.collection.updateOne({}, { $set: { unauthorized: true } }), { code: 13 });
    }
    await assert.rejects(models.CatalogListing.collection.insertOne({}), { code: 13 });
    t.diagnostic('Verified runtime access against MongoDB with dedicated setup, governance and runtime users.');
    const start = performance.now();
    const peak = await Promise.all(Array.from({ length: 10 }, (_, i) => create(`apie-concurrent-editor-${i}`)));
    assert.equal(new Set(peak.map(row => row.draft.id)).size, 10);
    t.diagnostic(`Ten overlapping synthetic draft creates completed in ${Math.round(performance.now() - start)} ms.`);
  }
});
