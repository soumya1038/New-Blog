const express = require('express');
const mongoose = require('mongoose');
const { protect, sellerAuth, adminAuth } = require('../middleware/auth');
const { rehearsalDb, requireReplicaSetPrimary, requireCatalogIndexes } = require('../utils/catalogStorage');
const drafts = require('../services/catalogDraftService');

const router = express.Router();
router.use((req, res, next) => {
  if (process.env.CATALOG_PHYSICAL_PILOT_ENABLED !== 'true' ||
      !['development', 'test'].includes(process.env.NODE_ENV) ||
      mongoose.connection.host !== '127.0.0.1' || mongoose.connection.name !== rehearsalDb) {
    return res.status(404).json({ success: false, message: 'Not found.' });
  }
  next();
});

const readiness = new WeakMap();
const checkStorage = async (req, res, next) => {
  const db = mongoose.connection.db;
  if (!db) return res.status(503).json({ success: false, message: 'Catalog pilot storage is unavailable.' });
  if (!readiness.has(db)) {
    readiness.set(db, requireReplicaSetPrimary(db).then(() => requireCatalogIndexes(db)));
  }
  const verification = readiness.get(db);
  try {
    await verification;
  } catch (error) {
    if (readiness.get(db) === verification) readiness.delete(db);
    console.warn('[catalog-pilot] Storage verification failed:', error.codeName || error.message);
    return res.status(503).json({ success: false, message: 'Catalog pilot storage is unavailable.' });
  }
  next();
};

const handle = (operation, field = 'draft') => async (req, res, next) => {
  try {
    return res.json({ success: true, [field]: await operation(req) });
  } catch (error) {
    if ([400, 403, 404, 409].includes(error.statusCode)) {
      return res.status(error.statusCode).json({
        success: false, message: error.message, ...(error.field && { field: error.field }),
      });
    }
    if (error.name === 'VersionError') {
      return res.status(409).json({ success: false, message: 'This draft changed. Reload it before trying again.' });
    }
    next(error);
  }
};

router.get('/availability', protect, (req, res, next) => {
  if (!req.user.isSeller && req.user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Seller or admin access required.' });
  }
  next();
}, checkStorage, (req, res) => res.json({ success: true }));
router.get('/drafts', sellerAuth, checkStorage, handle(req => drafts.listDrafts(req.user._id, req.query.before), 'page'));
router.post('/drafts', sellerAuth, checkStorage, handle(req => drafts.createDraft(req.user._id, req.body || {})));
router.get('/drafts/:id', sellerAuth, checkStorage, handle(req => drafts.getDraft(req.user._id, req.params.id)));
router.put('/drafts/:id', sellerAuth, checkStorage, handle(req => drafts.editDraft(req.user._id, req.params.id, req.body || {})));
router.post('/drafts/:id/submit', sellerAuth, checkStorage, handle(req => drafts.submitDraft(req.user._id, req.params.id, req.body || {})));
router.get('/reviews', adminAuth, checkStorage, handle(req => drafts.listDrafts(null, req.query.before), 'page'));
router.get('/reviews/:id', adminAuth, checkStorage, handle(req => drafts.getDraft(null, req.params.id)));
router.post('/reviews/:id', adminAuth, checkStorage, handle(req => drafts.reviewDraft(req.user._id, req.params.id, req.body || {})));

module.exports = router;
