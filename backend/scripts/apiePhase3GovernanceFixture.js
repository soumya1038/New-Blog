const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { Types } = require('mongoose');
const models = require('../models/catalogFoundation');
const { categoryPayload, hostTemplate } = require('../utils/catalogSchemaRules');
const { EVIDENCE_FIELDS } = require('../utils/catalogQcPolicy');
const { stageApiePhase2Evidence } = require('./apiePhase2EvidenceFixture');

const checkPhase3Governance = async ({ t, fixture, uri, governance, cli, call, requestId, photo, photo2, privatePath, seller }) => {
  const govern = (...args) => JSON.parse(cli('apieGovernance.js', { CATALOG_APIE_GOVERNANCE_MONGODB_URI: governance }, ...args));
  const activate = (target, impact) => govern('--activate', 'notebook', target, String(impact.currentVersion),
    impact.impactHash, 'fixture-operator');
  const jobs = fixture.collection(models.CatalogGovernanceJob.collection.name);
  const checks = fixture.collection(models.CatalogGovernanceCheck.collection.name);
  const notebook = async (sku, expired) => {
    const opened = await call('seller', 'POST', '/v1/seller/drafts', { categoryKey: 'notebook', clientRequestId: requestId() });
    assert.equal(opened.status, 200, JSON.stringify(opened));
    const id = opened.draft.id;
    const path = '/v1/seller/drafts/' + id;
    const review = '/v1/admin/reviews/' + id;
    const photoIds = [];
    for (const [bytes, type] of [[photo, 'image/png'], [photo2, 'image/webp']]) {
      const body = new FormData();
      body.append('clientRequestId', requestId());
      body.append('expectedRevision', '0');
      body.append('photo', new Blob([bytes], { type }), 'notebook-photo');
      const uploaded = await call('seller', 'POST', path + '/photos', body);
      assert.equal(uploaded.status, 200, JSON.stringify(uploaded));
      photoIds.push(uploaded.photo.id);
    }
    const draft = (await call('seller', 'GET', path)).draft;
    assert.equal(draft.schema.label, 'Notebook');
    const measurements = { weightGrams: 100, lengthMm: 150, widthMm: 100, heightMm: 10 };
    const save = body => call('seller', 'PATCH', path, { clientRequestId: requestId(), ...body });
    const saved = await save({ expectedRevision: 0, claims: [
      { field: 'title', value: 'Handbound ruled notebook' },
      { field: 'description', value: 'A thread-bound ruled notebook made for everyday writing and sketching.' },
      { field: 'pageCount', value: 96 }, { field: 'coverType', value: 'Softcover' },
    ], variantAxes: [{ key: 'pageLayout', values: ['Ruled'] }], variantOffers: [
      { options: { pageLayout: 'Ruled' }, sellerSku: sku, stock: 3, sellingPricePaise: 10000, returnWindowDays: 7,
        itemMeasurements: measurements, packageMeasurements: measurements },
    ], origin: { countryCode: 'IN', importedStock: false }, delivery: { dispatchCountryCode: 'IN', scope: 'domestic_only' },
    packageContents: { kind: 'single' }, searchKeywords: ['notebook'] });
    assert.equal(saved.status, 200, JSON.stringify(saved));
    const variantKey = (await call('seller', 'GET', path)).draft.listing.offers[0].key;
    const gallery = await save({ expectedRevision: saved.draft.revision, photoIds,
      photoDetails: photoIds.map(photoId => ({ photoId, alt: 'Notebook photo', variantKeys: [variantKey] })),
      variantGalleries: [{ variantKey, photoIds }] });
    assert.equal(gallery.status, 200, JSON.stringify(gallery));
    const expectedRevision = gallery.draft.revision;
    const built = await call('seller', 'POST', path + '/compile', { expectedRevision });
    assert.equal(built.compilation?.eligible, true, JSON.stringify(built));
    assert.equal(built.compilation.snapshot.categoryKey, 'notebook');
    assert.equal(built.compilation.resolvedFacts.find(fact => fact.field === 'pageCount').value, 96);
    const snapshotHash = built.compilation.snapshotHash;
    const submission = await call('seller', 'POST', path + '/submit', { expectedRevision, snapshotHash, clientRequestId: requestId() });
    assert.equal(submission.status, 200, JSON.stringify(submission));
    await stageApiePhase2Evidence(fixture, uri, id);
    const options = (await call('reviewer', 'GET', review)).review.evidence;
    const evidence = Object.fromEntries(Object.entries(EVIDENCE_FIELDS).map(([field, kind]) =>
      [field, options.find(item => item.kind === kind).id]));
    const evidenceId = evidence.sellerEvidence;
    if (expired) await fixture.collection(models.CatalogEvidenceReference.collection.name).updateOne(
      { _id: new Types.ObjectId(evidenceId) }, { $set: { apieExpiresAt: new Date(Date.now() - 60000) } });
    const approve = () => call('reviewer', 'POST', review, { expectedRevision: submission.draft.revision,
      snapshotHash, outcome: 'approved', evidence, compliance: 'not_applicable', clientRequestId: requestId() });
    return { id, path, review, photoId: photoIds[0], evidenceId, approve, snapshotHash };
  };
  const preview = row => call('seller', 'GET', row.path + '/preview');
  let first, second;

  await t.test('Notebook uses the same authenticated listing flow with typed fields and category-specific variants', async () => {
    assert.equal((await call('seller', 'GET', '/v1/schemas/notebook/active')).status, 404);
    govern('--register', 'notebook', '1');
    const impact = govern('--preview', 'notebook', '1');
    assert.equal(impact.currentVersion, 0);
    assert.ok(impact.changedFields.includes('pageCount'));
    assert.equal(await jobs.countDocuments(), 0);
    activate('1', impact);
    const list = await call('seller', 'GET', '/v1/schemas');
    assert.deepEqual(new Set(list.catalog.categories.map(row => row.categoryKey)), new Set(['handmade-bookmark', 'notebook']));
    first = await notebook('AP3-NOTE-FIRST', true);
    second = await notebook('AP3-NOTE-SECOND');
    const accepted = await second.approve();
    assert.equal(accepted.status, 200, JSON.stringify(accepted));
    assert.equal((await preview(second)).preview.snapshotHash, second.snapshotHash);
  });

  await t.test('expired and revoked evidence blocks approval and preview; same-source renewal preserves the snapshot', async () => {
    const { evidenceId, review, photoId, snapshotHash } = first;
    const time = offset => new Date(Date.now() + offset);
    assert.ok(!(await call('reviewer', 'GET', review)).review.evidence.some(row => row.id === evidenceId));
    assert.deepEqual((await first.approve()).details.codes, ['EVIDENCE_EXPIRED']);
    const short = time(6500);
    govern('--renew', evidenceId, 'fixture-operator', short.toISOString(), 'Synthetic review of the same source');
    const accepted = await first.approve();
    assert.equal(accepted.status, 200, JSON.stringify(accepted));
    assert.equal((await preview(first)).preview.snapshotHash, snapshotHash);
    await wait(Math.max(0, short - Date.now() + 25));
    assert.deepEqual((await preview(first)).details.codes, ['EVIDENCE_EXPIRED']);
    assert.equal((await call('reviewer', 'GET', review + '/preview/photos/' + photoId)).status, 409);
    const tick = govern('--process');
    assert.equal(tick.expiry.checked, 1);
    assert.deepEqual((await checks.findOne({ jobId: tick.expiry.jobId })).codes, ['EVIDENCE_EXPIRED']);
    govern('--renew', evidenceId, 'fixture-operator', time(300000).toISOString(), 'Renewed synthetic review');
    assert.equal((await preview(first)).preview.snapshotHash, snapshotHash);
    const args = ['--revoke', evidenceId, 'fixture-operator', 'Synthetic evidence withdrawn'];
    assert.deepEqual(govern(...args), govern(...args));
    assert.deepEqual((await preview(first)).details.codes, ['EVIDENCE_REVOKED']);
    assert.equal((await preview(second)).status, 200);
    assert.equal((await call('reviewer', 'GET', review)).review.compiled.snapshotHash, snapshotHash);
    assert.throws(() => govern('--renew', evidenceId, 'fixture-operator', time(600000).toISOString(), 'Revoked proof'));
  });

  await t.test('schema impact and revalidation leave historical snapshots and the other category intact after restarts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'apie-schema-test-'));
    try {
      const file = join(dir, 'notebook.json');
      const definition = categoryPayload(hostTemplate('notebook'));
      const field = (key, dependency) => ({ key, label: key, type: 'boolean', scope: 'product', required: true,
        condition: { field: dependency, operator: 'eq', value: true } });
      writeFileSync(file, JSON.stringify({ ...definition, fields: [...definition.fields, field('first', 'second'), field('second', 'first')] }));
      assert.throws(() => govern('--register', 'notebook', '2', file));
      const fields = definition.fields.map(field => field.key === 'pageCount' ? { ...field, required: true, evidenceRequired: true } : field);
      writeFileSync(file, JSON.stringify({ ...definition, fields }));
      govern('--register', 'notebook', '2', file);
      const impact = govern('--preview', 'notebook', '2');
      assert.deepEqual(impact.changedFields, ['pageCount']);
      assert.equal(impact.affectedApprovals, 2);
      assert.equal((await preview(second)).status, 200);
      assert.throws(() => activate('2', { ...impact, impactHash: '0'.repeat(64) }));
      assert.equal((await call('seller', 'GET', '/v1/schemas/notebook/active')).schema.version, 1);
      activate('2', impact);
      assert.deepEqual((await preview(second)).details.codes, ['SCHEMA_OUTDATED']);
      assert.equal((await call(seller, 'GET', privatePath)).status, 200);
      const job = await jobs.findOne({ kind: 'schema' });
      assert.ok(job);
      for (let attempt = 0; attempt < 4 && (await jobs.findOne({ _id: job._id })).cursor == null; attempt++) {
        assert.ok(govern('--process', '1').governance);
      }
      assert.equal(await checks.countDocuments({ jobId: job._id }), 1);
      if (process.env.CATALOG_APIE_TEST_COMMIT_FAULT === 'true') {
        const before = await jobs.findOne({ _id: job._id });
        const admin = fixture.admin();
        try {
          await admin.command({ configureFailPoint: 'failCommand', mode: { times: 1 }, data: {
            appName: 'catalog-apie-governance', failCommands: ['insert'], errorCode: 2,
          } });
          assert.throws(() => govern('--process', '1'), /\[catalog-apie-governance\] BadValue/);
        } finally {
          await admin.command({ configureFailPoint: 'failCommand', mode: 'off' });
        }
        const after = await jobs.findOne({ _id: job._id });
        assert.deepEqual(after.cursor, before.cursor);
        assert.equal(await checks.countDocuments({ jobId: job._id }), 1);
      }
      assert.equal(govern('--process', '1').governance.checked, 1);
      assert.equal(govern('--process', '1').governance.complete, true);
      const reviewed = await checks.find({ jobId: job._id }).toArray();
      assert.deepEqual(new Set(reviewed.map(row => row.snapshotHash)), new Set([first.snapshotHash, second.snapshotHash]));
      assert.ok(reviewed.every(row => row.codes.includes('SCHEMA_OUTDATED') && row.codes.includes('EVIDENCE_REQUIRED')));
      assert.deepEqual(govern('--process'), { expiry: null, governance: null });
      const request = govern('--revalidate', second.id, 'fixture-operator', 'explicit-check');
      assert.equal(govern('--process').governance.jobId, request.jobId);
      assert.equal((await checks.findOne({ jobId: request.jobId })).snapshotHash, second.snapshotHash);
      assert.equal((await call('reviewer', 'GET', second.review)).review.compiled.snapshotHash, second.snapshotHash);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
};

module.exports = { checkPhase3Governance };
