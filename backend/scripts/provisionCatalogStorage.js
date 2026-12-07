const mongoose = require('mongoose');
const models = require('../models/catalogFoundation');
const User = require('../models/User');
const { rehearsalDb, isCatalogRehearsalUri, requireReplicaSetPrimary, requireCatalogIndexes, isApieModel, catalogIndexes } = require('../utils/catalogStorage');

const catalogModels = Object.values(models);
const privilege = (model, actions) => ({ resource: { db: rehearsalDb, collection: model.collection.name }, actions });

const roleDefinitions = () => {
    const apieEditable = [models.CatalogProduct, models.CatalogVariant, models.CatalogOffer, models.CatalogDraft];
    const editable = [...apieEditable, models.CatalogCheckout, models.CatalogRegionalPromotion];
    const privileges = catalogModels.filter(model => !isApieModel(model)).map(model => {
      if (model === models.LegacyCatalogLink) return privilege(model, ['listIndexes']);
      if (model === models.CatalogEvidenceReference) return privilege(model, ['find', 'listIndexes']);
      if (model === models.CatalogCartSelection) return privilege(model, ['find', 'insert', 'update', 'remove', 'listIndexes']);
      const actions = ['find', 'insert', 'listIndexes'];
      if (editable.includes(model)) actions.push('update');
      return privilege(model, actions);
    });
    const metadata = { resource: { db: rehearsalDb, collection: '' }, actions: ['listCollections'] };
    return [
      { role: 'catalogPilotSetup', privileges: catalogModels.map(model => privilege(model, ['createCollection', 'createIndex', 'listIndexes'])), roles: [] },
      { role: 'catalogPilotRuntime', privileges: [...privileges, privilege(User, ['find'])], roles: [] },
      { role: 'catalogApieRuntime', privileges: [...catalogModels.map(model => {
        const actions = ['listIndexes'];
        if (isApieModel(model) || apieEditable.includes(model) ||
          [models.CatalogPhoto, models.CatalogEvidenceReference].includes(model)) actions.push('find');
        if (apieEditable.includes(model)) actions.push('insert', 'update');
        if ([models.CatalogClaim, models.CatalogCompilation, models.CatalogApieMutation].includes(model)) actions.push('insert');
        if (model === models.CatalogSchemaFence) actions.push('update');
        return privilege(model, actions);
      }), privilege(User, ['find']), metadata], roles: [] },
      { role: 'catalogApieGovernance', privileges: [
        privilege(models.CatalogDraft, ['find']),
        privilege(models.CatalogSchemaVersion, ['find', 'insert', 'listIndexes']),
        privilege(models.CatalogSchemaAuditEvent, ['find', 'insert', 'listIndexes']),
        privilege(models.CatalogSchemaHead, ['find', 'insert', 'update', 'listIndexes']),
        privilege(models.CatalogSchemaFence, ['find', 'insert', 'update', 'listIndexes']),
      ], roles: [] },
      { role: 'catalogApieSkuOperator', privileges: [
        privilege(models.CatalogOffer, ['find', 'listIndexes', 'collMod']),
        privilege(models.CatalogSkuCertification, ['find', 'insert']),
        privilege(models.CatalogSkuReadiness, ['find', 'insert', 'update']),
        metadata,
      ], roles: [] },
    ];
};

const run = async () => {
  if (process.argv.includes('--print-roles')) {
    console.log(JSON.stringify(roleDefinitions(), null, 2));
    return;
  }
  if (process.argv.includes('--apply-apie-roles')) {
    const uri = process.env.CATALOG_APIE_ROLE_ADMIN_MONGODB_URI;
    if (!['development', 'test'].includes(process.env.NODE_ENV) || !isCatalogRehearsalUri(uri) ||
      [process.env.CATALOG_APIE_ENABLED, process.env.CATALOG_PHYSICAL_PILOT_ENABLED].includes('true')) {
      throw new Error('Stop catalog writers and use a dedicated non-production loopback role administrator.');
    }
    await mongoose.connect(uri, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 });
    const db = mongoose.connection.db;
    await requireReplicaSetPrimary(db);
    for (const { role, privileges, roles } of roleDefinitions().filter(item => item.role !== 'catalogPilotRuntime')) {
      const { roles: existing } = await db.command({ rolesInfo: role });
      await db.command({ [existing.length ? 'updateRole' : 'createRole']: role, privileges, roles, writeConcern: { w: 'majority' } });
    }
    console.log('APIE role definitions applied. Restart APIE with only the dedicated runtime grant.');
    return;
  }

  const uri = process.env.CATALOG_PILOT_SETUP_MONGODB_URI;
  if (!isCatalogRehearsalUri(uri)) throw new Error('CATALOG_PILOT_SETUP_MONGODB_URI must target the dedicated loopback rehearsal database with directConnection=true.');
  await mongoose.connect(uri, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 });
  const db = mongoose.connection.db;
  await requireReplicaSetPrimary(db);
  const includeApie = process.argv.includes('--apie');
  const selected = catalogModels.filter(model => includeApie || !isApieModel(model));
  for (const model of selected) {
    await model.createCollection();
    if (model === models.CatalogDraft && !includeApie) {
      for (const [keys, { _autoIndex, ...indexOptions }] of catalogIndexes(model, false)) {
        await model.collection.createIndex(keys, indexOptions);
      }
    } else await model.createIndexes();
  }
  await requireCatalogIndexes(db, { includeApie });
  console.log(`Catalog storage is ready (${selected.length} collections).`);
};

run().catch(error => {
  console.error('[catalog-setup]', error.name === 'Error' ? error.message : error.name);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
