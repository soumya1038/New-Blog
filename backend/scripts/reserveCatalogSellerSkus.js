const { parseArgs } = require('node:util');
const mongoose = require('mongoose');
const { isCatalogRehearsalUri, requireReplicaSetPrimary, requireCatalogIndexes } = require('../utils/catalogStorage');
const { backfillSkuReservations } = require('../services/catalogSkuStorage');

async function run() {
  const { values: { execute } } = parseArgs({ options: { execute: { type: 'boolean', default: false } } });
  const uri = process.env.CATALOG_SKU_RESERVATION_MONGODB_URI;
  if (!isCatalogRehearsalUri(uri)) {
    console.error('Set CATALOG_SKU_RESERVATION_MONGODB_URI to the dedicated loopback catalog rehearsal database.');
    process.exitCode = 1;
    return;
  }
  if (execute && process.env.CATALOG_PHYSICAL_PILOT_ENABLED === 'true') {
    console.error('Pause pilot writes before executing the seller SKU backfill.');
    process.exitCode = 1;
    return;
  }
  const client = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const db = client.db();
    await requireReplicaSetPrimary(db);
    if (execute) await requireCatalogIndexes(db);
    const report = await client.withSession(session => session.withTransaction(
      () => backfillSkuReservations(db, session, { execute }),
      { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
    ));
    console.log(JSON.stringify({ mode: execute ? 'execute' : 'read-only', ...report }));
    if (report.blocked) process.exitCode = 1;
  } finally {
    await client.close();
  }
}

run().catch(() => {
  console.error('Pilot SKU backfill could not be confirmed. Rerun the read-only check.');
  process.exitCode = 1;
});
