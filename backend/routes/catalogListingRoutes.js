const express = require('express');
const mongoose = require('mongoose');
const { sellerAuth } = require('../middleware/auth');
const { isCatalogRehearsalConnection, requireReplicaSetPrimary, requireCatalogIndexes } = require('../utils/catalogStorage');
const { skuReservationsEnabled, isSellerSkuConflict } = require('../utils/catalogSellerSku');
const { requireSkuReservationConfiguration } = require('../services/catalogSkuStorage');
const { activeSchema, schemaView } = require('../services/catalogSchemaRegistryService');
const drafts = require('../services/catalogApieDraftService');

const router = express.Router();
const ready = new WeakMap();
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  if (process.env.CATALOG_APIE_ENABLED !== 'true' || !isCatalogRehearsalConnection(mongoose.connection) ||
    mongoose.connection.getClient()?.options.directConnection !== true) {
    return res.status(404).json({ success: false, message: 'Not found.' });
  }
  next();
});
router.use(sellerAuth, async (req, res, next) => {
  const db = mongoose.connection.db;
  if (!db || !skuReservationsEnabled()) return res.status(503).json({ success: false, message: 'Catalog storage unavailable.' });
  try {
    if (!ready.has(db)) ready.set(db, (async () => {
      await requireReplicaSetPrimary(db);
      await requireCatalogIndexes(db, { includeApie: true });
      await requireSkuReservationConfiguration(db);
    })());
    await ready.get(db);
    next();
  } catch (error) {
    ready.delete(db);
    console.warn('[catalog-apie] Storage verification failed:', error.codeName || error.name);
    res.status(503).json({ success: false, message: 'Catalog storage unavailable.' });
  }
});

const handle = (field, work) => async (req, res, next) => {
  try {
    res.json({ success: true, [field]: await work(req.user._id, req.params, req.body) });
  } catch (error) {
    if (isSellerSkuConflict(error) || error.name === 'VersionError') {
      return res.status(409).json({ success: false, message: isSellerSkuConflict(error)
        ? 'A SKU is already in use by one of your offers.' : 'This draft changed. Reload it before trying again.' });
    }
    if ([400, 404, 409, 503].includes(error.statusCode)) {
      return res.status(error.statusCode).json({ success: false, message: error.message,
        ...(error.field && { field: error.field }), ...(error.details && { details: error.details }) });
    }
    if (['MongoServerError', 'MongoNetworkError', 'MongoServerSelectionError', 'MongoOperationTimeoutError'].includes(error.name)) {
      console.warn('[catalog-apie] Request failed:', error.codeName || error.name);
      return res.status(503).json({ success: false, message: 'Catalog storage unavailable.' });
    }
    next(error);
  }
};

router.get('/schemas/:categoryKey/active', handle('schema', async (_, { categoryKey }) => schemaView(await activeSchema(categoryKey))));
router.post('/seller/drafts', handle('draft', (seller, _, body) => drafts.create(seller, body)));
router.get('/seller/drafts/:id', handle('draft', (seller, { id }) => drafts.read(seller, id)));
router.patch('/seller/drafts/:id', handle('draft', (seller, { id }, body) => drafts.patch(seller, id, body)));
router.post('/seller/drafts/:id/compile', handle('compilation', (seller, { id }, body) => drafts.compile(seller, id, body)));
router.post('/seller/drafts/:id/submit', handle('draft', (seller, { id }, body) => drafts.submit(seller, id, body)));

module.exports = router;
