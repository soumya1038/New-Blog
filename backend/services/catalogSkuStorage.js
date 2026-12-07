const { isDeepStrictEqual } = require('node:util');
const { randomUUID } = require('node:crypto');
const { CatalogOffer, CatalogSkuCertification, CatalogSkuReadiness } = require('../models/catalogFoundation');
const { normalizeSellerSku, isValidSellerSku, skuReservationsEnabled } = require('../utils/catalogSellerSku');
const { requireCatalogModelIndexes } = require('../utils/catalogStorage');

const MAX_OFFERS = 10000;
const offerCollection = db => db.collection(CatalogOffer.collection.name);

async function inspectSkuReservations(db, session) {
  const cursor = offerCollection(db).find({}, { projection: { sellerId: 1, sellerSku: 1, sellerSkuKey: 1 }, session })
    .batchSize(100).maxTimeMS(5000);
  const seen = new Set();
  const collisions = new Set();
  const changes = [];
  let scanned = 0;
  let invalid = 0;
  for await (const offer of cursor) {
    if (++scanned > MAX_OFFERS) throw new Error('Pilot SKU reservation audit limit reached.');
    const { sellerId, sellerSku, sellerSkuKey } = offer;
    if (sellerSku == null || (typeof sellerSku === 'string' && !sellerSku.trim())) {
      if (sellerSkuKey !== undefined) invalid += 1;
      continue;
    }
    if (sellerId?._bsontype !== 'ObjectId' || !isValidSellerSku(sellerSku)) { invalid += 1; continue; }
    const key = normalizeSellerSku(sellerSku);
    const identity = JSON.stringify([String(sellerId), key]);
    if (seen.has(identity)) collisions.add(identity);
    seen.add(identity);
    if (sellerSkuKey !== key) changes.push({ _id: offer._id, key });
  }
  return { scanned, invalid, duplicateGroups: collisions.size, changes };
}

async function requireSkuReservationConfiguration(db) {
  if (!skuReservationsEnabled()) {
    const reservation = await offerCollection(db).findOne({ sellerSkuKey: { $exists: true } }, { projection: { _id: 1 }, maxTimeMS: 5000 });
    if (reservation) throw new Error('Pilot storage already has SKU reservations. Keep SKU enforcement enabled.');
    return;
  }
  const report = await inspectSkuReservations(db);
  if (report.invalid || report.duplicateGroups || report.changes.length) {
    throw new Error('Pilot seller SKU reservations need a collision-free backfill before activation.');
  }
}

async function backfillSkuReservations(db, session, { execute }) {
  const { changes, ...report } = await inspectSkuReservations(db, session);
  const blocked = Boolean(report.invalid || report.duplicateGroups);
  if (execute && !blocked && changes.length) {
    const result = await offerCollection(db).bulkWrite(changes.map(({ _id, key }) => ({
      updateOne: { filter: { _id }, update: { $set: { sellerSkuKey: key } } },
    })), { session });
    if (result.matchedCount !== changes.length) throw new Error('Catalog offers changed during the SKU backfill.');
  }
  return { ...report, blocked, pending: changes.length, updated: execute && !blocked ? changes.length : 0 };
}

const SKU_CONTRACT = 'apie-sku-v1';
const certificateCollection = db => db.collection(CatalogSkuCertification.collection.name);
const readinessCollection = db => db.collection(CatalogSkuReadiness.collection.name);
const skuValidator = {
  $and: [
    { $jsonSchema: { bsonType: 'object', properties: {
      sellerSku: { bsonType: ['string', 'null'] }, sellerSkuKey: { bsonType: 'string' },
    } } },
    { $or: [
      { sellerSkuKey: { $exists: false }, $or: [{ sellerSku: null }, { sellerSku: { $regex: '^\\s*$' } }] },
      { sellerId: { $type: 'objectId' }, sellerSku: { $regex: '\\S' }, sellerSkuKey: { $regex: '\\S' } },
    ] },
  ],
};
const currentOfferMetadata = db => db.listCollections({ name: CatalogOffer.collection.name }, { timeoutMS: 5000 }).next();
const validMetadata = metadata => metadata?.options?.validationAction === 'error' &&
  metadata.options.validationLevel === 'strict' && isDeepStrictEqual(metadata.options.validator, skuValidator);
