const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const { protect, sellerAuth, adminAuth } = require('../middleware/auth');
const { mediaUploadLimiter } = require('../middleware/uploadLimiters');
const { rehearsalDb, requireReplicaSetPrimary, requireCatalogIndexes } = require('../utils/catalogStorage');
const { MAX_CATALOG_PHOTO_BYTES } = require('../utils/catalogQcPolicy');
const { isSellerSkuConflict } = require('../utils/catalogSellerSku');
const { requireSkuReservationConfiguration } = require('../services/catalogSkuStorage');
const drafts = require('../services/catalogDraftService');

const router = express.Router();
const readPhotoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_CATALOG_PHOTO_BYTES + 1, files: 1, fields: 3, fieldSize: 960 },
}).single('photo');
const receivePhoto = (req, res, next) => readPhotoUpload(req, res, error => {
  if (error) return res.status(400).json({ success: false, message: 'Send one photo up to 4 MiB with its revision, upload key, and alt text.' });
  next();
});
const sendPhoto = (res, photo) => res.set({
  'Content-Type': photo.mimeType, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
}).end(photo.bytes);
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
    readiness.set(db, (async () => {
      await requireReplicaSetPrimary(db);
      await requireCatalogIndexes(db);
      await requireSkuReservationConfiguration(db);
    })());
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

const handle = (operation, field = 'draft', send = (res, result) => res.json({ success: true, [field]: result })) => async (req, res, next) => {
  try {
    return send(res, await operation(req));
  } catch (error) {
    if (isSellerSkuConflict(error)) {
      return res.status(409).json({ success: false, field: 'sellerSku', message: 'A SKU is already in use by one of your offers, including disabled variants.' });
    }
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
router.post('/drafts/:id/photos', sellerAuth, checkStorage, mediaUploadLimiter, receivePhoto,
  handle(req => drafts.uploadPhoto(req.user._id, req.params.id, req.body || {}, req.file), 'photo'));
router.get('/drafts/:id/photos/:photoId', sellerAuth, checkStorage,
  handle(req => drafts.readPhoto(req.user._id, req.params.id, req.params.photoId), 'photo', sendPhoto));
router.put('/drafts/:id', sellerAuth, checkStorage, handle(req => drafts.editDraft(req.user._id, req.params.id, req.body || {})));
router.post('/drafts/:id/submit', sellerAuth, checkStorage, handle(req => drafts.submitDraft(req.user._id, req.params.id, req.body || {})));
router.get('/reviews', adminAuth, checkStorage, handle(req => drafts.listDrafts(null, req.query.before), 'page'));
router.get('/reviews/:id', adminAuth, checkStorage, handle(req => drafts.getDraft(null, req.params.id)));
router.get('/reviews/:id/photos/:photoId', adminAuth, checkStorage,
  handle(req => drafts.readPhoto(null, req.params.id, req.params.photoId, req.query.revision), 'photo', sendPhoto));
router.get('/reviews/:id/approved-preview', adminAuth, checkStorage,
  handle(req => drafts.readApprovedPreview(req.params.id), 'preview', (res, preview) => (
    res.set('Cache-Control', 'private, no-store').json({ success: true, preview })
  )));
router.get('/reviews/:id/approved-preview/photos/:photoId', adminAuth, checkStorage,
  handle(req => drafts.readApprovedPreviewPhoto(req.params.id, req.params.photoId), 'photo', sendPhoto));
router.post('/reviews/:id', adminAuth, checkStorage, handle(req => drafts.reviewDraft(req.user._id, req.params.id, req.body || {})));

module.exports = router;
