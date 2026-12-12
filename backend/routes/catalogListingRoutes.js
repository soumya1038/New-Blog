const express = require('express');
const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');
const multer = require('multer');
const { protect, sellerAuth, adminAuth } = require('../middleware/auth');
const { mediaUploadLimiter } = require('../middleware/uploadLimiters');
const { isCatalogRehearsalConnection, isApieCommerceEnabled, requireReplicaSetPrimary, requireCatalogIndexes } = require('../utils/catalogStorage');
const { skuReservationsEnabled, isSellerSkuConflict } = require('../utils/catalogSellerSku');
const { requireApieSkuCertification } = require('../services/catalogSkuStorage');
const { activeSchema, activeCategories, schemaView } = require('../services/catalogSchemaRegistryService');
const drafts = require('../services/catalogApieDraftService');
const intelligence = require('../services/catalogApieIntelligenceService');
const workspace = require('../services/catalogApieWorkspaceService');
const buyer = require('../services/catalogApieCommerceService');
const checkout = require('../services/catalogCheckoutService');
const { deliveryStates } = require('../utils/catalogPostalDirectory');
const { MAX_CATALOG_PHOTO_BYTES } = require('../utils/catalogQcPolicy');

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
const checkStorage = async (req, res, next) => {
  const db = mongoose.connection.db;
  if (!db || !skuReservationsEnabled()) return res.status(503).json({ success: false, message: 'Catalog storage unavailable.' });
  try {
    if (!ready.has(db)) ready.set(db, (async () => {
      await requireReplicaSetPrimary(db);
      await requireCatalogIndexes(db, { includeApie: true });
    })());
    await ready.get(db);
    await requireApieSkuCertification(db);
    next();
  } catch (error) {
    ready.delete(db);
    console.warn('[catalog-apie] Storage verification failed:', error.codeName || error.name);
    res.status(503).json({ success: false, message: 'Catalog storage unavailable.' });
  }
};

const handle = (field, work) => async (req, res, next) => {
  try {
    const result = await work(req.user._id, req.params, req.body, req);
    if (field === 'binaryPhoto') {
      return res.set({ 'Content-Type': result.mimeType, 'X-Content-Type-Options': 'nosniff' }).end(result.bytes);
    }
    res.json({ success: true, ...(field ? { [field]: result } : result) });
  } catch (error) {
    if (isSellerSkuConflict(error) || error.name === 'VersionError') {
      return res.status(409).json({ success: false, message: isSellerSkuConflict(error)
        ? 'A SKU is already in use by one of your offers.' : 'This draft changed. Reload it before trying again.' });
    }
    if ([400, 403, 404, 409, 503].includes(error.statusCode)) {
      return res.status(error.statusCode).json({ success: false, message: error.message,
        ...(error.field && { field: error.field }), ...(error.details && { details: error.details }),
        ...(error.districtOptions && { districtOptions: error.districtOptions }),
        ...(error.replacementListingId && { replacementListingId: error.replacementListingId }) });
    }
    if (['MongoServerError', 'MongoNetworkError', 'MongoServerSelectionError', 'MongoOperationTimeoutError'].includes(error.name)) {
      console.warn('[catalog-apie] Request failed:', error.codeName || error.name);
      return res.status(503).json({ success: false, message: 'Catalog storage unavailable.' });
    }
    next(error);
  }
};

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_CATALOG_PHOTO_BYTES + 1,
  files: 1, fields: 2, fieldSize: 100 } }).single('photo');
const receivePhoto = (req, res, next) => upload(req, res, error => {
  if (error) return res.status(400).json({ success: false, message: 'Choose one photo up to 4 MiB.' });
  next();
});

router.use('/admin', adminAuth, checkStorage);
router.get('/admin/availability', handle('available', () => true));
router.get('/admin/reviews', handle('page', (_, params, body, req) => workspace.list(null, req.query)));
router.get('/admin/reviews/:id', handle('review', (_, { id }) => workspace.reviewView(id)));
router.post('/admin/reviews/:id', handle('draft', (actor, { id }, body) => workspace.review(actor, id, body)));
router.get('/admin/reviews/:id/photos/:photoId',
  handle('binaryPhoto', (actor, { id, photoId }) => workspace.photo(actor, id, photoId, 'review')));
router.get('/admin/reviews/:id/preview', handle('preview', (actor, { id }) => workspace.preview(actor, id, true)));
router.get('/admin/reviews/:id/preview/photos/:photoId',
  handle('binaryPhoto', (actor, { id, photoId }) => workspace.photo(actor, id, photoId, 'admin-preview')));

