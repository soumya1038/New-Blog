const { CatalogOffer } = require('../models/catalogFoundation');
const { normalizeSellerSku, isValidSellerSku, skuReservationsEnabled } = require('../utils/catalogSellerSku');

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

module.exports = { requireSkuReservationConfiguration, backfillSkuReservations };
