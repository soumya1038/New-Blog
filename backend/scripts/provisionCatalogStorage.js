const mongoose = require('mongoose');
const models = require('../models/catalogFoundation');
const User = require('../models/User');
const { rehearsalDb, isCatalogRehearsalUri, requireReplicaSetPrimary, requireCatalogIndexes } = require('../utils/catalogStorage');

const catalogModels = Object.values(models);
const privilege = (model, actions) => ({ resource: { db: rehearsalDb, collection: model.collection.name }, actions });

const run = async () => {
  if (process.argv.includes('--print-roles')) {
    const editable = [models.CatalogProduct, models.CatalogVariant, models.CatalogOffer, models.CatalogDraft,
      models.CatalogCheckout, models.CatalogRegionalPromotion];
    const privileges = catalogModels.map(model => {
      if (model === models.LegacyCatalogLink) return privilege(model, ['listIndexes']);
      if (model === models.CatalogEvidenceReference) return privilege(model, ['find', 'listIndexes']);
      if (model === models.CatalogCartSelection) return privilege(model, ['find', 'insert', 'update', 'remove', 'listIndexes']);
      const actions = ['find', 'insert', 'listIndexes'];
      if (editable.includes(model)) actions.push('update');
      return privilege(model, actions);
    });
    console.log(JSON.stringify([
      { role: 'catalogPilotSetup', privileges: catalogModels.map(model => privilege(model, ['createCollection', 'createIndex', 'listIndexes'])), roles: [] },
      { role: 'catalogPilotRuntime', privileges: [...privileges, privilege(User, ['find'])], roles: [] },
    ], null, 2));
    return;
  }

  const uri = process.env.CATALOG_PILOT_SETUP_MONGODB_URI;
  if (!isCatalogRehearsalUri(uri)) throw new Error('CATALOG_PILOT_SETUP_MONGODB_URI must target the dedicated loopback rehearsal database with directConnection=true.');
  await mongoose.connect(uri, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 });
  const db = mongoose.connection.db;
  await requireReplicaSetPrimary(db);
  for (const model of catalogModels) {
    await model.createCollection();
    await model.createIndexes();
  }
  await requireCatalogIndexes(db);
  console.log(`Catalog storage is ready (${catalogModels.length} collections).`);
};

run().catch(error => {
  console.error('[catalog-setup]', error.name === 'Error' ? error.message : error.name);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
