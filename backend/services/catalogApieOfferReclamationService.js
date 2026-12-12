const { createHash } = require('node:crypto');
const models = require('../models/catalogFoundation');
const { fenceApieSkuMutation, requireApieSkuCertification } = require('./catalogSkuStorage');
const { requireCatalogModelIndexes, requireReplicaSetPrimary } = require('../utils/catalogStorage');

const MAX_BATCH = 20;
const MIN_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const queryLimit = 5000;
const publicOfferPattern = /^LKO-[0-9A-HJKMNP-TV-Z]{8}-[0-9A-HJKMNP-TV-Z]{5}-\d{2}$/;
const reclaimerIndexes = [models.CatalogDraft, models.CatalogListing, models.CatalogCheckout, models.CatalogCartSelection,
  models.CatalogQcDecision, models.CatalogCompilation, models.CatalogEvidenceReference, models.LegacyCatalogLink,
  models.CatalogApieOfferReclamation];

const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const dateBefore = (value, before) => value instanceof Date && value < before;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function validate({ offerIds, cutoff, actorRef, apply }) {
  if (!Array.isArray(offerIds) || !offerIds.length || offerIds.length > MAX_BATCH ||
      new Set(offerIds).size !== offerIds.length || offerIds.some(id => typeof id !== 'string' || !publicOfferPattern.test(id))) {
    fail('INVALID_OFFER_IDS', 'Choose up to 20 distinct public Offer IDs.');
  }
  if (!(cutoff instanceof Date) || !Number.isFinite(cutoff.getTime()) || cutoff.getTime() > Date.now() - MIN_AGE_MS) {
    fail('INVALID_CUTOFF', 'Choose a UTC cutoff at least 30 days in the past.');
  }
  if (typeof actorRef !== 'string' || !/^[\w.@-]{1,80}$/.test(actorRef)) fail('INVALID_OPERATOR', 'Enter an operator identifier.');
  if (apply !== undefined && !/^[a-f0-9]{64}$/.test(apply)) fail('INVALID_PLAN', 'Supply the reviewed plan hash.');
}

async function inspectOffer(read, publicId, cutoff) {
  const lookup = (name, filter) => read(name).findOne(filter, { projection: { _id: 1 } });
  const offer = await read('CatalogOffer').findOne({ publicId });
  const block = reason => ({ offerId: publicId, reason });
  if (!offer) return block('NOT_FOUND');
  if (!dateBefore(offer.updatedAt, cutoff) || !dateBefore(offer.createdAt, cutoff)) return block('RECENT_OFFER');
  const { _id, sellerId, productId, variantId } = offer;
  const [draft, extra] = await read('CatalogDraft').find({ productId }).limit(2).toArray();
  if (extra || !draft?.apieSchemaId || !draft.sellerId?.equals(sellerId) ||
      !await lookup('CatalogProduct', { _id: productId, apieManaged: true, type: 'physical' }) ||
      !await lookup('CatalogVariant', { _id: variantId, productId })) return block('OUTSIDE_APIE_SCOPE');
  if (draft.status !== 'draft' || draft.apieCompilationId || draft.lastDecisionId || draft.listingId ||
      draft.listingIds?.length || draft.decisions?.length || draft.publicationHoldDecisionId) return block('REVIEW_HISTORY');
  if (!dateBefore(draft.updatedAt, cutoff)) return block('RECENT_DRAFT');
  if (await lookup('CatalogDraft', { $or: [{ offerId: _id }, { variantOfferIds: _id }] })) return block('ATTACHED_TO_DRAFT');

  // Protect every historical receipt, even if the reservation failed, and any current cart.
  if (await lookup('CatalogListing', { offerId: _id })) return block('LISTING_REFERENCE');
  if (await lookup('CatalogCheckout', { offerId: _id })) return block('CHECKOUT_REFERENCE');
  if (await lookup('CatalogCartSelection', { offerId: publicId })) return block('CART_REFERENCE');
  if (await lookup('LegacyCatalogLink', { $or: [{ offerId: _id }, { productId }] }) ||
      await lookup('CatalogRegionalPromotion', { _id })) return block('COMMERCE_REFERENCE');
  if (await lookup('CatalogCompilation', { draftId: draft._id }) ||
      await lookup('CatalogEvidenceReference', { draftId: draft._id }) ||
      await lookup('CatalogQcDecision', { $or: [{ scope: 'draft', subjectId: draft._id }, { 'variantOffers.offerId': _id }] })) {
    return block('REVIEW_HISTORY');
  }
  return {
    offerId: publicId, offer, draftId: draft._id,
    version: [offer._id, String(draft._id), draft.revision, draft.updatedAt, offer.updatedAt, offer.sellerSkuKey],
  };
}

async function reclaimOffers(client, input) {
  validate(input);
  const { cutoff, actorRef, apply } = input;
  const ids = [...input.offerIds].sort();
  const db = client.db();
  await requireReplicaSetPrimary(db);
  await requireApieSkuCertification(db);
  for (const model of reclaimerIndexes) await requireCatalogModelIndexes(db, model, true);
  return client.withSession(session => session.withTransaction(async () => {
    const options = { session, maxTimeMS: queryLimit };
    const read = name => {
      const collection = db.collection(models[name].collection.name);
      return {
        find: filter => collection.find(filter, options),
        findOne: (filter, opts) => collection.findOne(filter, { ...options, ...opts }),
      };
    };
    const audit = db.collection(models.CatalogApieOfferReclamation.collection.name);
    if (apply) {
      const previous = await audit.find({ planHash: apply }, options).limit(MAX_BATCH + 1).toArray();
      if (previous.length) {
        if (previous.length !== ids.length || previous.some(row => row.actorRef !== actorRef ||
            row.cutoff.getTime() !== cutoff.getTime() || !ids.includes(row.publicOfferId))) {
          fail('PLAN_MISMATCH', 'This plan was executed with different parameters.');
        }
        return { outcome: 'replayed', planHash: apply, reclaimed: ids.length };
      }
      // APIE draft saves, approval and checkout share this fence. A concurrent write retries the full check.
      await fenceApieSkuMutation(db, session);
    }
    const found = [];
    for (const id of ids) found.push(await inspectOffer(read, id, cutoff));
    const blocked = found.filter(row => row.reason).map(({ offerId, reason }) => ({ offerId, reason }));
    const planHash = blocked.length ? null : digest([actorRef, cutoff, ids, found.map(row => row.version)]);
    if (!apply) return { outcome: 'preview', planHash, eligible: found.filter(row => !row.reason).map(row => row.offerId), blocked };
    if (apply !== planHash) fail('PLAN_CHANGED', 'Reclamation candidates changed. Review a fresh preview.');
    for (const { offer, draftId } of found) {
      const { _id, publicId: publicOfferId, sellerId, productId, variantId } = offer;
      const deleted = await db.collection(models.CatalogOffer.collection.name).deleteOne({ _id, sellerId, productId, variantId }, options);
      if (deleted.deletedCount !== 1) fail('OFFER_CHANGED', 'An Offer changed. Review a fresh preview.');
      await audit.insertOne({ _id, publicOfferId, sellerId, productId, variantId, draftId, planHash, actorRef, cutoff,
        createdAt: new Date() }, options);
    }
    return { outcome: 'reclaimed', planHash, reclaimed: found.length };
  }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }));
}

module.exports = { reclaimOffers };
