const { randomUUID } = require('node:crypto');
const { isObjectIdOrHexString } = require('mongoose');
const { CatalogDraft, CatalogProduct, CatalogVariant, CatalogOffer, CatalogCompilation, CatalogApieMutation, CatalogQcDecision, CatalogApieOfferReclamation } = require('../models/catalogFoundation');
const { QUERY_TIMEOUT_MS, newIdentity, createDefaultCatalogOffer, runCatalogTransaction, runApieWriteTransaction } = require('./catalogFoundationService');
const { apieDraftRules: rules } = require('./catalogDraftService');
const { parseVariantOffers, saveVariantOffers, readVariantOffers } = require('./catalogVariantService');
const { normalizeSearchKeywords } = require('../utils/productSearchKeywords');
const { measurementFields } = require('../utils/catalogMeasurements');
const { offerWithSkuReservation } = require('../utils/catalogSellerSku');
const { validateCatalogPriceOrder } = require('../utils/catalogOfferPricing');
const { DEFAULT_VARIANT_KEY } = require('../utils/catalogVariantOptions');
const { MAX_WIZARD_OFFERS, MIN_RETURN_WINDOW_DAYS } = require('../utils/catalogQcPolicy');
const { hostTemplate, canonicalHash, orderedFields, only, fail } = require('../utils/catalogSchemaRules');
const { activeSchema, pinnedSchema, fenceActiveSchema, schemaView } = require('./catalogSchemaRegistryService');
const { currentClaims, loadHistory, appendClaims, loadProof } = require('./catalogClaimService');
const { compileListing, packCompilation, unpackCompilation } = require('./catalogListingCompiler');
const { fenceApieSkuMutation } = require('./catalogSkuStorage');
const { bindReviews, recordReviews } = require('./catalogApieIntelligenceService');

const patchKeys = ['claims', 'offer', 'variantAxes', 'variantOffers', 'searchKeywords', 'origin', 'delivery', 'packageContents',
  'photoIds', 'photoDetails', 'variantGalleries', 'suggestionReview'];
const offerKeys = ['sellingPricePaise', 'mrpPaise', 'floorPricePaise', 'stock', 'sellerSku', 'returnWindowDays',
  'itemMeasurements', 'packageMeasurements'];
const query = (read, session) => read.lean().session(session).maxTimeMS(QUERY_TIMEOUT_MS);
const draftId = id => {
  if (!isObjectIdOrHexString(id)) fail(400, 'Invalid draft ID.');
  return String(id).toLowerCase();
};
const summary = draft => ({ id: String(draft._id), status: draft.status, revision: draft.revision });
const expectRevision = (draft, expectedRevision) => {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) fail(400, 'An expected revision is required.');
  if (draft.revision !== expectedRevision) fail(409, 'This draft changed. Reload it before trying again.');
};
const ownedDraft = async (sellerId, id, session) => {
  const draft = await CatalogDraft.findOne({ _id: id, ...(sellerId && { sellerId }), apieSchemaId: { $exists: true } })
    .select('+searchKeywords').session(session).maxTimeMS(QUERY_TIMEOUT_MS);
  if (!draft) fail(404, 'Draft not found.');
  return draft;
};

const mutate = (sellerId, resource, operation, body, work) => {
  const { clientRequestId: requestId } = body;
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) fail(400, 'Invalid client request ID.');
  const key = { sellerId, resource, operation, requestId };
  const payloadHash = canonicalHash(body);
  return runApieWriteTransaction(async session => {
    const previous = await query(CatalogApieMutation.findOne(key), session);
    if (previous) {
      if (previous.payloadHash !== payloadHash) fail(409, 'That request ID was used with a different payload.');
      return previous.result;
    }
    await fenceApieSkuMutation(CatalogDraft.db.db, session);
    const result = await work(session);
    await new CatalogApieMutation({ ...key, payloadHash, result }).save({ session });
    return result;
  });
};

