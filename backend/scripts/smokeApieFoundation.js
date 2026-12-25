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
const { compileListing, packCompilation, compilationBytes, COMPILATION_BODY_BUDGET } = require('../services/catalogListingCompiler');
const { validateCategoryAttributes } = require('../utils/catalogCategoryAttributes');
const { currentClaims } = require('../services/catalogClaimService');
const { registerBookmark, activateSchema, previewActivation, pinnedSchema, fenceActiveSchema } = require('../services/catalogSchemaRegistryService');
const { isCatalogRehearsalUri, requireReplicaSetPrimary, requireCatalogIndexes } = require('../utils/catalogStorage');
const { BOOKMARK, bookmarkPayload, orderedFields, canonicalHash } = require('../utils/catalogSchemaRules');
const { dropOneCommitAcknowledgement } = require('./apieTestCommitProxy');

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

test('pinned Description boundary counts trimmed multiline values without changing reason codes', () => {
  const fields = bookmarkPayload.fields.filter(field => field.key === 'description');
  const short = 'A handmade paper bookmark with a botanical print.';
  assert.equal(short.length, 49);
  const blocked = compile(fields, [assertion('description', ' ' + short + ' ')]);
  assert.equal(blocked.diagnostics.find(item => item.field === 'description').code, 'INVALID_VALUE');
  assert.equal(blocked.resolvedFacts.length, 0);
  const accepted = compile(fields, [assertion('description', short.slice(0, 16) + '\n' + short.slice(16))]);
  assert.equal(accepted.resolvedFacts[0].value.length, 50);
  assert.equal(accepted.eligible, true);
  assert.equal(compile(fields, [assertion('description', 'TBD')]).diagnostics[0].code, 'PLACEHOLDER');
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

const unresolvedMandatoryText = ['To be confirmed by the maker', 'To be provided later.', 'Awaiting verification',
  'To be determined after the product details are available.', 'Details pending confirmation', 'ＵＮＫＮＯＷＮ'];
const reportedMandatoryText = ['To be confirmed by the artisan', 'The description is still pending confirmation from the maker'];
const textRuleCases = [
  {
    rule: 'exact placeholders',
    reject: ['[N/A]', 'T.B.D.', 'un\u200Bknown', '  ＵＮＫＮＯＷＮ？！ '],
    retain: ['Unknown Gardens is the name of this pressed-flower paper bookmark.'],
  },
  {
    rule: 'pending confirmation',
    reject: [...reportedMandatoryText, 'Listing title: awaiting verification.', 'The title hasn’t been confirmed by our proof reader.',
      'Product details have yet to be finalized.', 'The maker has not yet confirmed the description.',
      'The title still needs to be confirmed by the seller.', 'We’re still waiting for confirmation of the listing description.',
      'Title pending', 'The maker is yet to confirm the product description.'],
    retain: ['Awaiting Confirmation: A Personalised Bookmark for Book Lovers',
      'The words “to be confirmed by the artisan” are printed on the reverse.\nThe stock is matte paper.'],
  },
  {
    rule: 'unavailable information',
    reject: ['The product information isn’t available yet.', 'Listing details are currently unavailable.',
      'The description is missing.', 'The details have not been provided.', 'The description hasn’t been written yet.'],
    retain: ['This bookmark is not available in blue. The crimson version uses recycled paper.'],
  },
  {
    rule: 'future information',
    reject: ['We will supply the details later.', 'The listing description will be provided before publication.',
      'More information to follow.', 'Description: coming soon.',
      'The maker will add the product details after the specifications are ready.',
      'We’ll send the product description when ready.'],
    retain: ['Write Now or Later is the lettering on this bookmark, handmade by the maker.',
      'The maker will provide a cotton pouch with each bookmark.\nEvery bookmark is hand-cut.'],
  },
];

const mandatoryTextFields = orderedFields(bookmarkPayload).filter(field => field.required && field.type === 'text');

const checkTextCases = (t, cases) => {
  const mismatches = [];
  let total = 0;
  for (const field of mandatoryTextFields) {
    for (const { rule, reject, retain } of cases) {
      for (const value of reject) {
        total++;
        const result = compile([field], [assertion(field.key, value)]);
        if (result.eligible || result.resolvedFacts.length || result.diagnostics[0]?.code !== 'PLACEHOLDER') {
          mismatches.push({ field: field.key, rule, value, expected: 'PLACEHOLDER', diagnostics: result.diagnostics.map(row => row.code) });
        }
      }
      for (const value of retain) {
        total++;
        const result = compile([field], [assertion(field.key, value)]);
        if (!result.eligible || result.resolvedFacts[0]?.value !== value) {
          mismatches.push({ field: field.key, rule, value, expected: 'resolved', diagnostics: result.diagnostics.map(row => row.code) });
        }
      }
    }
  }
  t.diagnostic(`${total - mismatches.length}/${total} field cases matched expected outcomes.`);
  assert.deepEqual(mismatches, []);
};

test('all mandatory bookmark text rejects whole-field placeholders without rejecting prose', () => {
  const fields = orderedFields(bookmarkPayload).filter(field => field.required && field.type === 'text');
  for (const field of fields) {
    for (const value of unresolvedMandatoryText) {
      const result = compile([field], [assertion(field.key, value)]);
      assert.equal(result.eligible, false, `${field.key}: ${value}`);
      assert.deepEqual(result.resolvedFacts, []);
      assert.equal(result.diagnostics[0].code, 'PLACEHOLDER');
    }
    const prose = field.key === 'title' ? 'Read or Remember Bookmark' :
      'A paper bookmark with “Awaiting Verification” printed on one side.\nThe matte reverse is blank.';
    assert.equal(compile([field], [assertion(field.key, prose)]).resolvedFacts[0].value, prose);
  }
});

test('mandatory text rule matrix covers unresolved wording and legitimate overlapping prose', t => checkTextCases(t, textRuleCases));

test('mandatory text generated matrix covers subjects, predicates, casing and Unicode whitespace', t => {
  const subjects = ['', 'The description is ', 'Product details are ', 'Listing title: '];
  const predicates = ['awaiting verification', 'currently unavailable', 'to be supplied later'];
  const reject = subjects.flatMap(subject => predicates.flatMap(predicate => {
    const sentence = subject + predicate;
    return [sentence, ` \t${sentence.toUpperCase().replaceAll(' ', '\u00a0')}?! `];
  }));
  checkTextCases(t, [{ rule: 'generated unresolved statements', reject, retain: [] }]);
});

test('separate mandatory text challenge set checks unseen wording and overlapping product prose', t => {
  checkTextCases(t, [{
    rule: 'held-out challenge',
    reject: ['Title — pending final approval.', 'These specifications are yet to be determined.',
      'The listing description remains unavailable until the product details are known.',
      'The information will not be available until the details are confirmed.',
      'I will upload the product description once the details are confirmed.', '  (ＴＢＤ)  '],
    retain: ['The maker has not used plastic in this bookmark. It is made from linen and paper.',
      'Pending Confirmation is the name printed on the ribbon of this handmade bookmark.',
      'Coming Soon: A Paper Bookmark for Your Unfinished Books',
      'The title Not Ready is stamped on the front.\nThe reverse is blank recycled paper.'],
  }]);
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
  assert.equal(assess({ revoked: true }).diagnostics[0].code, 'EVIDENCE_REVOKED');
  assert.equal(assess({ expiresAt: asOf }).diagnostics[0].code, 'EVIDENCE_EXPIRED');
  assert.equal(assess({}, { ...claim, value: 'TBD' }).diagnostics[0].code, 'PLACEHOLDER');
});

test('bookmark compiler shares host structured validation and preserves prose and provenance', () => {
  const fields = orderedFields(bookmarkPayload);
  const claims = [assertion('title', 'Read or Remember Bookmark'),
    assertion('description', 'A handmade bookmark with a floral design and matte finish.\nMade from paper in India.')];
  for (const [value, code] of [['To be confirmed by the maker', 'PLACEHOLDER'], ['Paper\nCard', 'INVALID_VALUE']]) {
    const result = compile(fields, [...claims, assertion('material', value)]);
    assert.equal(result.eligible, false);
    assert.equal(result.diagnostics.find(row => row.field === 'material')?.code, code);
    assert.ok(!result.resolvedFacts.some(row => row.field === 'material'));
  }
  assert.throws(() => validateCategoryAttributes('handmade and local goods', { material: 'Paper\nCard' }, 'bookmark-v1'),
    { field: 'specification:material' });
  const compound = 'Paper and linen';
  assert.deepEqual(validateCategoryAttributes('handmade and local goods', { material: compound }, 'bookmark-v1'), { material: compound });
  const result = compile(fields, [...claims, assertion('material', compound), assertion('lengthMm', 150)]);
  assert.equal(result.eligible, true);
  assert.equal(result.resolvedFacts.find(row => row.field === 'description').value, claims[1].value);
  assert.equal(result.resolvedFacts.find(row => row.field === 'material').provenance[0].value, compound);
});

test('compilation stores provenance once and rejects the historical oversized shape', t => {
  const { BSON } = mongoose.mongo;
  const material = '文'.repeat(6000);
  const claims = [assertion('title', 'The Handmade Bookmark'), ...Array.from({ length: 511 }, (_, i) =>
    assertion('description', material, { id: String(i), sourceHash: canonicalHash(material) }))];
  const result = compile(bookmarkPayload.fields, claims);
  const legacyBytes = BSON.calculateObjectSize({ result });
  assert.ok(legacyBytes > 16 * 1024 * 1024);
  assert.equal(result.eligible, false);
  assert.equal(result.diagnostics.find(row => row.code === 'COMPILATION_TOO_LARGE').limitBytes, COMPILATION_BODY_BUDGET);
  const packed = packCompilation(result);
  assert.equal(packed.resolvedFacts, undefined);
  assert.equal(packed.snapshot.resolvedFacts.find(row => row.field === 'description').provenance.length, 511);
  assert.equal(canonicalHash(packed.snapshot), packed.snapshotHash);
  t.diagnostic(`Historical duplicated shape: ${legacyBytes} bytes; compact shape: ${compilationBytes(result)} bytes; both exceed the APIE budget.`);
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
  assert.deepEqual(actions('catalogApieRuntime', models.CatalogSchemaHead), ['listIndexes', 'find']);
  assert.deepEqual(actions('catalogApieRuntime', models.CatalogSchemaFence), ['listIndexes', 'find', 'update']);
  assert.deepEqual(actions('catalogApieRuntime', models.CatalogSchemaAuditEvent), ['listIndexes', 'find']);
  // The isolated checkout rehearsal can reserve and release, but only a cart
  // selection may be removed. Approval evidence remains read-only.
  assert.deepEqual(actions('catalogApieRuntime', models.CatalogCheckout), ['listIndexes', 'find', 'insert', 'update']);
  assert.deepEqual(actions('catalogApieRuntime', models.CatalogCartSelection), ['listIndexes', 'find', 'insert', 'update', 'remove']);
  assert.deepEqual(actions('catalogApieRuntime', models.CatalogEvidenceReference), ['listIndexes', 'find']);
  assert.deepEqual(actions('catalogApieRuntime', models.CatalogListing), ['listIndexes', 'find', 'insert']);
  assert.deepEqual(actions('catalogApieRuntime', models.CatalogQcDecision), ['listIndexes', 'find', 'insert']);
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
  const skuUri = process.env.CATALOG_APIE_TEST_SKU_URI || uri;
  const runtimeUri = process.env.CATALOG_APIE_TEST_RUNTIME_URI;
  for (const roleUri of [setupUri, governanceUri, skuUri, ...(runtimeUri ? [runtimeUri] : [])]) {
    assert.ok(isCatalogRehearsalUri(roleUri) && new URL(roleUri).host === new URL(uri).host,
      'Use separate role credentials for the same isolated fixture.');
  }
  const setupOptions = { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000,
    appName: 'apie-acceptance', monitorCommands: true };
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
  const certify = () => cli('reconcileApieSellerSkus.js', { CATALOG_APIE_SKU_MONGODB_URI: skuUri, NODE_ENV: 'test',
    CATALOG_APIE_ENABLED: 'false', CATALOG_PHYSICAL_PILOT_ENABLED: 'false' }, '--certify', 'ci-sku-operator');
  assert.equal(seed('--register'), seed('--register'));
  assert.equal(JSON.parse(seed('--preview')).affectedDrafts, 0);
  const active = seed('--activate', 'ci-operator');
  const originalHead = await models.CatalogSchemaHead.findById(BOOKMARK).lean();
  // Rehearse an existing Phase 1 pointer with no standalone fence.
  await models.CatalogSchemaFence.collection.deleteOne({ _id: BOOKMARK });
  assert.equal(active, seed('--activate', 'ci-operator'));
  assert.equal(active, seed('--activate', 'ci-operator'));
  assert.deepEqual(await models.CatalogSchemaHead.findById(BOOKMARK).lean(), originalHead);
  assert.ok(await models.CatalogSchemaFence.findById(BOOKMARK).lean());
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
  await http('GET', schemaPath, null, 0, 503);
  assert.deepEqual(JSON.parse(certify()), { mode: 'certify', scanned: 0, invalid: 0 });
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
  const unfinished = await edit('apie-unresolved-material', corrected.draft.revision,
    { ...readyPatch, claims: [confirm('material', 'To be confirmed by the maker')] });
  let rejectedRevision = unfinished.draft.revision;
  for (const [key, value, code] of [['unresolved', 'To be confirmed by the maker', 'PLACEHOLDER'],
    ['multiline', 'Paper\nCard', 'INVALID_VALUE'], ['placeholder', 'ＵＮＫＮＯＷＮ', 'PLACEHOLDER']]) {
    if (key !== 'unresolved') {
      const previous = (await get()).draft.claims.filter(row => row.field === 'material').at(-1);
      rejectedRevision = (await edit(`apie-fact-${key}-edit`, rejectedRevision, {
        claims: [{ field: 'material', value, supersedes: previous.id }],
      })).draft.revision;
    }
    const invalid = await compileDraft(rejectedRevision);
    assert.equal(invalid.eligible, false);
    assert.ok(invalid.diagnostics.some(row => row.field === 'material' && row.code === code));
    assert.equal((await models.CatalogProduct.findById(draft.productId).lean()).categoryAttributes?.material, undefined);
    assert.equal((await get()).draft.claims.filter(row => row.field === 'material').at(-1).value, value);
    const denial = await http('POST', `${path}/submit`, { expectedRevision: rejectedRevision,
      clientRequestId: `apie-fact-${key}-submit`, snapshotHash: invalid.snapshotHash }, 0, 409);
    assert.ok(denial.details.diagnostics.some(row => row.code === code));
  }
  for (const field of ['title', 'description']) {
    const httpCases = [...unresolvedMandatoryText, ...reportedMandatoryText,
      textRuleCases[2].reject[0], textRuleCases[3].reject[0]];
    for (const [index, value] of httpCases.entries()) {
      const previous = (await get()).draft.claims.filter(row => row.field === field).at(-1);
      const moved = await edit(`apie-${field}-pending-${index}`, rejectedRevision, {
        claims: [{ field, value, supersedes: previous.id }],
      });
      rejectedRevision = moved.draft.revision;
      const invalid = await compileDraft(rejectedRevision);
      assert.ok(invalid.diagnostics.some(row => row.field === field && row.code === 'PLACEHOLDER'), `${field}: ${value}`);
      assert.ok(!invalid.resolvedFacts.some(row => row.field === field));
      assert.equal((await models.CatalogProduct.findById(draft.productId).lean())[field], undefined);
      const preserved = (await get()).draft.claims.filter(row => row.field === field).at(-1);
      assert.equal(preserved.value, value);
      assert.equal(preserved.sourceHash, canonicalHash(value));
      assert.equal(preserved.supersedes, previous.id);
      const denied = await http('POST', `${path}/submit`, { expectedRevision: rejectedRevision,
        clientRequestId: `apie-${field}-denied-${index}`, snapshotHash: invalid.snapshotHash }, 0, 409);
      assert.ok(denied.details.diagnostics.some(row => row.field === field && row.code === 'PLACEHOLDER'));
    }
  }
  assert.equal(await models.CatalogCompilation.countDocuments(), 0);
  const currentFacts = (await get()).draft.claims;
  const lastMaterial = currentFacts.filter(row => row.field === 'material').at(-1);
  const firstPaper = currentFacts.find(row => row.field === 'material' && row.value === 'Paper');
  const lastTitle = currentFacts.filter(row => row.field === 'title').at(-1);
  const lastDescription = currentFacts.filter(row => row.field === 'description').at(-1);
  const readyDraft = await edit('apie-ready-draft-01', rejectedRevision, { claims: [
    { field: 'material', supersedes: firstPaper.id, withdraw: true },
    { field: 'material', supersedes: lastMaterial.id, value: 'Paper and linen' },
    { field: 'title', supersedes: lastTitle.id, value: initial.claims[0].value },
    { field: 'description', supersedes: lastDescription.id, value: `${initial.claims[1].value}\nMade in India.` },
  ] });
  const ready = await compileDraft(readyDraft.draft.revision);
  assert.equal(ready.eligible, true, JSON.stringify(ready.diagnostics));
  assert.equal(ready.resolvedFacts.find(row => row.field === 'material').value, 'Paper and linen');
  assert.match(ready.resolvedFacts.find(row => row.field === 'description').value, /\nMade in India/);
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
  assert.equal(persisted.result.resolvedFacts, undefined);
  assert.deepEqual(persisted.result.snapshot, ready.snapshot);
  assert.equal((await get()).draft.submittedCompilation.snapshotHash, ready.snapshotHash);
  await models.CatalogCompilation.collection.updateOne({ _id: persisted._id }, { $set: { result: ready } });
  assert.deepEqual((await get()).draft.submittedCompilation, ready);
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
  const impact = await previewActivation(2);
  assert.equal(impact.affectedDrafts, 1);
  // Establish a pre-activation snapshot and prove a stale writer cannot use it.
  const oldSession = await mongoose.startSession();
  try {
    oldSession.startTransaction({ readConcern: { level: 'snapshot' } });
    const pinned = await pinnedSchema(racingDraft.apieSchemaId, oldSession);
    const oldHead = await models.CatalogSchemaHead.findById(BOOKMARK).session(oldSession).lean();
    assert.equal(String(oldHead.schemaId), String(pinned._id));
    const [activation, attempt] = await Promise.allSettled([
      activateSchema({ categoryKey: BOOKMARK, version: 2, expectedVersion: 1, impactHash: impact.impactHash, actorRef: 'ci-operator' }),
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
      const updatedImpact = await previewActivation(2);
      assert.equal(updatedImpact.affectedDrafts, 0);
      assert.equal(updatedImpact.affectedSubmissions, impact.affectedSubmissions + 1);
      await activateSchema({ categoryKey: BOOKMARK, version: 2, expectedVersion: 1,
        impactHash: updatedImpact.impactHash, actorRef: 'ci-operator' });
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

  const writer = await new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 5000 }).connect();
  t.after(() => writer.close());
  const fixture = writer.db();
  if (runtimeUri) {
    await mongoose.disconnect();
    await mongoose.connect(runtimeUri, setupOptions);
    process.env.CATALOG_APIE_ENABLED = 'true';
    process.env.CATALOG_PHYSICAL_PILOT_ENABLED = 'false';
    assert.equal((await get()).draft.submittedCompilation.snapshotHash, ready.snapshotHash);
    const restricted = await create('apie-restricted-role-01');
    await http('PATCH', `/v1/seller/drafts/${restricted.draft.id}`, { clientRequestId: 'apie-restricted-claim-01',
      expectedRevision: 0, claims: initial.claims, offer: { ...offer, sellerSku: 'APIE-BOOK-03' } });
    for (const model of [models.CatalogClaim, models.CatalogCompilation, models.CatalogSchemaVersion, models.CatalogSchemaHead,
      models.CatalogSchemaAuditEvent, models.CatalogSkuCertification, models.CatalogSkuReadiness,
      models.CatalogEvidenceReference, models.CatalogPhoto, models.CatalogListing, models.CatalogQcDecision]) {
      await assert.rejects(model.collection.updateOne({}, { $set: { unauthorized: true } }), { code: 13 });
    }
    await assert.rejects(models.CatalogListing.collection.deleteOne({}), { code: 13 });
    t.diagnostic('Verified runtime access against MongoDB with dedicated setup, governance and runtime users.');
    const start = performance.now();
    const peak = await Promise.all(Array.from({ length: 10 }, (_, i) => create(`apie-concurrent-editor-${i}`)));
    assert.equal(new Set(peak.map(row => row.draft.id)).size, 10);
    t.diagnostic(`Ten overlapping synthetic draft creates completed in ${Math.round(performance.now() - start)} ms.`);
  }
  process.env.CATALOG_APIE_ENABLED = 'true';
  const fixtureDraft = async (suffix, claims) => {
    const created = await create(`apie-extra-draft-${suffix}`);
    const id = new mongoose.Types.ObjectId(created.draft.id);
    const row = await models.CatalogDraft.findById(id).lean();
    const gallery = photos.map((photo, index) => ({ ...photo, _id: new mongoose.Types.ObjectId(), draftId: id,
      uploadKey: `apie-extra-photo-${suffix}-${index}` }));
    await fixture.collection(models.CatalogPhoto.collection.name).insertMany(gallery);
    const ids = gallery.map(photo => String(photo._id));
    const target = `/v1/seller/drafts/${id}`;
    const terms = { ...offer, sellerSku: `APIE-BOOK-${suffix}` };
    const saved = await http('PATCH', target, { clientRequestId: `apie-extra-save-${suffix}`, expectedRevision: 0, claims,
      ...declarations, offer: terms, photoIds: ids, photoDetails: ids.map(photoId => ({ photoId, alt: 'Paper bookmark' })) });
    return { id, row, terms, target, revision: saved.draft.revision };
  };

  await t.test('multilingual BSON boundary persists below budget and rolls back the oversized edit', async t => {
    const text = '文'.repeat(6000);
    const large = await fixtureDraft('boundary', [initial.claims[0], confirm('description', text)]);
    const filter = { draftId: large.id };
    const ledger = fixture.collection(models.CatalogClaim.collection.name);
    await ledger.insertMany(Array.from({ length: 225 }, () => ({
      ...filter, sellerId: users[0]._id, schemaId: large.row.apieSchemaId, revision: large.revision, field: 'description',
      source: 'seller_confirmed', actorRef: String(users[0]._id), value: text, sourceHash: canonicalHash(text),
    })));
    let count = await ledger.countDocuments(filter);
    let revision = large.revision, stock = large.terms.stock;
    let failure, rejectedId;
    for (let i = 0; i < 18; i++) {
      const requestId = `apie-size-edge-attempt-${i}`;
      const response = await http('PATCH', large.target, { clientRequestId: requestId, expectedRevision: revision,
        offer: { ...large.terms, stock: stock + 1 }, claims: [confirm('description', text)] }, 0, null);
      if (response.status === 409) {
        failure = response.details?.diagnostics?.find(row => row.code === 'COMPILATION_TOO_LARGE');
        rejectedId = requestId;
        break;
      }
      assert.equal(response.status, 200, response.message);
      revision = response.draft.revision;
      stock++;
      count++;
    }
    assert.ok(failure?.bytes > COMPILATION_BODY_BUDGET);
    assert.ok(failure.bytes - COMPILATION_BODY_BUDGET < 19000);
    assert.equal(await ledger.countDocuments(filter), count);
    assert.equal((await models.CatalogDraft.findById(large.id).lean()).revision, revision);
    assert.equal((await models.CatalogOffer.findOne({ productId: large.row.productId }).lean()).stock, stock);
    assert.equal(await models.CatalogApieMutation.countDocuments({ requestId: rejectedId }), 0);
    const compilation = await compileDraft(revision, large.target);
    const bytes = compilationBytes(compilation);
    assert.equal(compilation.eligible, true);
    assert.ok(COMPILATION_BODY_BUDGET - bytes >= 0 && COMPILATION_BODY_BUDGET - bytes < 19000);
    const body = { clientRequestId: 'apie-boundary-submit', expectedRevision: revision, snapshotHash: compilation.snapshotHash };
    const response = await http('POST', `${large.target}/submit`, body);
    assert.deepEqual((await http('POST', `${large.target}/submit`, body)).draft, response.draft);
    const persisted = await models.CatalogCompilation.findById(response.draft.compilationId).lean();
    assert.equal(canonicalHash(persisted.result.snapshot), compilation.snapshotHash);
    assert.equal(persisted.result.snapshot.resolvedFacts.find(row => row.field === 'description').provenance.length, count - 1);
    t.diagnostic(`Accepted and persisted ${bytes} BSON bytes; rejected and rolled back ${failure.bytes} bytes; budget ${COMPILATION_BODY_BUDGET}.`);
  });

  await t.test('historical oversized drafts can shrink in atomic steps at the claim history limit', async t => {
    const description = '文'.repeat(6000);
    const old = await fixtureDraft('historical', [initial.claims[0], confirm('description', description)]);
    const ledger = fixture.collection(models.CatalogClaim.collection.name);
    const filter = { draftId: old.id };
    const claim = { ...filter, sellerId: users[0]._id, schemaId: old.row.apieSchemaId, revision: old.revision,
      field: 'description', source: 'seller_confirmed', actorRef: String(users[0]._id) };
    const active = Array.from({ length: 256 }, () => ({ ...claim, _id: new mongoose.Types.ObjectId(),
      value: description, sourceHash: canonicalHash(description) }));
    const retired = Array.from({ length: 127 }, () => ({ ...claim, _id: new mongoose.Types.ObjectId(), value: 'Earlier wording' }));
    const retirements = retired.map(previous => ({ ...claim, supersedes: previous._id, withdrawn: true }));
    await ledger.insertMany([...active.slice(0, -1), ...retired, ...retirements]);
    assert.equal(await ledger.countDocuments(filter), 511);
    const patchOld = (clientRequestId, expectedRevision, change, status = 200) =>
      http('PATCH', old.target, { clientRequestId, expectedRevision, ...change }, 0, status);
    const overflow = compilation => compilation.diagnostics.find(row => row.code === 'COMPILATION_TOO_LARGE');
    const over = await compileDraft(old.revision, old.target);
    assert.ok(overflow(over)?.bytes > COMPILATION_BODY_BUDGET);
    for (const [id, change] of [['growth', { claims: [confirm('description', description)] }], ['same', { offer: old.terms }]]) {
      const response = await patchOld(`apie-historical-${id}`, old.revision, change, 409);
      assert.ok(overflow(response.details));
      assert.equal(await models.CatalogApieMutation.countDocuments({ requestId: `apie-historical-${id}` }), 0);
      assert.equal(await ledger.countDocuments(filter), 511);
    }
    await ledger.insertOne(active.at(-1));
    assert.equal(await ledger.countDocuments(filter), 512);
    const baseline = await compileDraft(old.revision, old.target);
    const withdraw = rows => ({ claims: rows.map(row => ({ field: 'description', withdraw: true, supersedes: String(row._id) })) });
    const batch = withdraw(active.slice(0, 16));
    await patchOld('apie-historical-stale', 0, batch, 409);
    await patchOld('apie-historical-mixed', old.revision, { ...batch, offer: { ...old.terms, stock: 1 } }, 409);
    assert.equal(await ledger.countDocuments(filter), 512);
    const saved = await patchOld('apie-historical-shrink-1', old.revision, batch);
    assert.deepEqual((await patchOld('apie-historical-shrink-1', old.revision, batch)).draft, saved.draft);
    const smaller = await compileDraft(saved.draft.revision, old.target);
    assert.ok(overflow(smaller)?.bytes > COMPILATION_BODY_BUDGET);
    assert.ok(overflow(smaller).bytes < overflow(baseline).bytes);
    const denied = await http('POST', `${old.target}/submit`, { expectedRevision: saved.draft.revision,
      clientRequestId: 'apie-historical-still-large', snapshotHash: smaller.snapshotHash }, 0, 409);
    assert.ok(overflow(denied.details));
    assert.equal((await http('GET', old.target)).draft.claims.length, 528);
    assert.equal(await models.CatalogCompilation.countDocuments({ draftId: old.id }), 0);
    const recovered = await patchOld('apie-historical-shrink-2', saved.draft.revision, withdraw(active.slice(16, 32)));
    const ready = await compileDraft(recovered.draft.revision, old.target);
    assert.equal(ready.eligible, true, JSON.stringify(ready.diagnostics));
    assert.ok(compilationBytes(ready) <= COMPILATION_BODY_BUDGET);
    const { draft: submitted } = await http('POST', `${old.target}/submit`, { expectedRevision: recovered.draft.revision,
      clientRequestId: 'apie-historical-submit', snapshotHash: ready.snapshotHash });
    const result = await models.CatalogCompilation.findById(submitted.compilationId).lean();
    assert.equal(ready.snapshotHash, canonicalHash(result.result.snapshot));
    assert.equal((await http('GET', old.target)).draft.submittedCompilation.snapshotHash, ready.snapshotHash);
    assert.equal(await ledger.countDocuments(filter), 544);
    assert.equal(await ledger.countDocuments({ ...filter, withdrawn: true, value: { $exists: false } }), 159);
    assert.equal(await ledger.countDocuments({ _id: { $in: active.map(row => row._id) }, value: description }), 256);
    const persisted = [result, await models.CatalogDraft.findById(old.id).lean(),
      await models.CatalogProduct.findById(old.row.productId).lean(),
      await models.CatalogOffer.findOne({ productId: old.row.productId }).lean(),
      await ledger.findOne({ _id: active[0]._id }),
      await models.CatalogApieMutation.findOne({ requestId: 'apie-historical-shrink-1' }).lean()];
    assert.ok(persisted.every(doc => doc && mongoose.mongo.BSON.calculateObjectSize(doc) < 16 * 1024 ** 2));
    t.diagnostic(`Historical compilation shrank from ${overflow(baseline).bytes} to ${overflow(smaller).bytes} to ${compilationBytes(ready)} BSON bytes.`);
  });

  await t.test('MongoDB ambiguous commit is retried with one durable edit and submission', {
    skip: process.env.CATALOG_APIE_TEST_COMMIT_FAULT !== 'true' && 'requires enableTestCommands on the disposable mongod',
  }, async t => {
    const target = await fixtureDraft('commit', initial.claims);
    const client = mongoose.connection.getClient();
    const admin = writer.db('admin');
    const withAmbiguousCommit = async work => {
      const commits = [], uncertain = [];
      const started = event => {
        if (event.commandName === 'commitTransaction') commits.push(String(event.command.txnNumber));
      };
      const succeeded = event => {
        if (event.commandName === 'commitTransaction' && event.reply.writeConcernError?.code === 64) uncertain.push(event.reply);
      };
      client.on('commandStarted', started);
      client.on('commandSucceeded', succeeded);
      try {
        await admin.command({ configureFailPoint: 'failCommand', mode: { times: 1 }, data: {
          appName: 'apie-acceptance', failCommands: ['commitTransaction'],
          writeConcernError: { code: 64, errmsg: 'Synthetic ambiguous commit acknowledgement' },
          errorLabels: ['UnknownTransactionCommitResult'],
        } });
        const result = await work();
        assert.equal(uncertain.length, 1);
        assert.ok(uncertain[0].errorLabels.includes('UnknownTransactionCommitResult'));
        assert.ok(commits.length >= 2 && commits.every(number => number === commits[0]));
        return result;
      } finally {
        client.off('commandStarted', started);
        client.off('commandSucceeded', succeeded);
        await admin.command({ configureFailPoint: 'failCommand', mode: 'off' });
      }
    };
    const editBody = { clientRequestId: 'apie-uncertain-edit', expectedRevision: target.revision,
      claims: [confirm('material', 'Paper and linen')] };
    const saved = await withAmbiguousCommit(() => http('PATCH', target.target, editBody));
    assert.deepEqual((await http('PATCH', target.target, editBody)).draft, saved.draft);
    assert.equal(saved.draft.revision, target.revision + 1);
    assert.equal(await models.CatalogClaim.countDocuments({ draftId: target.id, field: 'material' }), 1);
    assert.equal((await models.CatalogProduct.findById(target.row.productId).lean()).categoryAttributes.material, 'Paper and linen');
    const compilation = await compileDraft(saved.draft.revision, target.target);
    const payload = { clientRequestId: 'apie-uncertain-submit', expectedRevision: saved.draft.revision, snapshotHash: compilation.snapshotHash };
    const submitted = await withAmbiguousCommit(() => http('POST', `${target.target}/submit`, payload));
    assert.deepEqual((await http('POST', `${target.target}/submit`, payload)).draft, submitted.draft);
    const conflict = await http('POST', `${target.target}/submit`, { ...payload, snapshotHash: 'a'.repeat(64) }, 0, 409);
    assert.match(conflict.message, /different payload/);
    assert.equal(await models.CatalogCompilation.countDocuments({ draftId: target.id }), 1);
    assert.equal(await models.CatalogApieMutation.countDocuments({ resource: String(target.id),
      requestId: { $in: [editBody.clientRequestId, payload.clientRequestId] } }), 2);
    assert.equal((await models.CatalogDraft.findById(target.id).lean()).revision, saved.draft.revision + 1);
    assert.equal((await http('GET', target.target)).draft.submittedCompilation.snapshotHash, compilation.snapshotHash);
    t.diagnostic('MongoDB returned UnknownTransactionCommitResult twice, once per mutation. Each driver commit retry and client receipt replay preserved one result.');
  });

  await t.test('a dropped successful MongoDB commit reply preserves one submission and receipt', async t => {
    const target = await fixtureDraft('dropped-ack', initial.claims);
    const compilation = await compileDraft(target.revision, target.target);
    const proxy = await dropOneCommitAcknowledgement(runtimeUri || uri);
    try {
      await mongoose.disconnect();
      await mongoose.connect(proxy.uri, setupOptions);
      await http('GET', schemaPath);
      const payload = { clientRequestId: 'apie-dropped-ack-submit', expectedRevision: target.revision,
        snapshotHash: compilation.snapshotHash };
      proxy.arm();
      const response = await http('POST', `${target.target}/submit`, payload);
      assert.equal(proxy.dropped(), 1);
      assert.deepEqual((await http('POST', `${target.target}/submit`, payload)).draft, response.draft);
      const conflict = await http('POST', `${target.target}/submit`, { ...payload, snapshotHash: 'a'.repeat(64) }, 0, 409);
      assert.match(conflict.message, /different payload/);
      assert.equal(await models.CatalogCompilation.countDocuments({ draftId: target.id }), 1);
      assert.equal(await models.CatalogApieMutation.countDocuments({ resource: String(target.id), requestId: payload.clientRequestId }), 1);
      const reloaded = (await http('GET', target.target)).draft;
      assert.equal(reloaded.revision, target.revision + 1);
      assert.equal(reloaded.submittedCompilation.snapshotHash, compilation.snapshotHash);
      t.diagnostic('The loopback fixture dropped one successful server commit reply before the driver received it.');
    } finally {
      await mongoose.disconnect();
      await proxy.close();
    }
  });
});
