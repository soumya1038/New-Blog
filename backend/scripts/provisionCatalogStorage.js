const mongoose = require('mongoose');
const { parseArgs } = require('node:util');
const models = require('../models/catalogFoundation');
const User = require('../models/User');
const { rehearsalDb, isCatalogRehearsalUri, requireReplicaSetPrimary, requireCatalogIndexes, requireCatalogModelIndexes,
  isApieModel, catalogIndexes } = require('../utils/catalogStorage');
const { isMaintenanceId, readApieSkuStateForMaintenance, provisionUnderApieSkuMaintenance } = require('../services/catalogSkuStorage');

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
      { role: 'catalogPilotSetup', privileges: catalogModels.map(model => privilege(model,
        ['createCollection', 'createIndex', 'listIndexes', ...(model === models.CatalogSkuReadiness ? ['find'] : [])])), roles: [] },
      { role: 'catalogPilotRuntime', privileges: [...privileges, privilege(User, ['find'])], roles: [] },
      { role: 'catalogApieRuntime', privileges: [...catalogModels.map(model => {
        const actions = ['listIndexes'];
        if (isApieModel(model) || apieEditable.includes(model) ||
          [models.CatalogPhoto, models.CatalogEvidenceReference, models.CatalogListing, models.CatalogQcDecision].includes(model)) actions.push('find');
        if (apieEditable.includes(model)) actions.push('insert', 'update');
        if ([models.CatalogClaim, models.CatalogCompilation, models.CatalogApieMutation,
          models.CatalogPhoto, models.CatalogListing, models.CatalogQcDecision, models.CatalogApieEvidenceExpiry,
          models.CatalogApieIntelligenceEvent].includes(model)) actions.push('insert');
        if ([models.CatalogCheckout, models.CatalogCartSelection].includes(model)) actions.push('find', 'insert', 'update');
        if (model === models.CatalogCartSelection) actions.push('remove');
        if (model === models.CatalogSchemaFence) actions.push('update');
        return privilege(model, actions);
      }), privilege(User, ['find']), metadata], roles: [] },
      { role: 'catalogApieGovernance', privileges: [
        privilege(models.CatalogDraft, ['find']),
        privilege(models.CatalogEvidenceReference, ['find']),
        privilege(models.CatalogQcDecision, ['find']),
        privilege(models.CatalogCompilation, ['find']),
        privilege(models.CatalogGovernanceJob, ['find', 'insert', 'update']),
        privilege(models.CatalogApieEvidenceExpiry, ['find', 'insert', 'update']),
        privilege(models.CatalogGovernanceCheck, ['find', 'insert']),
        privilege(models.CatalogSchemaVersion, ['find', 'insert', 'listIndexes']),
        privilege(models.CatalogSchemaAuditEvent, ['find', 'insert', 'listIndexes']),
        privilege(models.CatalogSchemaHead, ['find', 'insert', 'update', 'listIndexes']),
        privilege(models.CatalogSchemaFence, ['find', 'insert', 'update', 'listIndexes']),
      ], roles: [] },
      { role: 'catalogApieReclaimer', privileges: [
        ...[models.CatalogDraft, models.CatalogProduct, models.CatalogVariant, models.CatalogListing, models.CatalogCheckout,
          models.CatalogCartSelection, models.CatalogQcDecision, models.CatalogCompilation, models.CatalogEvidenceReference,
          models.CatalogRegionalPromotion, models.LegacyCatalogLink].map(model => privilege(model, ['find', 'listIndexes'])),
        privilege(models.CatalogOffer, ['find', 'remove', 'listIndexes']),
        privilege(models.CatalogApieOfferReclamation, ['find', 'insert', 'listIndexes']),
        privilege(models.CatalogSkuReadiness, ['find']), privilege(models.CatalogSchemaFence, ['find', 'update']), metadata,
      ], roles: [] },
      { role: 'catalogApieSkuOperator', privileges: [
        privilege(models.CatalogOffer, ['find', 'listIndexes', 'collMod']),
        privilege(models.CatalogSkuCertification, ['find', 'insert']),
        privilege(models.CatalogSkuReadiness, ['find', 'insert', 'update']),
        privilege(models.CatalogSchemaFence, ['find', 'insert', 'update']),
        metadata,
      ], roles: [] },
    ];
};