const create = (sellerId, body) => {
  only(body, ['categoryKey', 'clientRequestId'], 'create draft');
  return mutate(sellerId, 'drafts', 'create', body, async session => {
    const schema = await activeSchema(body.categoryKey, session);
    await fenceActiveSchema(schema, session);
    const { category, templateKey } = hostTemplate(schema.categoryKey);
    const product = await new CatalogProduct({ ...newIdentity('LKP'), type: 'physical', apieManaged: true,
      legacyCategory: category, templateKey }).save({ session });
    const draft = await new CatalogDraft({
      sellerId, productId: product._id, apieSchemaId: schema._id, clientRequestId: randomUUID(),
      createFingerprint: canonicalHash(body), slug: `${schema.categoryKey === 'handmade-bookmark' ? 'bookmark' : schema.categoryKey}-${product.publicId.toLowerCase()}`,
      requiresMeasurements: true, photoIds: [], photoDetails: [],
    }).save({ session });
    return { ...summary(draft), schemaVersion: schema.version };
  });
};

const readOffers = async (draft, session, schema) => {
  if (draft.variantOfferIds?.length) {
    const { category, templateKey } = hostTemplate((schema ?? await pinnedSchema(draft.apieSchemaId, session)).categoryKey);
    return readVariantOffers(draft, category, session, templateKey);
  }
  if (!draft.offerId) return [];
  const offer = await query(CatalogOffer.findOne({
    _id: draft.offerId, productId: draft.productId, sellerId: draft.sellerId, variantId: draft.variantId,
  }), session);
  const variant = await query(CatalogVariant.findOne({ _id: draft.variantId, productId: draft.productId }), session);
  if (!offer || !variant) fail(409, 'The draft contains an unavailable offer.');
  const { sellingPricePaise, mrpPaise, floorPricePaise, stock, sellerSku, returnWindowDays, currency } = offer;
  return [{ offerId: offer._id, variantId: variant._id, key: variant.key, options: {}, currency,
    sellingPricePaise, mrpPaise, floorPricePaise, stock, sellerSku, returnWindowDays, ...measurementFields(variant, offer) }];
};

const saveOffers = async (draft, schema, body, session) => {
  if (body.variantAxes !== undefined || body.variantOffers !== undefined) {
    const { category, templateKey } = hostTemplate(schema.categoryKey);
    if (body.offer !== undefined || !Array.isArray(body.variantAxes) || !body.variantAxes.length ||
      body.variantAxes.some(axis => !schema.payload.axes.some(allowed => allowed.key === axis?.key))) {
      fail(400, 'Choose the category variant axes and provide their offers.');
    }
    const variants = parseVariantOffers(category, body.variantAxes, body.variantOffers, row => {
      only(row, [...offerKeys, 'options'], 'variant offer');
      return rules.offerInput(row);
    }, templateKey);
    if (variants.rows.length > MAX_WIZARD_OFFERS) fail(400, `Enable up to ${MAX_WIZARD_OFFERS} variants.`);
    await saveVariantOffers(draft, variants, session);
    draft.variantId = undefined;
    draft.offerId = undefined;
  } else if (body.offer !== undefined) {
    only(body.offer, offerKeys, 'offer');
    const { itemMeasurements, ...input } = rules.offerInput(body.offer);
    let variant = await query(CatalogVariant.findOne({ productId: draft.productId, key: DEFAULT_VARIANT_KEY }), session);
    let offer = variant && await query(CatalogOffer.findOne({
      productId: draft.productId, sellerId: draft.sellerId, variantId: variant._id,
    }), session);
    const terms = offerWithSkuReservation({
      ...input, returnWindowDays: input.returnWindowDays ?? offer?.returnWindowDays ?? MIN_RETURN_WINDOW_DAYS,
    });
    if (offer) {
      validateCatalogPriceOrder({ ...terms,
        floorPricePaise: Object.hasOwn(terms, 'floorPricePaise') ? terms.floorPricePaise : offer.floorPricePaise });
      await CatalogOffer.updateOne({ _id: offer._id, sellerId: draft.sellerId }, { $set: terms }, { session, runValidators: true });
      if (itemMeasurements !== undefined) {
        await CatalogVariant.updateOne({ _id: variant._id, productId: draft.productId },
          { $set: { itemMeasurements } }, { session, runValidators: true });
      }
    } else {
      if (variant) {
        const reclaimed = await query(CatalogApieOfferReclamation.exists({ productId: draft.productId,
          variantId: variant._id, sellerId: draft.sellerId }), session);
        if (!reclaimed || draft.offerId) fail(409, 'The default variant is missing its offer.');
        offer = await new CatalogOffer({ ...newIdentity('LKO'), ...terms, productId: draft.productId,
          variantId: variant._id, sellerId: draft.sellerId }).save({ session });
        if (itemMeasurements !== undefined) {
          await CatalogVariant.updateOne({ _id: variant._id, productId: draft.productId },
            { $set: { itemMeasurements } }, { session, runValidators: true });
        }
      } else {
        ({ variant, offer } = await createDefaultCatalogOffer(draft.productId, { ...terms, sellerId: draft.sellerId },
          session, itemMeasurements));
      }
    }
    draft.variantId = variant._id;
    draft.offerId = offer._id;
    draft.variantOfferIds = undefined;
    draft.variantAxes = undefined;
    draft.variantGalleries = undefined;
  }
};

