const { parseArgs } = require('node:util');
const mongoose = require('mongoose');
const { isCatalogRehearsalUri, requireReplicaSetPrimary, requireCatalogIndexes } = require('../utils/catalogStorage');
const { backfillSkuReservations, isMaintenanceId } = require('../services/catalogSkuStorage');

async function run() {
  const { values: { execute, 'maintenance-id': maintenanceId } } = parseArgs({ options: {
    execute: { type: 'boolean', default: false }, 'maintenance-id': { type: 'string' },
  } });
  const uri = process.env.CATALOG_SKU_RESERVATION_MONGODB_URI;
  if (!isCatalogRehearsalUri(uri)) {
    console.error('Set CATALOG_SKU_RESERVATION_MONGODB_URI to the dedicated loopback catalog rehearsal database.');
    process.exitCode = 1;
    return;
  }
  if (execute && [process.env.CATALOG_PHYSICAL_PILOT_ENABLED, process.env.CATALOG_APIE_ENABLED].includes('true')) {
    console.error('Pause catalog writes before executing the seller SKU backfill.');
    process.exitCode = 1;
    return;
  }
  if (maintenanceId !== undefined && (!execute || !isMaintenanceId(maintenanceId))) {
    throw new Error('Pass a current maintenance ID with --execute.');
  }
  const client = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const db = client.db();
    await requireReplicaSetPrimary(db);
    if (execute) await requireCatalogIndexes(db);
    const report = await client.withSession(session => session.withTransaction(
      () => backfillSkuReservations(db, session, { execute, maintenanceId }),
      { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
    ));
    console.log(JSON.stringify({ mode: execute ? 'execute' : 'read-only', ...report }));
    if (report.blocked) process.exitCode = 1;
  } finally {
    await client.close();
  }
}

run().catch(error => {
  console.error('[catalog-sku-backfill]', error.name === 'Error' ? error.message : error.codeName || error.name);
  process.exitCode = 1;
});
