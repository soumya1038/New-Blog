const { isObjectIdOrHexString } = require('mongoose');
const { CatalogApieIntelligenceEvent, CatalogDraft, CatalogProduct } = require('../models/catalogFoundation');
const { runCatalogTransaction, QUERY_TIMEOUT_MS } = require('./catalogFoundationService');
const { activeSchema, pinnedSchema, fenceActiveSchema } = require('./catalogSchemaRegistryService');
const { apieDraftRules } = require('./catalogDraftService');
const { canonicalHash, hostTemplate, only, fail } = require('../utils/catalogSchemaRules');
const { ENGINE, SOURCE_LIMIT, MAX_SUGGESTIONS, extractSuggestions, identity, rankMatches, planQuestions } =
  require('../utils/catalogApieIntelligence');
const ocr = require('./catalogApieOcrService');

const CANDIDATE_LIMIT = 40;
const query = (cursor, session) => cursor.lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
const ensureEditable = (draft, expected, expectRevision) => {
  expectRevision(draft, expected);
  if (draft.status !== 'draft') fail(409, 'Only an editable listing can use suggestions.');
};
const activeFor = async (draft, session) => {
  const schema = await pinnedSchema(draft.apieSchemaId, session);
  if (String((await activeSchema(schema.categoryKey, session))._id) !== String(schema._id)) {
    fail(409, 'This listing uses a retired schema.');
  }
  return schema;
};
const findEvent = (draft, id, session) => query(CatalogApieIntelligenceEvent.findOne({
  _id: id, draftId: draft._id, sellerId: draft.sellerId, kind: 'analysis',
}), session);
const view = row => ({ id: String(row._id), revision: row.revision, ...row.result });

const findMatches = async (draft, schema, subject, session) => {
  if (!subject.canonical && !subject.gtin) return [];
  const candidates = await query(CatalogDraft.find({ sellerId: draft.sellerId, status: 'approved',
    apieSchemaId: { $type: 'objectId' } }).sort({ _id: -1 }).limit(CANDIDATE_LIMIT).select('productId'), session);
  const { templateKey } = hostTemplate(schema.categoryKey);
  const products = await query(CatalogProduct.find({ _id: { $in: candidates.map(row => row.productId) },
    apieManaged: true, templateKey }).select('title categoryAttributes'), session);
  return rankMatches(subject, products.map(row => ({
    id: String(row._id), ...identity({ title: row.title, categoryKey: schema.categoryKey, attributes: row.categoryAttributes }),
  }))).map(({ title, reason }) => ({ title, reason }));
};

const analyze = async (drafts, sellerId, id, body) => {
  only(body, ['clientRequestId','expectedRevision','notes','photoId','sampleDocument'], 'intelligence request');
  const { notes = '', photoId, sampleDocument } = body;
  if (typeof body.clientRequestId !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(body.clientRequestId)) {
    fail(400, 'Invalid client request ID.');
  }
  if (typeof notes !== 'string' || notes.length > SOURCE_LIMIT || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(notes) ||
    (photoId !== undefined && (typeof photoId !== 'string' || !isObjectIdOrHexString(photoId))) ||
    (sampleDocument !== undefined && sampleDocument !== 'notebook-specimen') ||
    (photoId && sampleDocument) || (!notes.trim() && !photoId && !sampleDocument)) {
    fail(400, 'Enter up to 5,000 characters or choose one supported source.');
  }
  const draftId = drafts.draftId(id);
  const media = (photoId || sampleDocument) && await runCatalogTransaction(async session => {
    const draft = await drafts.ownedDraft(sellerId, draftId, session);
    ensureEditable(draft, body.expectedRevision, drafts.expectRevision);
    const schema = await activeFor(draft, session);
    if (sampleDocument) {
      if (schema.categoryKey !== 'notebook') fail(400, 'This test document is for Notebook.');
      return { bytes: ocr.notebookDocument(), kind:'sample-pdf' };
    }
    const photo = await apieDraftRules.readDraftPhoto(draft, photoId.toLowerCase(), session);
    return { bytes: photo.bytes, kind: { 'image/jpeg':'jpeg','image/png':'png' }[photo.mimeType] };
  });
  const scanned = media ? await ocr.recognize(media.bytes, media.kind) : {};
  const sources = [notes.trim() && { text: notes, hash: canonicalHash(notes), version: 'seller-notes-v1', method:'notes' },
    scanned.source].filter(Boolean);
  return drafts.mutate(sellerId, draftId, 'analyze', body, async session => {
    const draft = await drafts.ownedDraft(sellerId, draftId, session);
    ensureEditable(draft, body.expectedRevision, drafts.expectRevision);
    const schema = await activeFor(draft, session);
    await fenceActiveSchema(schema, session);
    const compiled = await drafts.evaluateDraft(draft, schema, session, new Date());
    const extraction = extractSuggestions(schema, sources);
    const productFacts = Object.fromEntries(compiled.resolvedFacts.filter(row => !row.variantId).map(row => [row.field, row.value]));
    const suggestions = extraction.suggestions.filter(item =>
      !compiled.applicability.some(row => !row.variantId && row.field === item.field && row.state === 'not_applicable') &&
      canonicalHash(productFacts[item.field] ?? null) !== canonicalHash(item.value));
    const attributes = { ...Object.fromEntries(suggestions.map(row => [row.field, row.value])), ...productFacts };
    const matches = await findMatches(draft, schema, identity({ title: attributes.title, attributes, notes, categoryKey: schema.categoryKey }), session);
    const event = await new CatalogApieIntelligenceEvent({ kind:'analysis', draftId, sellerId, schemaId:schema._id, revision:draft.revision,
      result: { engine:ENGINE, schemaHash:schema.payloadHash, suggestions, issues:extraction.issues,
        plan:planQuestions(schema, compiled, suggestions), matches, warning:scanned.warning || null },
    }).save({ session });
    const pointer = await CatalogDraft.updateOne({ _id: draft._id, sellerId, revision: draft.revision },
      { $set: { apieAnalysisId: event._id } }, { session });
    if (!pointer.matchedCount) fail(409, 'This draft changed. Reload it before trying again.');
    return view(event);
  });
};

