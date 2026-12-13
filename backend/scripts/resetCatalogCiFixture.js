const { mongo: { MongoClient } } = require('mongoose');
const { isCatalogRehearsalUri, rehearsalDb } = require('../utils/catalogStorage');

async function main() {
  const uri = process.env.CATALOG_REHEARSAL_MONGODB_URI;
  if (process.env.NODE_ENV !== 'test' || process.argv[2] !== '--reset-disposable-catalog-ci' ||
    !isCatalogRehearsalUri(uri) || process.env.CATALOG_APIE_TEST_URI !== uri ||
    new URL(uri).username || new URL(uri).password) {
    throw new Error('Reset requires the explicitly selected unauthenticated loopback catalog CI fixture.');
  }
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const db = client.db();
    const topology = await db.admin().command({ hello: 1 }, { timeoutMS: 5000 });
    if (db.databaseName !== rehearsalDb || topology.setName !== 'lekhon_ci_rs' || !topology.isWritablePrimary) {
      throw new Error('Reset target is not the disposable catalog CI replica-set primary.');
    }
    await db.command({ dropDatabase: 1, writeConcern: { w: 'majority' } }, { timeoutMS: 10000 });
    console.log('Reset disposable catalog CI database.');
  } finally {
    await client.close();
  }
}

main().catch(error => {
  console.error('[catalog-ci-reset]', error.name === 'Error' ? error.message : error.codeName || error.name);
  process.exitCode = 1;
});
