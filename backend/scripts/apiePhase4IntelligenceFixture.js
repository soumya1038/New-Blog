const assert = require('node:assert/strict');
const { Types } = require('mongoose');
const models = require('../models/catalogFoundation');
const { canonicalHash } = require('../utils/catalogSchemaRules');

const checkPhase4Intelligence = async ({ t, fixture, call, requestId, seller, firstPhoto, photo, photo2 }) => {
  await t.test('seller suggestions stay advisory, owner scoped and bound to the current source and revision', async () => {
    const added = await call(seller,'POST','/v1/seller/drafts',{ categoryKey:'handmade-bookmark',clientRequestId:requestId() });
    assert.equal(added.status,200);
    const path = '/v1/seller/drafts/' + added.draft.id;
    const endpoint = path + '/intelligence';
    const payload = { expectedRevision:0, clientRequestId:requestId(),
      notes:'Title: Hand-painted paper bookmark\nDescription: A hand-painted bookmark with a pressed blue floral design made on thick paper.\nMaterial: Paper' };
    assert.equal((await call('other','POST',endpoint,payload)).status,404);
    assert.equal((await call(seller,'POST',endpoint,{ expectedRevision:0, clientRequestId:requestId(), photoId:firstPhoto })).status,404);
    const analyzed = await call(seller,'POST',endpoint,payload);
    assert.equal(analyzed.status,200,JSON.stringify(analyzed));
    const { analysis } = analyzed;
    assert.equal(analysis.matches[0].title, 'Hand-painted paper bookmark');
    assert.ok(analysis.plan.bundle.estimatedSavings > 0);
    assert.deepEqual((await call(seller,'POST',endpoint,payload)).analysis,analysis);
    const otherDraft = await call('other','POST','/v1/seller/drafts',{ categoryKey:'handmade-bookmark',clientRequestId:requestId() });
    const privateQuery = await call('other','POST','/v1/seller/drafts/' + otherDraft.draft.id + '/intelligence',
      { ...payload,clientRequestId:requestId() });
    assert.deepEqual(privateQuery.analysis.matches,[]);
    const before = (await call(seller,'GET',path)).draft;
    assert.equal(before.revision,0);
    assert.deepEqual(before.claims,[]);
    const blocked = await call(seller,'POST',path + '/compile',{expectedRevision:0});
    assert.equal(blocked.compilation.eligible,false);
    assert.ok(blocked.compilation.diagnostics.some(row=>row.field==='title'&&row.code==='MISSING_VALUE'));
    assert.equal((await call('other','GET',endpoint + '/' + analysis.id)).status,404);

    const newer = (await call(seller,'POST',endpoint,{ ...payload,notes:payload.notes+'\nFinish: Matte',clientRequestId:requestId() })).analysis;
    assert.notEqual(newer.id,analysis.id);
    const edit = (analysisId,value,expectedRevision=0) => ({
      clientRequestId:requestId(),expectedRevision,claims:[{field:'title',value}],
      suggestionReview:{ analysisId,decisions:[{id:'title',choice:'accept'},{id:'material',choice:'reject'}] },
    });
    assert.equal((await call(seller,'PATCH',path,edit(analysis.id,'Hand-painted paper bookmark'))).status,409);
    assert.equal((await call(seller,'PATCH',path,edit(newer.id,'Different title for this bookmark'))).status,409);
    const confirmation = edit(newer.id,'Hand-painted paper bookmark');
    const saved = await call(seller,'PATCH',path,confirmation);
    assert.equal(saved.status,200,JSON.stringify(saved));
    assert.deepEqual((await call(seller,'PATCH',path,confirmation)).draft,saved.draft);
    assert.equal((await call(seller,'PATCH',path,edit(newer.id,'Hand-painted paper bookmark',saved.draft.revision))).status,409);
    const current = (await call(seller,'GET',path)).draft;
    assert.equal(current.claims.length,1);
    assert.equal(current.claims[0].source,'seller_confirmed');
    assert.equal(current.claims[0].suggestionReview.analysisId,newer.id);
    assert.equal(current.claims[0].suggestionReview.excerpt,'Title: Hand-painted paper bookmark');
    const reviewed = (await call(seller,'GET',endpoint + '/' + newer.id)).analysis;
    assert.deepEqual(reviewed.reviews.map(row=>row.decisions),[confirmation.suggestionReview.decisions]);
    const records = fixture.collection(models.CatalogApieIntelligenceEvent.collection.name);
    assert.equal(await records.countDocuments({ draftId:new Types.ObjectId(added.draft.id),kind:'review' }),1);
    assert.equal((await call(seller,'GET',endpoint + '/' + analysis.id)).analysis.id,analysis.id);
  });
  await t.test('a manually confirmed alternative blocks submission and preserves claim history', async () => {
    const added = await call(seller, 'POST', '/v1/seller/drafts', { categoryKey: 'handmade-bookmark', clientRequestId: requestId() });
    assert.equal(added.status, 200);
    const path = '/v1/seller/drafts/' + added.draft.id;
    const draftId = new Types.ObjectId(added.draft.id);
    const drafts = fixture.collection(models.CatalogDraft.collection.name);
    const products = fixture.collection(models.CatalogProduct.collection.name);
    const events = fixture.collection(models.CatalogApieIntelligenceEvent.collection.name);
    const row = await drafts.findOne({ _id: draftId });
    const original = 'Paper versus Linen';
    const notes = 'Material: ' + original;
    const analysis = await call(seller, 'POST', path + '/intelligence', {
      expectedRevision: 0, clientRequestId: requestId(), notes,
    });
    assert.equal(analysis.status, 200, JSON.stringify(analysis));
    assert.deepEqual(analysis.analysis.suggestions, []);
    const issue = analysis.analysis.issues[0];
    assert.equal(issue.code, 'UNCERTAIN_SOURCE');
    assert.equal(issue.reason, 'AMBIGUOUS_VALUE');
    assert.equal(issue.provenance.excerpt, notes);

    // Recreate an outstanding suggestion from the previous extractor on this disposable draft.
    const archived = await events.findOne({ _id: new Types.ObjectId(analysis.analysis.id) });
    const legacyId = new Types.ObjectId();
    const oldEngine = 'catalog-rules-1';
    const historicalSuggestion = { id: 'material', field: 'material', value: original,
      provenance: { ...issue.provenance, extractorVersion: oldEngine } };
    await events.insertOne({ ...archived, _id: legacyId, result: {
      ...archived.result, engine: oldEngine, issues: [], suggestions: [historicalSuggestion],
    } });
    await drafts.updateOne({ _id: draftId, revision: 0 }, { $set: { apieAnalysisId: legacyId } });
    const acceptOld = await call(seller, 'PATCH', path, { expectedRevision: 0, clientRequestId: requestId(),
      claims: [{ field: 'material', value: original }],
      suggestionReview: { analysisId: String(legacyId), decisions: [{ id: 'material', choice: 'accept' }] },
    });
    assert.equal(acceptOld.status, 409, JSON.stringify(acceptOld));
    assert.match(acceptOld.message, /suggestions are stale/i);
    const history = await call(seller, 'GET', path + '/intelligence/' + legacyId);
    assert.deepEqual(history.analysis.suggestions, [historicalSuggestion]);
    assert.deepEqual((await call(seller, 'GET', path)).draft.claims, []);

    const photoIds = [];
    for (const [bytes, type] of [[photo, 'image/png'], [photo2, 'image/webp']]) {
      const form = new FormData();
      form.append('expectedRevision', '0');
      form.append('clientRequestId', requestId());
      form.append('photo', new Blob([bytes], { type }), 'bookmark-photo');
      const uploaded = await call(seller, 'POST', path + '/photos', form);
      assert.equal(uploaded.status, 200, JSON.stringify(uploaded));
      photoIds.push(uploaded.photo.id);
    }
    const measurements = { weightGrams: 10, lengthMm: 145, widthMm: 30, heightMm: 2 };
    const saved = await call(seller, 'PATCH', path, { expectedRevision: 0, clientRequestId: requestId(), claims: [
      { field: 'title', value: 'Paper versus Linen Bookmark' },
      { field: 'description', value: 'A hand-painted bookmark for readers who choose between paper and digital books.' },
      { field: 'material', value: original },
    ], offer: { sellerSku: 'AP4-AMBIGUITY-CHECK', stock: 1, sellingPricePaise: 9000,
      itemMeasurements: measurements, packageMeasurements: measurements, returnWindowDays: 7 },
    origin: { countryCode: 'IN', importedStock: false },
    delivery: { dispatchCountryCode: 'IN', scope: 'domestic_only' },
    packageContents: { kind: 'single' }, searchKeywords: ['bookmark'],
    photoIds, photoDetails: photoIds.map(photoId => ({ photoId, alt: 'Bookmark photo' })) });
    assert.equal(saved.status, 200, JSON.stringify(saved));
    const compile = revision => call(seller, 'POST', path + '/compile', { expectedRevision: revision });
    const submit = compilation => call(seller, 'POST', path + '/submit', {
      expectedRevision: compilation.draftRevision, snapshotHash: compilation.snapshotHash, clientRequestId: requestId(),
    });
    const first = (await compile(saved.draft.revision)).compilation;
    assert.equal(first.eligible, false);
    assert.deepEqual(first.diagnostics.map(({ field, code }) => [field, code]), [['material', 'AMBIGUOUS_VALUE']]);
    assert.ok(!first.resolvedFacts.some(fact => fact.field === 'material'));
    assert.equal((await products.findOne({ _id: row.productId })).categoryAttributes?.material, undefined);
    const blocked = await submit(first);
    assert.equal(blocked.status, 409, JSON.stringify(blocked));
    assert.ok(blocked.details.diagnostics.some(({ field, code }) => field === 'material' && code === 'AMBIGUOUS_VALUE'));
    const before = (await call(seller, 'GET', path)).draft;
    assert.equal(before.status, 'draft');
    assert.equal(before.submittedCompilation, undefined);
    const claim = before.claims.find(({ field }) => field === 'material');
    assert.equal(claim.value, original);
    assert.equal(claim.source, 'seller_confirmed');
    assert.equal(claim.sourceHash, canonicalHash(original));

    const compound = '60% cotton / 40% linen';
    const corrected = await call(seller, 'PATCH', path, { expectedRevision: before.revision, clientRequestId: requestId(),
      claims: [{ field: 'material', value: compound, supersedes: claim.id }],
    });
    assert.equal(corrected.status, 200, JSON.stringify(corrected));
    const final = (await compile(corrected.draft.revision)).compilation;
    assert.equal(final.eligible, true);
    assert.equal(final.resolvedFacts.find(fact => fact.field === 'material').value, compound);
    const submitted = await submit(final);
    assert.equal(submitted.status, 200, JSON.stringify(submitted));
    assert.equal(submitted.draft.status, 'submitted');
    const after = (await call(seller, 'GET', path)).draft;
    assert.deepEqual(after.claims.find(({ id }) => id === claim.id), claim);
    assert.equal(after.submittedCompilation.snapshotHash, final.snapshotHash);
  });
  if (process.env.CATALOG_APIE_LOCAL_OCR_ENABLED === 'true' && process.platform === 'win32') {
    await t.test('the scoped API reads the controlled PDF and keeps proof-required fields out of suggestions', async () => {
      const governed = await call(seller,'GET','/v1/schemas/notebook/active');
      assert.equal(governed.schema?.version,2,'the governed Notebook schema must be active');
      const added = await call(seller,'POST','/v1/seller/drafts',{ categoryKey:'notebook',clientRequestId:requestId() });
      assert.equal(added.status,200);
      const output = await call(seller,'POST','/v1/seller/drafts/' + added.draft.id + '/intelligence',
        { expectedRevision:0,clientRequestId:requestId(),sampleDocument:'notebook-specimen' });
      assert.equal(output.status,200,JSON.stringify(output));
      assert.equal(output.analysis.warning,null);
      assert.deepEqual(output.analysis.suggestions.map(row => [row.field,row.value,row.provenance.method]),
        [['coverType','Hardcover','document_ocr']]);
    });
  }
};

module.exports = { checkPhase4Intelligence };
