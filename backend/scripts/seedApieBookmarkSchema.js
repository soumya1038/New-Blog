const mongoose = require('mongoose');
const { isCatalogRehearsalUri, requireReplicaSetPrimary } = require('../utils/catalogStorage');
const { registerBookmark, previewActivation, activateBookmark } = require('../services/catalogSchemaRegistryService');

async function main() {
  const [mode, actorRef] = process.argv.slice(2);
  if (!['--register', '--preview', '--activate'].includes(mode) || (mode === '--activate' && !actorRef)) {
    throw new Error('Choose --register, --preview, or --activate <operator-id>.');
  }
  const uri = process.env.CATALOG_APIE_GOVERNANCE_MONGODB_URI;
  if (process.env.NODE_ENV === 'production' || !isCatalogRehearsalUri(uri)) {
    throw new Error('Use dedicated loopback catalog governance credentials outside production.');
  }
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 });
  await requireReplicaSetPrimary(mongoose.connection.db);
  if (mode === '--register') {
    const { categoryKey, version, payloadHash } = await registerBookmark();
    console.log(JSON.stringify({ categoryKey, version, payloadHash }));
  } else if (mode === '--preview') {
    console.log(JSON.stringify(await previewActivation(1)));
  } else {
    console.log(JSON.stringify(await activateBookmark({ version: 1, expectedVersion: 0, actorRef })));
  }
}

main().catch(error => {
  console.error('[catalog-apie-schema]', error.name === 'Error' ? error.message : error.name);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