router.use('/buyer', (req, res, next) => {
  res.set('X-Robots-Tag', 'noindex');
  if (!isApieCommerceEnabled(mongoose.connection)) return res.status(404).json({ success: false, message: 'Not found.' });
  next();
}, protect, (req, res, next) => {
  if (req.user.isGuest || req.user.role === 'guest') {
    return res.status(403).json({ success: false, message: 'A registered account is required.' });
  }
  next();
}, checkStorage);
const { APIE } = checkout;
router.get('/buyer/availability', handle('available', () => true));
router.get('/buyer/products', handle('page', (_, params, body, req) => buyer.discover(req.query.cursor)));
router.get('/buyer/products/:id', handle('preview', (_, { id }) => buyer.details(id)));
router.get('/buyer/products/:id/photos/:photoId', handle('binaryPhoto', (_, { id, photoId }) => buyer.photo(id, photoId)));
router.get('/buyer/cart', handle('cart', actor => checkout.readCart(actor, APIE)));
router.put('/buyer/cart', handle('cart', (actor, _, body) => checkout.saveCart(actor, body || {}, APIE)));
router.delete('/buyer/cart/:id', handle('cart', (actor, { id }) => checkout.removeCart(actor, id, APIE)));
router.get('/buyer/cart/checkout', handle(null, async actor => ({ ...await checkout.readCheckoutCart(actor, APIE), deliveryStates })));
router.post('/buyer/cart/:id/confirm-offer', handle(null, async (actor, { id }, body) =>
  ({ ...await checkout.confirmCartOffer(actor, id, body || {}, APIE), deliveryStates })));
router.post('/buyer/:id/checkout', handle('checkout', (actor, { id }, body) => checkout.beginCheckout(actor, id, body || {}, APIE)));
router.get('/buyer/checkouts/:id', handle('checkout', (actor, { id }) => checkout.readCheckout(actor, id, APIE)));
router.post('/buyer/checkouts/:id/finish', handle('checkout', (actor, { id }, body) => checkout.finishCheckout(actor, id, body?.action, APIE)));
router.use('/buyer', (req, res) => res.status(404).json({ success: false, message: 'Not found.' }));

router.use(sellerAuth, checkStorage);
router.get('/schemas', handle('catalog', async () => ({ categories: await activeCategories(), limits: workspace.limits })));
router.get('/schemas/:categoryKey/active', handle('schema', async (_, { categoryKey }) => ({
  ...schemaView(await activeSchema(categoryKey)), limits: workspace.limits,
})));
router.get('/seller/drafts', handle('page', (seller, params, body, req) => workspace.list(seller, req.query)));
router.post('/seller/drafts', handle('draft', (seller, _, body) => drafts.create(seller, body)));
router.get('/seller/drafts/:id', handle('draft', (seller, { id }) => drafts.read(seller, id)));
router.patch('/seller/drafts/:id', handle('draft', (seller, { id }, body) => drafts.patch(seller, id, body)));
const analysisLimiter = rateLimit({ windowMs:60000, max:16, keyGenerator:req => String(req.user._id),
  message:{ success:false, message:'Too many analyses. Try again in a minute.' } });
router.post('/seller/drafts/:id/intelligence', analysisLimiter,
  handle('analysis', (seller, { id }, body) => intelligence.analyze(drafts, seller, id, body)));
router.get('/seller/drafts/:id/intelligence/:analysisId',
  handle('analysis', (seller, { id, analysisId }) => intelligence.readAnalysis(drafts, seller, id, analysisId)));
router.post('/seller/drafts/:id/compile', handle('compilation', (seller, { id }, body) => drafts.compile(seller, id, body)));
router.post('/seller/drafts/:id/submit', handle('draft', (seller, { id }, body) => drafts.submit(seller, id, body)));
router.post('/seller/drafts/:id/reopen', handle('draft', (seller, { id }, body) => workspace.reopen(seller, id, body)));
router.get('/seller/drafts/:id/photos', handle('photos', (seller, { id }) => workspace.media(seller, id)));
router.post('/seller/drafts/:id/photos', mediaUploadLimiter, receivePhoto,
  handle('photo', (seller, { id }, body, req) => workspace.upload(seller, id, body, req.file)));
router.get('/seller/drafts/:id/photos/:photoId', handle('binaryPhoto', (seller, { id, photoId }) => workspace.photo(seller, id, photoId)));
router.get('/seller/drafts/:id/preview', handle('preview', (seller, { id }) => workspace.preview(seller, id)));
router.get('/seller/drafts/:id/preview/photos/:photoId',
  handle('binaryPhoto', (seller, { id, photoId }) => workspace.photo(seller, id, photoId, 'seller-preview')));

module.exports = router;