const saveDeclarations = async (draft, body, offers, session) => {
  if (body.origin !== undefined) {
    only(body.origin, ['countryCode', 'importedStock'], 'origin');
    draft.origin = rules.draftOrigin(body.origin);
  }
  if (body.delivery !== undefined) {
    only(body.delivery, ['dispatchCountryCode', 'scope', 'method', 'dispatchPincode', 'destinationPincodes', 'sellingStates'], 'delivery');
    draft.delivery = rules.draftDelivery(body.delivery);
  }
  if (body.packageContents !== undefined) {
    only(body.packageContents, ['kind', 'components'], 'package contents');
    if (body.packageContents.kind !== 'single') fail(400, 'Choose a single-product package.');
    draft.packageContents = rules.draftPackageContents(body.packageContents);
  }
  if (body.searchKeywords !== undefined) draft.searchKeywords = normalizeSearchKeywords(body.searchKeywords);
  const variants = draft.variantOfferIds?.length ? offers : [];
  const previousDetails = draft.photoDetails.map(row => row.toObject());
  if (body.photoIds !== undefined || body.photoDetails !== undefined) {
    const ids = rules.photoIdList(body.photoIds);
    if (!ids) fail(400, 'Supply the ordered photo IDs and their details.');
    draft.photoDetails = rules.detailList(body.photoDetails, ids, variants);
    await rules.verifyGallery(draft, ids, session, true);
    draft.photoIds = ids;
  }
  if (variants.length || draft.photoDetails.length) {
    const ids = draft.photoIds.map(String);
    const photos = rules.detailList(draft.photoDetails.map(row => ({ ...row.toObject(), photoId: String(row.photoId) })),
      ids, variants);
    const galleries = body.variantGalleries ?? draft.variantGalleries?.map(row => row.toObject()) ?? [];
    const parsed = rules.parseVariantGalleries(galleries, photos, variants, previousDetails);
    draft.variantGalleries = variants.length ? parsed : undefined;
  } else if (body.variantGalleries !== undefined) {
    fail(400, 'Configure variants and photos before assigning a gallery.');
  }
};

const draftListing = async (draft, offers, session) => {
  const found = await rules.verifyGallery(draft, draft.photoIds, session, true);
  const byId = new Map(found.map(photo => [String(photo._id), photo]));
  const photos = draft.photoDetails.map(row => {
    const photoId = String(row.photoId);
    const photo = byId.get(photoId);
    if (!photo) fail(409, 'One or more draft photo details are unavailable.');
    return { photoId, alt: row.alt, variantKeys: row.variantKeys, mimeType: photo.mimeType, byteSize: photo.byteSize, sha256: photo.sha256 };
  });
  const declarationBlocks = {
    origin: rules.originApprovalBlock(draft.origin),
    delivery: rules.deliveryApprovalBlock(draft.delivery) ||
      (draft.delivery?.method && draft.variantOfferIds?.length &&
        (draft.delivery.method !== 'seller_managed' || !draft.delivery.destinationPincodes?.length)
        ? 'For variant Offers, choose seller-managed shipping and list the covered destination PINs.' : null),
    packageContents: rules.contentsApprovalBlock(draft.packageContents),
    photos: draft.variantOfferIds?.length && photos.some(photo => !photo.variantKeys?.length)
      ? 'Move or remove photos outside the variant galleries.' : null,
  };
  return { offers: offers.map(row => ({ ...row, currency: 'INR' })), photos, declarationBlocks, searchKeywords: draft.searchKeywords,
    variantAxes: draft.variantAxes?.map(row => row.toObject()),
    variantGalleries: draft.variantGalleries?.map(row => ({ variantKey: row.variantKey, photoIds: row.photoIds.map(String) })),
    origin: draft.origin?.toObject(), delivery: draft.delivery?.toObject(), packageContents: draft.packageContents?.toObject() };
};

