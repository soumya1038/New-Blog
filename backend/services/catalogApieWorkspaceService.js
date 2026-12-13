const { CatalogDraft, CatalogProduct, CatalogPhoto, CatalogListing, CatalogQcDecision } = require('../models/catalogFoundation');
const User = require('../models/User');
const { newIdentity, runCatalogTransaction, QUERY_TIMEOUT_MS } = require('./catalogFoundationService');
const { apieDraftRules: rules } = require('./catalogDraftService');
const { draftId, summary, ownedDraft, expectRevision, query, mutate, submittedCompilation, readOffers, evaluateDraft,
  reviewDecisions } = require('./catalogApieDraftService');
const { activeSchema, pinnedSchema, fenceActiveSchema } = require('./catalogSchemaRegistryService');
const { unpackCompilation } = require('./catalogListingCompiler');
const { evidenceStates, approvedEvidence, scheduleExpiry } = require('./catalogApieEvidenceService');
const { approvedDecision, assessApproval } = require('./catalogApieGovernanceService');
const { hostTemplate, canonicalHash, only, fail } = require('../utils/catalogSchemaRules');
const { EVIDENCE_FIELDS, MAX_CATALOG_PHOTOS, MIN_WIZARD_PHOTOS, MAX_WIZARD_OFFERS,
  MIN_RETURN_WINDOW_DAYS } = require('../utils/catalogQcPolicy');
const { MAX_VARIANT_AXES } = require('../utils/catalogVariantOptions');
const { variantOfferSnapshots } = require('../utils/catalogListingAccuracy');

const limits = { maxPhotos: MAX_CATALOG_PHOTOS, minPhotos: MIN_WIZARD_PHOTOS, maxOffers: MAX_WIZARD_OFFERS,
  maxAxes: MAX_VARIANT_AXES, minReturnWindowDays: MIN_RETURN_WINDOW_DAYS };
const reviewStatuses = ['submitted', 'approved', 'rejected'];
const list = async (sellerId, { before, status = 'submitted', submissionsOnly }) => {
  if (!sellerId && !reviewStatuses.includes(status)) fail(400, 'Select a review queue.');
  const filter = { ...(sellerId ? { sellerId, ...(submissionsOnly === 'true' && { status: { $in: reviewStatuses } }) }
    : { status }), apieSchemaId: { $type: 'objectId' },
    ...(before !== undefined && { _id: { $lt: draftId(before) } }) };
  const pageSize = 20;
  const rows = await CatalogDraft.find(filter).select('productId status revision updatedAt').sort({ _id: -1 }).limit(pageSize + 1)
    .populate({ path: 'productId', select: 'title', options: { maxTimeMS: QUERY_TIMEOUT_MS } }).lean().maxTimeMS(QUERY_TIMEOUT_MS);
  return { items: rows.slice(0, pageSize).map(row => ({
    ...summary(row), title: row.productId?.title || 'Untitled listing', updatedAt: row.updatedAt,
  })), before: rows.length > pageSize ? String(rows[pageSize - 1]._id) : null, limits };
};

const reopen = (sellerId, id, body) => {
  only(body, ['clientRequestId', 'expectedRevision'], 'reopen draft');
  return mutate(sellerId, draftId(id), 'reopen', body, async session => {
    const draft = await ownedDraft(sellerId, id, session);
    expectRevision(draft, body.expectedRevision);
    if (draft.status !== 'rejected') fail(409, 'Only a rejected draft can be reopened.');
    await submittedCompilation(draft, session);
    draft.status = 'draft';
    draft.apieCompilationId = undefined;
    await draft.save({ session });
    return summary(draft);
  });
};

const media = (sellerId, id) => runCatalogTransaction(async session => {
  const draft = await ownedDraft(sellerId, draftId(id), session);
  const photos = await query(CatalogPhoto.find({ draftId: draft._id, sellerId })
    .select('mimeType byteSize').sort({ _id: -1 }).limit(MAX_CATALOG_PHOTOS * 3), session);
  return photos.map(photo => ({ id: String(photo._id), mimeType: photo.mimeType, byteSize: photo.byteSize }));
});