const run = async () => {
  const { values: { apie: includeApie, 'maintenance-id': maintenanceId, 'print-roles': printRoles,
    'apply-apie-roles': applyApieRoles, 'grant-sku-readiness-read': skuReadRole } } = parseArgs({ options: {
    apie: { type: 'boolean', default: false }, 'maintenance-id': { type: 'string' },
    'print-roles': { type: 'boolean' }, 'apply-apie-roles': { type: 'boolean' }, 'grant-sku-readiness-read': { type: 'string' },
  } });
  if (printRoles) {
    console.log(JSON.stringify(roleDefinitions(), null, 2));
    return;
  }
  if (applyApieRoles || skuReadRole !== undefined) {
    const uri = process.env.CATALOG_APIE_ROLE_ADMIN_MONGODB_URI;
    if (!['development', 'test'].includes(process.env.NODE_ENV) || !isCatalogRehearsalUri(uri) ||
      [process.env.CATALOG_APIE_ENABLED, process.env.CATALOG_PHYSICAL_PILOT_ENABLED].includes('true')) {
      throw new Error('Stop catalog writers and use a dedicated non-production loopback role administrator.');
    }
    await mongoose.connect(uri, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 });
    const db = mongoose.connection.db;
    await requireReplicaSetPrimary(db);
    if (skuReadRole !== undefined) {
      if (!skuReadRole.trim()) throw new Error('Specify the existing scoped setup or backfill role name.');
      await db.command({ grantPrivilegesToRole: skuReadRole, privileges: [privilege(models.CatalogSkuReadiness, ['find'])],
        writeConcern: { w: 'majority' } });
      console.log('SKU readiness read granted to the scoped role.');
      return;
    }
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
  const selected = catalogModels.filter(model => includeApie || !isApieModel(model));
  const provision = async protectOffers => {
    for (const model of selected) {
      if (model === models.CatalogOffer && protectOffers) {
        await requireCatalogModelIndexes(db, model, includeApie);
        continue;
      }
      await model.createCollection();
      if (!includeApie) {
        for (const [keys, { _autoIndex, ...indexOptions }] of catalogIndexes(model, false)) {
          await model.collection.createIndex(keys, indexOptions);
        }
      } else await model.createIndexes();
    }
    await requireCatalogIndexes(db, { includeApie });
  };
  if (maintenanceId === undefined) {
    // Ordinary repeat provisioning can verify existing Offer storage. It cannot repair it
    // once certification has been attempted, even through the legacy entry point.
    await provision(Boolean(await readApieSkuStateForMaintenance(db)));
  } else {
    const operatorUri = process.env.CATALOG_APIE_SKU_MONGODB_URI;
    if (!isMaintenanceId(maintenanceId) || !['development', 'test'].includes(process.env.NODE_ENV) ||
      !isCatalogRehearsalUri(operatorUri) || new URL(uri).host !== new URL(operatorUri).host ||
      [process.env.CATALOG_APIE_ENABLED, process.env.CATALOG_PHYSICAL_PILOT_ENABLED].includes('true')) {
      throw new Error('APIE provisioning during SKU maintenance requires the current ID, stopped writers and separate local credentials.');
    }
    const operator = new mongoose.mongo.MongoClient(operatorUri, { serverSelectionTimeoutMS: 5000 });
    try {
      await operator.connect();
      await provisionUnderApieSkuMaintenance(operator, db, maintenanceId, () => provision(false));
    } finally {
      await operator.close();
    }
  }
  console.log(`Catalog storage is ready (${selected.length} collections).`);
};

run().catch(error => {
  console.error('[catalog-setup]', error.name === 'Error' ? error.message : error.name);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
