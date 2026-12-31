const express = require('express');
const multer = require('multer');
const path = require('path');
const { protect, sellerAuth, adminAuth, adminOrCoAdminAuth } = require('../middleware/auth');
const { requireSensitiveActionToken, requireTwoFactorForAction } = require('../utils/twoFactor');
const { mediaUploadLimiter } = require('../middleware/uploadLimiters');
const {
  applyAsSeller,
  getMyApplication,
  withdrawMyApplication,
  getStoreSettings,
  updateStoreSettings,
  getStoreByUsername,
  getSellerStats,
  getSellerApplications,
  reviewSellerApplication,
  uploadSellerVerificationDocument,
  submitMyApplication,
  submitSellerChange,
} = require('../controllers/sellerController');

const sellerReview = require('../controllers/sellerReviewController');
const { createRedisBackedRateLimiter, getUserOrIpRateLimitKey } = require('../utils/rateLimiterFactory');
const reviewLimit = createRedisBackedRateLimiter({
  windowMs: 60000, max: 90, prefix: 'seller-review-read', keyGenerator: getUserOrIpRateLimitKey,
  message: 'Too many private review requests. Wait a minute and try again.',
});
const router = express.Router();
const requireAdminStepUp = (action) => [
  requireSensitiveActionToken(action),
  requireTwoFactorForAction(action),
];
const allowedBannerMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const allowedBannerExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 2, fields: 16, fieldSize: 8192, fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase();
    if (allowedBannerExtensions.has(ext) && allowedBannerMimeTypes.has(mime)) {
      return cb(null, true);
    }
    return cb(new Error('Unsupported storefront image'));
  }
});
const verificationUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 2, fields: 14, fieldSize: 4096 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase();
    const allowed = new Map([
      ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.png', 'image/png'],
      ['.webp', 'image/webp'], ['.pdf', 'application/pdf'],
    ]);
    if (allowed.get(ext) === mime) return cb(null, true);
    return cb(Object.assign(new Error('Unsupported verification file'), { field: file.fieldname }));
  },
});

router.post('/apply', protect, applyAsSeller);
router.get('/application/status', protect, getMyApplication);
const privateFiles = middleware => (req, res, next) => middleware(req, res, error => {
  if (!error) return next();
  const large = error.code === 'LIMIT_FILE_SIZE';
  res.status(large ? 413 : 400).json({ field: error.field, message: large
    ? 'Choose a file up to 3 MB.' : 'Choose a JPG, PNG, WebP or PDF for the requested document.' });
});
router.post('/application/documents', protect, mediaUploadLimiter, privateFiles(verificationUpload.single('file')), uploadSellerVerificationDocument);
const changeFiles = ['pan', 'gst_certificate', 'id_proof', 'selfie', 'bank_proof'].map(name => ({ name, maxCount: 1 }));
router.post('/application/changes', sellerAuth, mediaUploadLimiter, privateFiles(verificationUpload.fields(changeFiles)), submitSellerChange);
router.post('/application/submit', protect, submitMyApplication);
router.patch('/application/withdraw', protect, withdrawMyApplication);

router.get('/store/settings', sellerAuth, getStoreSettings);
const sellerSettings = require('../services/sellerSettings');
router.get('/settings/:view', sellerAuth, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { view } = req.params;
  const { after } = req.query;
  if (!['details', 'inventory'].includes(view)) return res.sendStatus(404);
  if (after !== undefined && (view !== 'inventory' || typeof after !== 'string' || !/^[a-f0-9]{24}$/.test(after))) {
    return res.status(400).json({ message: 'Invalid inventory cursor.' });
  }
  try {
    const started = performance.now();
    const records = await sellerSettings[view](req.user._id, after);
    const durationMs = Math.round(performance.now() - started);
    if (durationMs >= 250) console.warn('[seller-settings] Slow read', { view, durationMs });
    res.json({ [view]: records });
  } catch {
    console.warn('[seller-settings] Read unavailable', { view });
    res.status(503).json({ message: 'Seller settings unavailable. Try again.' });
  }
});
const storeImages = upload.fields([{ name: 'banner', maxCount: 1 }, { name: 'storeImage', maxCount: 1 }]);
router.put('/store/settings', sellerAuth, mediaUploadLimiter, (req, res, next) => {
  storeImages(req, res, error => {
    if (!error) return next();
    res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({
      message: 'Choose one JPG, PNG or WebP image per field, up to 5 MB each.',
    });
  });
}, updateStoreSettings);
router.get('/dashboard/stats', sellerAuth, getSellerStats);

router.get('/admin/seller-applications', adminOrCoAdminAuth, getSellerApplications);
const adReview = require('../services/sellerAdReview');
const previewOnly = require('../middleware/advertisingPreview');
router.get('/admin/seller-applications/:id/advertising', previewOnly, adminAuth, reviewLimit, adReview.inspect);
router.put('/admin/seller-applications/:id/advertising', previewOnly, adminAuth, reviewLimit,
  ...requireAdminStepUp('admin_review_seller_advertising'), adReview.decide);
router.get('/admin/seller-applications/:id/documents', adminAuth, reviewLimit, sellerReview.inspect);
router.get('/admin/seller-applications/:id/documents/:documentId', adminAuth, reviewLimit, sellerReview.preview);
router.get('/admin/seller-applications/:id/reveal/:field', adminAuth, reviewLimit, sellerReview.reveal);
router.put('/admin/seller-applications/:id/approve', adminAuth, ...requireAdminStepUp('admin_review_seller_application'), reviewSellerApplication);
router.put('/admin/seller-applications/:id/reject', adminAuth, ...requireAdminStepUp('admin_review_seller_application'), reviewSellerApplication);
router.put('/admin/seller-applications/:id/needs-info', adminAuth, ...requireAdminStepUp('admin_review_seller_application'), reviewSellerApplication);

router.get('/store/:username', getStoreByUsername);

module.exports = router;