const evaluate = async (draft, schema, history, session, asOf, listing, revision = draft.revision) => {
  const claims = currentClaims(history);
  const proof = await loadProof(draft, claims, session, revision, asOf);
  const active = await activeSchema(schema.categoryKey, session);
  return compileListing({ schema, current: String(active._id) === String(schema._id),
    draftId: String(draft._id), revision, claims, proof, asOf, listing });
};

const patch = (sellerId, id, body) => {
  only(body, ['expectedRevision', 'clientRequestId', ...patchKeys], 'edit draft');
  if (!patchKeys.some(key => Object.hasOwn(body, key))) fail(400, 'Provide at least one draft change.');
  return mutate(sellerId, draftId(id), 'patch', body, async session => {
    const draft = await ownedDraft(sellerId, id, session);
    expectRevision(draft, body.expectedRevision);
    if (draft.status !== 'draft') fail(409, 'Only an editable draft can be updated.');
    const schema = await pinnedSchema(draft.apieSchemaId, session);
    const history = await loadHistory(draft, session);
    const reviews = await bindReviews(draft, schema, body, session);
    const asOf = new Date();
    const withdrawalsOnly = Array.isArray(body.claims) && body.claims.length > 0 &&
      body.claims.every(change => change?.withdraw === true) &&
      !patchKeys.some(key => key !== 'claims' && Object.hasOwn(body, key));
    const before = withdrawalsOnly && await evaluate(draft, schema, history, session, asOf,
      await draftListing(draft, await readOffers(draft, session, schema), session));
    const priorSize = before && before.diagnostics.find(item => item.code === 'COMPILATION_TOO_LARGE');
    await saveOffers(draft, schema, body, session);
    const offers = await readOffers(draft, session, schema);
    await saveDeclarations(draft, body, offers, session);
    const nextHistory = await appendClaims(draft, orderedFields(schema.payload), history, body.claims === undefined ? [] : body.claims,
      new Set(offers.map(row => row.variantId)), session, Boolean(priorSize), reviews.confirmations);
    // A claim-only save must still advance the draft's optimistic version.
    draft.markModified('updatedAt');
    await draft.save({ session });
    const result = await evaluate(draft, schema, nextHistory, session, asOf, await draftListing(draft, offers, session));
    const size = result.diagnostics.find(item => item.code === 'COMPILATION_TOO_LARGE');
    if (size && (!priorSize || size.bytes >= priorSize.bytes)) {
      fail(409, 'The change exceeds the supported compilation size.', { diagnostics: [size] });
    }
    const facts = new Map(result.resolvedFacts.filter(fact => !fact.variantId).map(fact => [fact.field, fact.value]));
    const categoryAttributes = Object.fromEntries(hostTemplate(schema.categoryKey).fields.filter(field => facts.has(field.key))
      .map(field => [field.key, facts.get(field.key)]));
    if (draft.variantAxes?.some(axis => Object.hasOwn(categoryAttributes, axis.key))) {
      fail(400, 'A variant axis cannot also be a shared specification.');
    }
    const projection = { categoryAttributes, title: facts.get('title'), description: facts.get('description') };
    const set = Object.fromEntries(Object.entries(projection).filter(([, value]) => value !== undefined));
    const unset = Object.fromEntries(Object.keys(projection).filter(key => projection[key] === undefined).map(key => [key, '']));
    const updated = await CatalogProduct.updateOne({ _id: draft.productId, apieManaged: true },
      { $set: set, $unset: unset }, { session });
    if (!updated.matchedCount) fail(409, 'The draft product is unavailable.');
    await recordReviews(draft, reviews, session);
    return summary(draft);
  });
};

