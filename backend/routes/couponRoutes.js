const express = require('express');
const { protect, sellerAuth } = require('../middleware/auth');
const {
  createRedisBackedRateLimiter,
  getUserOrIpRateLimitKey,
  toPositiveInt,
} = require('../utils/rateLimiterFactory');
const {
  createCoupon, quoteCart, validateCoupon, holdCoupons, releaseHold,
  getSellerCoupons, toggleCoupon, deleteCoupon,
} = require('../controllers/couponController');

const router = express.Router();
const couponValidateLimiter = createRedisBackedRateLimiter({
  windowMs: toPositiveInt(process.env.COUPON_VALIDATE_RATE_LIMIT_WINDOW_MS, 60 * 1000),
  max: toPositiveInt(process.env.COUPON_VALIDATE_RATE_LIMIT_MAX, 20),
  prefix: 'coupon-validate',
  keyGenerator: getUserOrIpRateLimitKey,
  message: 'Too many coupon validation attempts. Please wait a moment and try again.',
});

// ── Authenticated (any logged-in user can validate a coupon at checkout) ───────
router.post('/quote', protect, couponValidateLimiter, quoteCart);
router.post('/validate', protect, couponValidateLimiter, validateCoupon);
router.post('/hold', protect, couponValidateLimiter, holdCoupons);
router.delete('/hold/:holdId', protect, couponValidateLimiter, releaseHold);

// ── Seller ────────────────────────────────────────────────────────────────────
router.post('/',          sellerAuth, createCoupon);
router.get('/seller',     sellerAuth, getSellerCoupons);
router.patch('/:id/toggle', sellerAuth, toggleCoupon);
router.delete('/:id',     sellerAuth, deleteCoupon);

router.use(require('./offerCampaignRoutes'));
module.exports = router;