const collectionId = metadata => metadata?.info?.uuid?.toString('hex');

// A canonical stored key and the verified unique index together prove uniqueness without retaining a set of SKUs.
async function auditCanonicalSkuReservations(db) {
  const cursor = offerCollection(db).find({}, { projection: { _id: 0, sellerId: 1, sellerSku: 1, sellerSkuKey: 1 },
    batchSize: 500, maxTimeMS: 60000 });
  let scanned = 0, invalid = 0;
  for await (const { sellerId, sellerSku, sellerSkuKey } of cursor) {
    scanned++;
    if (sellerSku == null || (typeof sellerSku === 'string' && !sellerSku.trim())) {
      if (sellerSkuKey !== undefined) invalid++;
    } else if (sellerId?._bsontype !== 'ObjectId' || !isValidSellerSku(sellerSku) ||
      sellerSkuKey !== normalizeSellerSku(sellerSku)) invalid++;
  }
  return { scanned, invalid };
}

async function requireApieSkuCertification(db) {
  const state = await readinessCollection(db).findOne({ _id: SKU_CONTRACT }, {
    projection: { outcome: 1, collectionId: 1 }, maxTimeMS: 5000,
  });
  if (state?.outcome !== 'verified') throw new Error('Catalog Offer storage requires a verified APIE SKU reconciliation.');
  const metadata = await currentOfferMetadata(db);
  if (!validMetadata(metadata) || !state.collectionId || state.collectionId !== collectionId(metadata)) {
    throw new Error('Catalog Offer storage requires a verified APIE SKU reconciliation.');
  }
  await requireCatalogModelIndexes(db, CatalogOffer, true);
}

async function certifyApieSkuReservations(client, actorRef) {
  const db = client.db();
  const events = certificateCollection(db);
  const state = readinessCollection(db);
  const runId = randomUUID();
  const record = (outcome, details = {}) => client.withSession(session => session.withTransaction(async () => {
    const marker = { _id: SKU_CONTRACT, runId, outcome, ...(details.collectionId && { collectionId: details.collectionId }) };
    if (outcome === 'pending') {
      await state.replaceOne({ _id: SKU_CONTRACT }, marker, { upsert: true, session });
    } else {
      const updated = await state.replaceOne({ _id: SKU_CONTRACT, runId, outcome: 'pending' }, marker, { session });
      if (!updated.matchedCount) throw new Error('A more recent reconciliation superseded this run.');
    }
    await events.insertOne({ contract: SKU_CONTRACT, runId, actorRef, outcome, createdAt: new Date(), ...details }, { session });
  }, { writeConcern: { w: 'majority' } }));
  await record('pending');
  await requireCatalogModelIndexes(db, CatalogOffer, true);
  const before = await currentOfferMetadata(db);
  if (!before || (Object.keys(before.options?.validator || {}).length && !validMetadata(before))) {
    throw new Error('Existing Offer validation differs. Review it before installing APIE SKU validation.');
  }
  if (!validMetadata(before)) {
    await db.command({ collMod: CatalogOffer.collection.name, validator: skuValidator,
      validationLevel: 'strict', validationAction: 'error', writeConcern: { w: 'majority' } }, { timeoutMS: 5000 });
  }
  const report = await auditCanonicalSkuReservations(db);
  await requireCatalogModelIndexes(db, CatalogOffer, true);
  const offerCollectionId = collectionId(await currentOfferMetadata(db));
  if (!offerCollectionId || offerCollectionId !== collectionId(before)) throw new Error('Offer storage changed during reconciliation.');
  await record(report.invalid ? 'invalid' : 'verified', { ...report, collectionId: offerCollectionId });
  return report;
}

module.exports = { requireSkuReservationConfiguration, backfillSkuReservations, requireApieSkuCertification,
  certifyApieSkuReservations, auditCanonicalSkuReservations };
