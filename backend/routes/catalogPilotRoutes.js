const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const { protect, sellerAuth, adminAuth } = require('../middleware/auth');
const { mediaUploadLimiter } = require('../middleware/uploadLimiters');
const { isCatalogPilotEnabled, requireReplicaSetPrimary, requireCatalogIndexes } = require('../utils/catalogStorage');
const { MAX_CATALOG_PHOTO_BYTES } = require('../utils/catalogQcPolicy');
const { deliveryStates } = require('../utils/catalogPostalDirectory');
const { isSellerSkuConflict } = require('../utils/catalogSellerSku');
const { requireSkuReservationConfiguration } = require('../services/catalogSkuStorage');
const drafts = require('../services/catalogDraftService');
const checkout = require('../services/catalogCheckoutService');
const promotion = require('../services/catalogPromotionService');
const { readSandboxWebhookEvent } = require('../services/catalogSandboxGateway');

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
  if (!isCatalogPilotEnabled(mongoose.connection)) {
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
    if ([400, 403, 404, 409, 503].includes(error.statusCode)) {
      return res.status(error.statusCode).json({
        success: false, message: error.message, ...(error.field && { field: error.field }),
        ...(error.replacementListingId && { replacementListingId: error.replacementListingId }),
        ...(error.districtOptions && { districtOptions: error.districtOptions }),
        ...(error.priceQuote && { priceQuote: error.priceQuote }),
      });
    }
    if (error.name === 'VersionError') {
      return res.status(409).json({ success: false, message: 'This draft changed. Reload it before trying again.' });
    }
    next(error);
  }
};

router.post('/webhooks/razorpay', checkStorage, handle(async (req) => {
  const event = readSandboxWebhookEvent(req.body, req.get('x-razorpay-signature'));
  if (event) await checkout.settleSandboxWebhook(event);
  return true;
}, 'received'));

router.get('/availability', protect, (req, res, next) => {
  if (!req.user.isSeller && req.user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Seller or admin access required.' });
  }
  next();
}, checkStorage, (req, res) => res.json({ success: true }));
router.get('/drafts', sellerAuth, checkStorage, handle(req => drafts.listDrafts(req.user._id, req.query.before), 'page'));
router.get('/seller-earnings', sellerAuth, checkStorage, handle(req => checkout.readSandboxEarnings(req.user._id), 'earnings'));
router.post('/seller-earnings/:id/check-refund', sellerAuth, checkStorage,
  handle(req => checkout.checkSandboxEarningRefund(req.user._id, req.params.id), 'earning'));
router.post('/drafts', sellerAuth, checkStorage, handle(req => drafts.createDraft(req.user._id, req.body || {})));
router.get('/drafts/:id', sellerAuth, checkStorage, handle(req => drafts.getDraft(req.user._id, req.params.id)));
router.post('/drafts/:id/photos', sellerAuth, checkStorage, mediaUploadLimiter, receivePhoto,
  handle(req => drafts.uploadPhoto(req.user._id, req.params.id, req.body || {}, req.file), 'photo'));
router.get('/drafts/:id/photos/:photoId', sellerAuth, checkStorage,
  handle(req => drafts.readPhoto(req.user._id, req.params.id, req.params.photoId), 'photo', sendPhoto));
router.put('/drafts/:id', sellerAuth, checkStorage, handle(req => drafts.editDraft(req.user._id, req.params.id, req.body || {})));
router.put('/drafts/:id/offer-revision', sellerAuth, checkStorage,
  handle(req => drafts.stageOfferRevision(req.user._id, req.params.id, req.body || {})));
router.post('/drafts/:id/submit', sellerAuth, checkStorage, handle(req => drafts.submitDraft(req.user._id, req.params.id, req.body || {})));
router.get('/offers/:offerId/promotion', sellerAuth, checkStorage,
  handle(req => promotion.readOfferPromotion(req.user._id, req.params.offerId), 'settings'));
router.put('/offers/:offerId/promotion', sellerAuth, checkStorage,
  handle(req => promotion.saveSellerDiscount(req.user._id, req.params.offerId, req.body || {}), 'promotion'));