const upload = (sellerId, id, body, file) => {
  only({ ...body }, ['clientRequestId', 'expectedRevision'], 'photo upload');
  const data = rules.catalogPhotoData(file);
  const expectedRevision = /^\d+$/.test(body.expectedRevision || '') ? Number(body.expectedRevision) : undefined;
  return mutate(sellerId, draftId(id), 'photo', { clientRequestId: body.clientRequestId, expectedRevision, sha256: data.sha256 }, async session => {
    const draft = await ownedDraft(sellerId, id, session);
    expectRevision(draft, expectedRevision);
    if (draft.status !== 'draft') fail(409, 'Only an editable draft can receive photos.');
    const existing = await query(CatalogPhoto.findOne({ draftId: draft._id, sellerId, sha256: data.sha256 }).select('_id'), session);
    if (existing) return { id: String(existing._id) };
    const photo = await new CatalogPhoto({ draftId: draft._id, sellerId, uploadKey: body.clientRequestId, ...data }).save({ session });
    return { id: String(photo._id) };
  });
};

const reviewable = async (id, session) => {
  const draft = await ownedDraft(null, draftId(id), session);
  if (!['submitted', 'rejected', 'approved'].includes(draft.status)) fail(404, 'No reviewable submission.');
  return draft;
};

const reviewFields = (draft, compilation) => {
  const { listing, resolvedFacts, categoryKey } = compilation.result.snapshot;
  const { category, templateKey, fields } = hostTemplate(categoryKey);
  const facts = Object.fromEntries(resolvedFacts.filter(fact => !fact.variantId).map(fact => [fact.field, fact.value]));
  const product = { title: facts.title, description: facts.description, legacyCategory: category, templateKey,
    categoryAttributes: Object.fromEntries(fields.filter(field => Object.hasOwn(facts, field.key))
      .map(field => [field.key, facts[field.key]])) };
  const [offer] = listing.offers;
  return rules.listingFields(draft, product, offer, draft.variantOfferIds?.length ? listing.offers : undefined,
    { itemMeasurements: offer.itemMeasurements, packageMeasurements: offer.packageMeasurements });
};

const reviewView = (id) => runCatalogTransaction(async session => {
  const draft = await reviewable(id, session);
  const compiled = await submittedCompilation(draft, session);
  const categoryKey = compiled.result.snapshot.categoryKey;
  const currentSchema = String((await activeSchema(categoryKey, session))._id) === String(compiled.schemaId);
  const evidence = currentSchema && draft.status === 'submitted' ? await rules.readEvidence(draft, reviewFields(draft, compiled), session) : [];
  const states = await evidenceStates(draft._id, evidence.map(row => String(row._id)), new Date(), session);
  return {
    ...summary(draft), submittedRevision: compiled.submittedRevision, category: hostTemplate(categoryKey).label, currentSchema,
    compiled: unpackCompilation(compiled.result), history: await reviewDecisions(draft, session),
    evidence: evidence.filter(row => states.get(String(row._id))?.code === null).map(({ _id, kind, label, sourceVersion, categoryCompliance }) => ({
      id: String(_id), kind, label, sourceVersion,
      ...(categoryCompliance && { outcome: categoryCompliance.checks.some(check => check.outcome === 'passed') ? 'passed' : 'not_applicable' }),
    })),
  };
});

const verifiedPrivateApproval = async (draft, compiled, session, readActiveSchema) => {
  if (draft.status !== 'approved' || !draft.lastDecisionId || !draft.listingIds?.length) fail(404, 'Approved preview is unavailable.');
  const audit = await approvedDecision(draft, compiled, session);
  if (!audit) fail(404, 'Approved preview is unavailable.');
  const { codes, states } = await assessApproval(draft, compiled, audit, new Date(), session, readActiveSchema);
  if (codes.length) fail(409, 'This approval needs revalidation.', { codes });
  const listings = await query(CatalogListing.find({
    _id: { $in: draft.listingIds }, 'approval.source': 'apie_private', 'approval.decisionId': audit._id,
    'approval.fingerprint': compiled.snapshotHash,
  }), session);
  if (listings.length !== draft.listingIds.length || listings.length !== compiled.result.snapshot.listing.offers.length ||
    compiled.result.snapshot.listing.offers.some(offer => !listings.some(row => row.offerId === offer.offerId))) {
    fail(404, 'Approved preview is unavailable.');
  }
  const expiresAt = [...states.values()].reduce((earliest, state) =>
    state.expiresAt && (!earliest || state.expiresAt < earliest) ? state.expiresAt : earliest, null);
  return { listings, expiresAt };
};

