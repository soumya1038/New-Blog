const { isApieEnabled, requireReplicaSetPrimary, requireCatalogIndexes } = require('../utils/catalogStorage');
const { skuReservationsEnabled } = require('../utils/catalogSellerSku');
const { logCatalogIssue } = require('../utils/catalogOperationalTelemetry');
const { requireApieSkuCertification } = require('./catalogSkuStorage');

const storageChecks = new WeakMap();

async function verifyApieStorage(connection, { freshPrimary = false } = {}) {
  const { db } = connection;
  if (!db || !skuReservationsEnabled()) throw new Error('Catalog storage unavailable.');
  try {
    if (!storageChecks.has(db)) storageChecks.set(db, (async () => {
      await requireReplicaSetPrimary(db);
      await requireCatalogIndexes(db, { includeApie: true });
    })());
    else if (freshPrimary) await requireReplicaSetPrimary(db);
    await storageChecks.get(db);
    await requireApieSkuCertification(db);
  } catch (error) {
    storageChecks.delete(db);
    throw error;
  }
}

async function apieReadiness(connection) {
  if (!isApieEnabled(connection)) return 'disabled';
  try {
    await verifyApieStorage(connection, { freshPrimary: true });
    return 'ready';
  } catch (error) {
    logCatalogIssue('catalog_apie_readiness_unavailable', error);
    return 'unavailable';
  }
}

module.exports = { verifyApieStorage, apieReadiness };