router.put('/offers/:offerId/campaign-participation', sellerAuth, checkStorage,
  handle(req => promotion.saveParticipation(req.user._id, req.params.offerId, req.body || {}), 'promotion'));
router.get('/campaign', adminAuth, checkStorage, handle(() => promotion.readCampaign(), 'campaign'));
router.put('/campaign', adminAuth, checkStorage, handle(req => promotion.saveCampaign(req.body || {}), 'campaign'));
router.get('/reviews', adminAuth, checkStorage, handle(req => drafts.listDrafts(null, req.query.before, req.query.status), 'page'));
router.get('/reviews/:id', adminAuth, checkStorage, handle(req => drafts.getDraft(null, req.params.id)));
router.get('/reviews/:id/photos/:photoId', adminAuth, checkStorage,
  handle(req => drafts.readPhoto(null, req.params.id, req.params.photoId, req.query.revision), 'photo', sendPhoto));
router.get('/reviews/:id/approved-preview', adminAuth, checkStorage,
  handle(req => drafts.readApprovedPreview(req.params.id), 'preview', (res, preview) => (
    res.set('Cache-Control', 'private, no-store').json({ success: true, preview })
  )));
router.get('/reviews/:id/approved-preview/photos/:photoId', adminAuth, checkStorage,
  handle(req => drafts.readApprovedPreviewPhoto(req.params.id, req.params.photoId), 'photo', sendPhoto));
router.use('/buyer-preview', (req, res, next) => {
  res.set({ 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' });
  next();
}, protect, (req, res, next) => {
  if (req.user.isGuest || req.user.role === 'guest') {
    return res.status(403).json({ success: false, message: 'A registered account is required.' });
  }
  next();
}, checkStorage);
router.get('/buyer-preview/cart', handle(req => checkout.readCart(req.user._id), 'cart',
  (res, cart) => res.json({ success: true, cart, deliveryStates })));
router.get('/buyer-preview/cart/checkout', handle(req => checkout.readCheckoutCart(req.user._id), 'cart',
  (res, result) => res.json({ success: true, ...result, deliveryStates })));
router.post('/buyer-preview/cart/:selectionId/confirm-offer',
  handle(req => checkout.confirmCartOffer(req.user._id, req.params.selectionId, req.body || {}), 'cart',
    (res, result) => res.json({ success: true, ...result, deliveryStates })));
router.put('/buyer-preview/cart', handle(req => checkout.saveCart(req.user._id, req.body || {}), 'cart'));
router.delete('/buyer-preview/cart/:selectionId', handle(req => checkout.removeCart(req.user._id, req.params.selectionId), 'cart'));
router.get('/buyer-preview/:listingId', handle(req => drafts.readBuyerPreview(req.params.listingId), 'preview'));
router.get('/buyer-preview/:listingId/photos/:photoId',
  handle(req => drafts.readBuyerPreviewPhoto(req.params.listingId, req.params.photoId), 'photo', sendPhoto));
router.post('/buyer-preview/:listingId/checkout',
  handle(req => checkout.beginCheckout(req.user._id, req.params.listingId, req.body || {}), 'checkout'));
router.get('/buyer-preview/checkouts/:requestId',
  handle(req => checkout.readCheckout(req.user._id, req.params.requestId), 'checkout'));
router.post('/buyer-preview/checkouts/:requestId/finish',
  handle(req => checkout.finishCheckout(req.user._id, req.params.requestId, req.body?.action), 'checkout'));
router.post('/buyer-preview/checkouts/:requestId/sandbox/order',
  handle(req => checkout.openSandbox(req.user._id, req.params.requestId), 'payment'));
router.post('/buyer-preview/checkouts/:requestId/sandbox/verify',
  handle(req => checkout.verifySandbox(req.user._id, req.params.requestId, req.body?.callback), 'checkout'));
router.post('/reviews/:id', adminAuth, checkStorage, handle(req => drafts.reviewDraft(req.user._id, req.params.id, req.body || {})));

module.exports = router;