const privateListings = async (draft, compiled, session) => (await verifiedPrivateApproval(draft, compiled, session)).listings;

const preview = (actor, id, reviewer = false) => runCatalogTransaction(async session => {
  const draft = await ownedDraft(reviewer ? null : actor, draftId(id), session);
  if (draft.status !== 'approved') fail(404, 'Approved preview is unavailable.');
  const compiled = await submittedCompilation(draft, session);
  const listings = await privateListings(draft, compiled, session);
  const { resolvedFacts, listing } = compiled.result.snapshot;
  return {
    revision: compiled.submittedRevision, snapshotHash: compiled.snapshotHash,
    facts: resolvedFacts.map(({ field, value, variantId }) => ({ field, value, variantId })),
    offers: listing.offers.map(({ offerId, options, sellingPricePaise, mrpPaise, returnWindowDays, itemMeasurements, packageMeasurements }) => {
      const row = listings.find(item => item.offerId === offerId);
      return { listingId: row.publicId, options, sellingPricePaise, mrpPaise, returnWindowDays, itemMeasurements, packageMeasurements,
        photos: (row.photoDetails || []).map(({ photoId, alt }) => ({ id: String(photoId), alt })) };
    }),
  };
});

const photo = (actor, id, photoId, mode) => runCatalogTransaction(async session => {
  const sellerId = mode === 'review' || mode === 'admin-preview' ? null : actor;
  const draft = await ownedDraft(sellerId, draftId(id), session);
  const requested = draftId(photoId);
  if (mode) {
    if (!['submitted', 'rejected', 'approved'].includes(draft.status)) fail(404, 'Photo not found.');
    const compiled = await submittedCompilation(draft, session);
    const allowed = mode === 'review' ? compiled.result.snapshot.listing.photos.some(row => row.photoId === requested)
      : (await privateListings(draft, compiled, session)).some(row => row.photoIds.some(photoId => String(photoId) === requested));
    if (!allowed) fail(404, 'Photo not found.');
  }
  return rules.readDraftPhoto(draft, requested, session);
});

