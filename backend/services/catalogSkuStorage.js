const { isDeepStrictEqual } = require('node:util');
const { randomUUID } = require('node:crypto');
const { CatalogOffer, CatalogSchemaFence, CatalogSkuCertification, CatalogSkuReadiness } = require('../models/catalogFoundation');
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

async function backfillSkuReservations(db, session, { execute, maintenanceId }) {
  if (execute) {
    const state = await readApieSkuStateForMaintenance(db, session);
    if (state || maintenanceId) {
      requireMaintenance(state, maintenanceId);
      await touchSkuFence(db, session);
    }
  }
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
const FENCE_PROTOCOL = 1;
const certificationRequired = 'Catalog Offer storage requires a verified APIE SKU reconciliation.';
const certificateCollection = db => db.collection(CatalogSkuCertification.collection.name);
const readinessCollection = db => db.collection(CatalogSkuReadiness.collection.name);
const fenceCollection = db => db.collection(CatalogSchemaFence.collection.name);
const readApieSkuState = (db, session) => readinessCollection(db).findOne({ _id: SKU_CONTRACT }, {
  ...(session ? { session } : { readConcern: { level: 'majority' } }), maxTimeMS: 5000,
});
async function readApieSkuStateForMaintenance(db, session) {
  try {
    return await readApieSkuState(db, session);
  } catch (error) {
    if (error.code !== 13) throw error;
    // An unreadable marker cannot be treated as an absent marker.
    throw new Error('The operator needs find on SKU readiness. Ask the fixture role administrator to run --grant-sku-readiness-read for this role.');
  }
}
const withSkuTransaction = (client, work) => client.withSession(session => session.withTransaction(
  () => work(session), { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
));
const isMaintenanceId = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);

async function touchSkuFence(db, session, upsert = false) {
  const result = await fenceCollection(db).updateOne({ _id: SKU_CONTRACT },
    { $inc: { fence: 1 } }, { session, upsert });
  if (!result.matchedCount && !result.upsertedCount) {
    throw Object.assign(new Error(certificationRequired), { statusCode: 503 });
  }
}

function requireMaintenance(state, maintenanceId, provisioningId) {
  if (state?.outcome !== 'maintenance' || !isMaintenanceId(maintenanceId) || state.runId !== maintenanceId ||
    state.provisioningId !== provisioningId) {
    throw new Error('An open APIE SKU maintenance window with the current maintenance ID is required.');
  }
}

async function beginApieSkuMaintenance(client, actorRef, recover = false) {
  const db = client.db();
  const runId = randomUUID();
  await withSkuTransaction(client, async session => {
    const previous = await readApieSkuState(db, session);
    if (['maintenance', 'pending'].includes(previous?.outcome) && !recover) {
      throw new Error('SKU maintenance or certification is already open. Explicitly recover an interrupted window.');
    }
    await touchSkuFence(db, session, true);
    await readinessCollection(db).replaceOne({ _id: SKU_CONTRACT },
      { _id: SKU_CONTRACT, runId, outcome: 'maintenance', fenceProtocol: FENCE_PROTOCOL }, { session, upsert: true });
    await certificateCollection(db).insertOne({
      contract: SKU_CONTRACT, runId, actorRef, outcome: 'maintenance', createdAt: new Date(),
    }, { session });
  });
  return { maintenanceId: runId };
}

// Index DDL cannot share the transaction. The durable job ID keeps certification and other
// maintenance jobs closed until provisioning finishes or an operator recovers the window.
async function provisionUnderApieSkuMaintenance(client, setupDb, maintenanceId, work) {
  const db = client.db();
  const provisioningId = randomUUID();
  await withSkuTransaction(client, async session => {
    requireMaintenance(await readApieSkuState(db, session), maintenanceId);
    await touchSkuFence(db, session);
    await readinessCollection(db).updateOne({ _id: SKU_CONTRACT }, { $set: { provisioningId } }, { session });
  });
  requireMaintenance(await readApieSkuState(setupDb), maintenanceId, provisioningId);
  await work();
  await withSkuTransaction(client, async session => {
    requireMaintenance(await readApieSkuState(db, session), maintenanceId, provisioningId);
    await touchSkuFence(db, session);
    await readinessCollection(db).updateOne({ _id: SKU_CONTRACT }, { $unset: { provisioningId: '' } }, { session });
  });
}

async function fenceApieSkuMutation(db, session) {
  const state = await readApieSkuState(db, session);
  if (state?.outcome !== 'verified' || state.fenceProtocol !== FENCE_PROTOCOL) {
    throw Object.assign(new Error(certificationRequired), { statusCode: 503 });
  }
  await touchSkuFence(db, session);
}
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
  const state = await readApieSkuState(db);
  if (state?.outcome !== 'verified' || state.fenceProtocol !== FENCE_PROTOCOL) throw new Error(certificationRequired);
  const metadata = await currentOfferMetadata(db);
  if (!validMetadata(metadata) || !state.collectionId || state.collectionId !== collectionId(metadata)) {
    throw new Error(certificationRequired);
  }
  if (!await fenceCollection(db).findOne({ _id: SKU_CONTRACT }, { projection: { _id: 1 }, maxTimeMS: 5000 })) {
    throw new Error(certificationRequired);
  }
  await requireCatalogModelIndexes(db, CatalogOffer, true);
}

async function certifyApieSkuReservations(client, actorRef, maintenanceId) {
  const db = client.db();
  const events = certificateCollection(db);
  const state = readinessCollection(db);
  const runId = randomUUID();
  const record = (outcome, details = {}) => withSkuTransaction(client, async session => {
    const marker = { _id: SKU_CONTRACT, runId, outcome, fenceProtocol: FENCE_PROTOCOL,
      ...(details.collectionId && { collectionId: details.collectionId }) };
    if (outcome === 'pending') {
      const previous = await readApieSkuState(db, session);
      if (previous?.outcome === 'pending') throw new Error('Recover the interrupted SKU certification before starting another.');
      if (previous?.outcome === 'invalid') throw new Error('Open a SKU maintenance window to repair an invalid certification.');
      if (previous?.outcome === 'maintenance' || maintenanceId) requireMaintenance(previous, maintenanceId);
      await touchSkuFence(db, session, true);
      await state.replaceOne({ _id: SKU_CONTRACT }, marker, { upsert: true, session });
    } else {
      await touchSkuFence(db, session);
      const updated = await state.replaceOne({ _id: SKU_CONTRACT, runId, outcome: 'pending' }, marker, { session });
      if (!updated.matchedCount) throw new Error('A more recent reconciliation superseded this run.');
    }
    await events.insertOne({ contract: SKU_CONTRACT, runId, actorRef, outcome, createdAt: new Date(), ...details }, { session });
  });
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
  const after = await currentOfferMetadata(db);
  const offerCollectionId = collectionId(after);
  if (!validMetadata(after) || !offerCollectionId || offerCollectionId !== collectionId(before)) {
    throw new Error('Offer storage changed during reconciliation.');
  }
  await record(report.invalid ? 'invalid' : 'verified', { ...report, collectionId: offerCollectionId });
  return report;
}

module.exports = { requireSkuReservationConfiguration, backfillSkuReservations, requireApieSkuCertification,
  certifyApieSkuReservations, auditCanonicalSkuReservations, beginApieSkuMaintenance, isMaintenanceId, readApieSkuState,
  readApieSkuStateForMaintenance, provisionUnderApieSkuMaintenance, fenceApieSkuMutation };
