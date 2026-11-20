const express = require('express');
const mongoose = require('mongoose');
const { protect, sellerAuth, adminAuth } = require('../middleware/auth');
const models = require('../models/catalogFoundation');
const drafts = require('../services/catalogDraftService');

const router = express.Router();
router.use((req, res, next) => {
  if (process.env.CATALOG_PHYSICAL_PILOT_ENABLED !== 'true' ||
      !['development', 'test'].includes(process.env.NODE_ENV) ||
      mongoose.connection.host !== '127.0.0.1' || mongoose.connection.name !== 'lekhon_catalog_rehearsal') {
    return res.status(404).json({ success: false, message: 'Not found.' });
  }
  next();
});

let preparedDatabase;
let preparing;
const prepareStorage = async () => {
  const database = mongoose.connection.db;
  if (preparedDatabase === database) return;
  if (!preparing) {
    preparing = (async () => {
      const topology = await database.admin().command({ hello: 1 });
      if (!topology.setName || !topology.isWritablePrimary) throw new Error('Catalog pilot requires a replica-set primary.');
      await Promise.all(Object.values(models).map(model => model.createIndexes()));
      preparedDatabase = database;
    })().finally(() => { preparing = null; });
  }
  await preparing;
};

const handle = (operation, field = 'draft') => async (req, res, next) => {
  try {
    await prepareStorage();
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

router.get('/availability', protect, (req, res) => {
  if (!req.user.isSeller && req.user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Seller or admin access required.' });
  }
  return res.json({ success: true });
});
router.get('/drafts', sellerAuth, handle(req => drafts.listDrafts(req.user._id, req.query.before), 'page'));
router.post('/drafts', sellerAuth, handle(req => drafts.createDraft(req.user._id, req.body || {})));
router.get('/drafts/:id', sellerAuth, handle(req => drafts.getDraft(req.user._id, req.params.id)));
router.put('/drafts/:id', sellerAuth, handle(req => drafts.editDraft(req.user._id, req.params.id, req.body || {})));
router.post('/drafts/:id/submit', sellerAuth, handle(req => drafts.submitDraft(req.user._id, req.params.id, req.body || {})));
router.get('/reviews', adminAuth, handle(req => drafts.listDrafts(null, req.query.before), 'page'));
router.get('/reviews/:id', adminAuth, handle(req => drafts.getDraft(null, req.params.id)));
router.post('/reviews/:id', adminAuth, handle(req => drafts.reviewDraft(req.user._id, req.params.id, req.body || {})));

module.exports = router;
