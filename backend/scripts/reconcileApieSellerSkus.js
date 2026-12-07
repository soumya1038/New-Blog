const mongoose = require('mongoose');
const { isCatalogRehearsalUri, requireReplicaSetPrimary } = require('../utils/catalogStorage');
const { certifyApieSkuReservations, auditCanonicalSkuReservations } = require('../services/catalogSkuStorage');

async function main() {
  const args = process.argv.slice(2);
  const certify = args[0] === '--certify';
  const actor = args[1];
  const uri = process.env.CATALOG_APIE_SKU_MONGODB_URI;
  if (!['development', 'test'].includes(process.env.NODE_ENV) || !isCatalogRehearsalUri(uri) ||
    (args.length && (!certify || args.length !== 2 || !/^[\w.@-]{1,80}$/.test(actor || '')))) {
    throw new Error('Use a dedicated loopback fixture. For certification pass --certify <operator-id>.');
  }
  if (certify && [process.env.CATALOG_APIE_ENABLED, process.env.CATALOG_PHYSICAL_PILOT_ENABLED].includes('true')) {
    throw new Error('Stop catalog writers before certifying SKU storage.');
  }
  const client = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const db = client.db();
    await requireReplicaSetPrimary(db);
    const report = certify ? await certifyApieSkuReservations(client, actor) : await auditCanonicalSkuReservations(db);
    console.log(JSON.stringify({ mode: certify ? 'certify' : 'audit', ...report }));
    if (report.invalid) process.exitCode = 1;
  } finally {
    await client.close();
  }
}

main().catch(error => {
  console.error('[catalog-apie-sku]', error.name === 'Error' ? error.message : error.codeName || error.name);
  process.exitCode = 1;
});
