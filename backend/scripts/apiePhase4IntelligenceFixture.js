const assert = require('node:assert/strict');
const { Types } = require('mongoose');
const models = require('../models/catalogFoundation');

const checkPhase4Intelligence = async ({ t, fixture, call, requestId, seller, firstPhoto }) => {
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