const readAnalysis = (drafts, sellerId, id, analysisId) => runCatalogTransaction(async session => {
  const draft = await drafts.ownedDraft(sellerId, drafts.draftId(id), session);
  const original = await findEvent(draft, drafts.draftId(analysisId), session);
  if (!original) fail(404, 'Analysis unavailable.');
  const reviews = await query(CatalogApieIntelligenceEvent.find({ draftId: draft._id, sellerId,
    kind:'review', analysisId: original._id }).sort({ _id: 1 }).limit(16).select('revision result'), session);
  return { ...view(original), reviews: reviews.map(({ revision, result }) => ({ revision, decisions:result.decisions })) };
});

const bindReviews = async (draft, schema, body, session) => {
  const confirmations = new Map();
  const request = body.suggestionReview;
  if (request === undefined) return { confirmations };
  only(request, ['analysisId','decisions'], 'suggestion review');
  if (typeof request.analysisId !== 'string' || !isObjectIdOrHexString(request.analysisId) ||
    !Array.isArray(request.decisions) || !request.decisions.length || request.decisions.length > MAX_SUGGESTIONS) {
    fail(400, 'Select analysis suggestions to review.');
  }
  const event = await findEvent(draft, request.analysisId, session);
  if (!event || String(draft.apieAnalysisId) !== String(event._id) || event.revision !== draft.revision ||
    String(event.schemaId) !== String(schema._id) || event.result.schemaHash !== schema.payloadHash || event.result.engine !== ENGINE) {
    fail(409, 'These suggestions are stale. Analyze the current source again.');
  }
  await fenceActiveSchema(schema, session);
  const seen = new Set();
  const suggestions = new Map(event.result.suggestions.map(row => [row.id,row]));
  for (const decision of request.decisions) {
    only(decision,['id','choice'],'suggestion decision');
    const item = suggestions.get(decision.id);
    if (!item || seen.has(item.id) || !['accept','reject'].includes(decision.choice)) fail(400, 'Invalid suggestion decision.');
    seen.add(item.id);
    if (decision.choice === 'reject') continue;
    const matched = Array.isArray(body.claims) && body.claims.filter(change => change?.field === item.field &&
      change.variantId === undefined && change.withdraw !== true);
    if (!matched || matched.length !== 1 || canonicalHash(matched[0].value ?? null) !== canonicalHash(item.value)) {
      fail(409, 'An accepted suggestion must match the submitted field value.');
    }
    confirmations.set(item.field, { analysisId:String(event._id), suggestionId:item.id, ...item.provenance });
  }
  return { confirmations, analysisId:event._id, decisions:request.decisions };
};
const recordReviews = (draft, reviews, session) => reviews.analysisId && new CatalogApieIntelligenceEvent({
  kind:'review', draftId:draft._id, sellerId:draft.sellerId, schemaId:draft.apieSchemaId, revision:draft.revision,
  analysisId:reviews.analysisId, result:{ decisions:reviews.decisions },
}).save({ session });

module.exports = { analyze, readAnalysis, bindReviews, recordReviews };