const read = (sellerId, id) => runCatalogTransaction(async session => {
  const draft = await ownedDraft(sellerId, draftId(id), session);
  const schema = await pinnedSchema(draft.apieSchemaId, session);
  const claims = await loadHistory(draft, session);
  const listing = await draftListing(draft, await readOffers(draft, session, schema), session);
  const compiled = draft.apieCompilationId && await submittedCompilation(draft, session);
  const reviewHistory = await reviewDecisions(draft, session);
  return { ...summary(draft), schema: schemaView(schema), claims, listing, reviewHistory,
    ...(compiled && { submittedCompilation: unpackCompilation(compiled.result) }) };
});

const reviewDecisions = async (draft, session) => (await query(CatalogQcDecision.find({
  scope: 'draft', subjectId: draft._id, apieCompilationId: { $exists: true },
}).sort({ _id: -1 }).limit(20).select('outcome reason revision createdAt'), session)).map(row => ({
  outcome: row.outcome, reason: row.reason, revision: row.revision, at: row.createdAt,
}));

const submittedCompilation = async (draft, session) => {
  const compiled = await query(CatalogCompilation.findOne({
    _id: draft.apieCompilationId, draftId: draft._id, sellerId: draft.sellerId, schemaId: draft.apieSchemaId,
  }), session);
  const reviewed = ['approved', 'rejected'].includes(draft.status);
  if (!compiled || compiled.submittedRevision !== draft.revision - Number(reviewed) ||
    compiled.result?.snapshotHash !== compiled.snapshotHash || compiled.snapshotHash !== canonicalHash(compiled.result.snapshot)) {
    fail(503, 'The submitted compilation is unavailable.');
  }
  return compiled;
};

const evaluateDraft = async (draft, schema, session, asOf, revision) => {
  const offers = await readOffers(draft, session, schema);
  return evaluate(draft, schema, await loadHistory(draft, session), session, asOf, await draftListing(draft, offers, session), revision);
};

const compile = (sellerId, id, body) => {
  only(body, ['expectedRevision'], 'compile draft');
  const asOf = new Date();
  return runCatalogTransaction(async session => {
    const draft = await ownedDraft(sellerId, draftId(id), session);
    expectRevision(draft, body.expectedRevision);
    return evaluateDraft(draft, await pinnedSchema(draft.apieSchemaId, session), session, asOf);
  });
};

const submit = (sellerId, id, body) => {
  only(body, ['clientRequestId', 'expectedRevision', 'snapshotHash'], 'submit draft');
  if (typeof body.snapshotHash !== 'string' || !/^[a-f0-9]{64}$/.test(body.snapshotHash)) fail(400, 'Compile this draft before submitting it.');
  return mutate(sellerId, draftId(id), 'submit', body, async session => {
    const draft = await ownedDraft(sellerId, id, session);
    expectRevision(draft, body.expectedRevision);
    if (draft.status !== 'draft') fail(409, 'Only an editable draft can be submitted.');
    const schema = await pinnedSchema(draft.apieSchemaId, session);
    await fenceActiveSchema(schema, session);
    const result = await evaluateDraft(draft, schema, session, new Date());
    if (!result.eligible) fail(409, 'Resolve the blocking checks before submitting.', { diagnostics: result.diagnostics });
    if (result.snapshotHash !== body.snapshotHash) fail(409, 'The compilation changed. Compile this draft again.');
    const compilation = await new CatalogCompilation({
      draftId: draft._id, sellerId, schemaId: schema._id, draftRevision: draft.revision,
      submittedRevision: draft.revision + 1, snapshotHash: result.snapshotHash, result: packCompilation(result),
    }).save({ session });
    draft.apieCompilationId = compilation._id;
    draft.status = 'submitted';
    await draft.save({ session });
    return { ...summary(draft), compilationId: String(compilation._id), snapshotHash: result.snapshotHash };
  });
};

module.exports = { create, read, patch, compile, submit, ownedDraft, draftId, summary, expectRevision,
  mutate, query, evaluateDraft, submittedCompilation, readOffers, reviewDecisions };
