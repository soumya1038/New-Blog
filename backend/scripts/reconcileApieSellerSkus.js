const mongoose = require('mongoose');
const { isCatalogRehearsalUri, requireReplicaSetPrimary } = require('../utils/catalogStorage');
const { certifyApieSkuReservations, auditCanonicalSkuReservations, beginApieSkuMaintenance, isMaintenanceId } =
  require('../services/catalogSkuStorage');

async function main() {
  const args = process.argv.slice(2);
  const certify = args[0] === '--certify';
  const maintenance = args[0] === '--begin-maintenance';
  const actor = args[1];
  const option = args[2];
  const uri = process.env.CATALOG_APIE_SKU_MONGODB_URI;
  if (!['development', 'test'].includes(process.env.NODE_ENV) || !isCatalogRehearsalUri(uri) ||
    (args.length && ((!certify && !maintenance) || args.length > 3 || !/^[\w.@-]{1,80}$/.test(actor || '') ||
      (option && !(certify ? isMaintenanceId(option) : option === '--recover'))))) {
    throw new Error('Use a loopback fixture with --begin-maintenance <operator-id> [--recover] or --certify <operator-id> [<maintenance-id>].');
  }
  if (args.length && [process.env.CATALOG_APIE_ENABLED, process.env.CATALOG_PHYSICAL_PILOT_ENABLED].includes('true')) {
    throw new Error('Stop catalog writers before maintaining SKU storage.');
  }
  const client = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const db = client.db();
    await requireReplicaSetPrimary(db);
    const mode = maintenance ? 'maintenance' : certify ? 'certify' : 'audit';
    const report = maintenance ? await beginApieSkuMaintenance(client, actor, option === '--recover')
      : certify ? await certifyApieSkuReservations(client, actor, option) : await auditCanonicalSkuReservations(db);
    console.log(JSON.stringify({ mode, ...report }));
    if (report.invalid) process.exitCode = 1;
  } finally {
    await client.close();
  }
}

main().catch(error => {
  console.error('[catalog-apie-sku]', error.name === 'Error' ? error.message : error.codeName || error.name);
  process.exitCode = 1;
});