const review = (reviewerId, id, body) => {
  only(body, ['clientRequestId', 'expectedRevision', 'snapshotHash', 'outcome', 'reason', 'evidence', 'compliance'], 'review');
  const { outcome } = body;
  if (!['approved', 'rejected'].includes(outcome)) fail(400, 'Choose a review outcome.');
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (outcome === 'rejected' && (!reason || reason.length > 500 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(reason))) {
    fail(400, 'Enter a rejection reason of up to 500 characters.');
  }
  if (outcome === 'approved') only(body.evidence, Object.keys(EVIDENCE_FIELDS), 'review evidence');
  return mutate(reviewerId, draftId(id), 'review', body, async session => {
    const draft = await reviewable(id, session);
    if (String(draft.sellerId) === String(reviewerId)) fail(403, 'You cannot review your own listing.');
    expectRevision(draft, body.expectedRevision);
    if (draft.status !== 'submitted') fail(409, 'Only a submitted listing can be reviewed.');
    const compiled = await submittedCompilation(draft, session);
    if (body.snapshotHash !== compiled.snapshotHash) fail(409, 'The submitted snapshot changed. Reload the review.');
    const schema = await pinnedSchema(draft.apieSchemaId, session);
    const listing = compiled.result.snapshot.listing;
    let linkedEvidence;
    let checks;
    if (outcome === 'approved') {
      await fenceActiveSchema(schema, session);
      const result = await evaluateDraft(draft, schema, session, new Date(), compiled.draftRevision);
      if (!result.eligible || result.snapshotHash !== compiled.snapshotHash) {
        fail(409, 'This listing changed or no longer meets its requirements.', { diagnostics: result.diagnostics });
      }
      const eligibleSeller = await User.exists({ _id: draft.sellerId, isSeller: true, isActive: true, isVerified: true,
        isGuest: { $ne: true }, suspendedUntil: { $not: { $gt: new Date() } } }).session(session).maxTimeMS(QUERY_TIMEOUT_MS);
      if (!eligibleSeller) fail(409, 'The seller account is no longer eligible.');
      const projection = await query(CatalogProduct.findOne({ _id: draft.productId, apieManaged: true }), session);
      const fields = reviewFields(draft, compiled);
      const projectionHash = product => canonicalHash([product?.title, product?.description, product?.categoryAttributes || {}]);
      if (!projection || projectionHash(projection) !== projectionHash(fields)) fail(409, 'The Product projection changed.');
      const variants = draft.variantOfferIds?.length ? await readOffers(draft, session, schema) : [];
      rules.requireWizardSubmission(draft, variants);
      linkedEvidence = await rules.linkEvidence(draft, fields, { ...body.evidence, compliance: body.compliance }, session);
      const validity = await approvedEvidence(draft, compiled, { linkedEvidence }, new Date(), session);
      if (validity.codes.length) fail(409, 'One or more evidence records need review.', { codes: validity.codes });
      for (const [id, { expiresAt }] of validity.states) {
        if (expiresAt) await scheduleExpiry(draft._id, id, expiresAt, session);
      }
      checks = [
        { check: 'seller_store', outcome: 'passed', evidenceRef: body.evidence.sellerEvidence },
        { check: 'listing_accuracy', outcome: 'passed', evidenceRef: body.evidence.qualityEvidence },
        { check: 'product_identity', outcome: 'not_applicable', evidenceRef: 'new_catalog_product' },
        { check: 'category_compliance', outcome: body.compliance, evidenceRef: body.evidence.complianceEvidence },
      ];
    }
    const audit = await new CatalogQcDecision({
      eventKey: `apie-review:${draft.id}:${draft.revision}`, scope: 'draft', subjectId: draft._id, revision: draft.revision,
      apieCompilationId: compiled._id, apieSnapshotHash: compiled.snapshotHash, policyVersion: schema.payload.policyVersion,
      fingerprint: compiled.snapshotHash, actorRef: String(reviewerId), outcome, reason: outcome === 'rejected' ? reason : undefined,
      photoIds: draft.photoIds, photoDetails: draft.photoDetails, variantGalleries: draft.variantGalleries, origin: draft.origin,
      delivery: draft.delivery, packageContents: draft.packageContents, templateKey: hostTemplate(schema.categoryKey).templateKey,
      variantOffers: variantOfferSnapshots(listing.offers), linkedEvidence, checks,
    }).save({ session });
    if (outcome === 'approved') {
      const listings = [];
      for (const offer of listing.offers) {
        const gallery = rules.galleryFor(draft.photoDetails, draft.variantOfferIds?.length ? offer.key : null, draft.variantGalleries);
        const identity = newIdentity('LKL');
        const row = await new CatalogListing({ ...identity, offerId: offer.offerId, version: 1,
          slug: `${draft.slug}-${identity.publicId.toLowerCase()}`,
          photoIds: gallery.map(entry => entry.photoId),
          photoDetails: gallery.map(({ photoId, alt }) => ({ photoId, alt })),
          origin: draft.origin, delivery: draft.delivery, packageContents: draft.packageContents,
          approval: { source: 'apie_private', policyVersion: schema.payload.policyVersion, fingerprint: compiled.snapshotHash, decisionId: audit._id },
        }).save({ session });
        listings.push(row._id);
      }
      draft.listingIds = listings;
    }
    draft.lastDecisionId = audit._id;
    draft.status = outcome;
    await draft.save({ session });
    return summary(draft);
  });
};

module.exports = { limits, list, reopen, media, upload, photo, reviewView, review, preview, reviewFields, verifiedPrivateApproval };
