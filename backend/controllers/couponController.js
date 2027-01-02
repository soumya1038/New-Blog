const Coupon = require('../models/Coupon');
const Product = require('../models/Product');
const mongoose = require('mongoose');
const { exactAmount } = require('../utils/sellerAmount');
const {
  normalizeCouponCode,
  serializeCouponWithStatus,
  getCouponEffectiveStatus,
  COUPON_CODE_MAX_LENGTH,
  COUPON_CODE_MIN_LENGTH,
} = require('../utils/couponRules');
const { readCodes, priceCheckout, sanitizeShippingAddress, validateDelivery } = require('../services/checkoutPricing');
const { changeCoupon } = require('../services/offerCampaignPricing');
const moderationCheckout = require('../services/moderationCheckout');
const { deliveryStates } = require('../utils/catalogPostalDirectory');
const { logError } = require('../utils/safeErrorLog');
const { parseVariantId, resolvePurchaseVariant } = require('../utils/purchaseVariant');
const { priceIssue, deliverable } = require('../services/marketplacePreview');

const VALID_DISCOUNT_TYPES = new Set(['percentage', 'flat', 'free_shipping']);
const VALID_PRODUCT_TYPES = new Set(['digital', 'physical', 'service']);
const MAX_COUPON_FLAT_AMOUNT = Math.max(1, Number(process.env.MAX_COUPON_FLAT_AMOUNT) || 100000);
const MAX_COUPON_USAGE_LIMIT = Math.max(1, Number(process.env.MAX_COUPON_USAGE_LIMIT) || 100000);
const MAX_COUPON_PRODUCTS = Math.max(1, Number(process.env.MAX_COUPON_PRODUCTS) || 100);
const COUPON_LIST_DEFAULT_LIMIT = Math.max(1, Number(process.env.COUPON_LIST_DEFAULT_LIMIT) || 50);
const COUPON_LIST_MAX_LIMIT = Math.max(1, Number(process.env.COUPON_LIST_MAX_LIMIT) || 100);
const COUPON_LIST_MAX_PAGE = Math.max(1, Number(process.env.COUPON_LIST_MAX_PAGE) || 1000);
const COUPON_VALIDATE_MAX_ITEMS = Math.max(1, Number(process.env.COUPON_VALIDATE_MAX_ITEMS) || 100);
const COUPON_QUERY_MAX_TIME_MS = Math.max(100, Number(process.env.COUPON_QUERY_MAX_TIME_MS) || 5000);
const MAX_COUPON_ORDER_QTY = Number(process.env.MAX_ORDER_ITEM_QTY || 99);

const sendCouponServerError = (res, error) => {
  if (error?.couponStatus) return res.status(error.couponStatus).json({ success: false, message: error.message });
  if (error?.code === 11000 && error?.keyPattern?.code) {
    return res.status(400).json({ success: false, message: 'Coupon code already exists. Try a different one.' });
  }
  logError('[couponController] request failed:', error);
  return res.status(500).json({ success: false, message: 'Unable to process coupon request' });
};

const parseMoney = (value, fallback = null) => {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = exactAmount(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const parsePositiveInteger = (value, fallback = null) => {
  if (value === undefined || value === null || value === '') return fallback;
  if (!['number', 'string'].includes(typeof value) || !/^\d+$/.test(String(value))) return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= MAX_COUPON_USAGE_LIMIT ? parsed : null;
};

const parseBoundedInt = (value, fallback, max) => {
  const parsed = Number.parseInt(value, 10);
  const safeValue = Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  return Math.min(safeValue, max);
};

const uniqueStrings = values => [...new Set((Array.isArray(values) ? values : []).map(value => String(value)).filter(Boolean))];
const invalidCouponResponse = (res) =>
  res.status(400).json({ success: false, message: 'Invalid coupon.' });

// POST /api/coupons  (seller creates)
exports.createCoupon = async (req, res) => {
  try {
    const {
      code, discountType, discountValue, maxDiscountCap, minOrderValue,
      usageLimit, perUserLimit, applicableProducts, applicableTypes,
      validFrom, validUntil, scope, budgetCapPaise, category, states = [],
    } = req.body;

    if ((category !== undefined && (typeof category !== 'string' || !category.trim() || category.length > 120)) ||
        !Array.isArray(states) || states.length > deliveryStates.length || states.some(state => !deliveryStates.includes(state)) ||
        (applicableProducts != null && (!Array.isArray(applicableProducts) ||
          applicableProducts.some(id => !mongoose.isObjectIdOrHexString(id)))) ||
        (applicableTypes != null && (!Array.isArray(applicableTypes) ||
          applicableTypes.some(type => !VALID_PRODUCT_TYPES.has(type))))) {
      return res.status(400).json({ success: false, message: 'Choose valid coupon products, category and regions.' });
    }
    if (budgetCapPaise != null && (!Number.isSafeInteger(budgetCapPaise) || budgetCapPaise <= 0)) {
      return res.status(400).json({ success: false, message: 'Enter a positive budget in paise.' });
    }
    const upper = normalizeCouponCode(code);
    if (!upper) {
      return res.status(400).json({
        success: false,
        message: `Coupon code must be ${COUPON_CODE_MIN_LENGTH}-${COUPON_CODE_MAX_LENGTH} characters using letters, numbers, hyphen, or underscore.`,
      });
    }
    if (scope && scope !== 'seller') {
      return res.status(403).json({ success: false, message: 'Sellers can only create seller-scoped coupons.' });
    }
    if (!VALID_DISCOUNT_TYPES.has(discountType)) {
      return res.status(400).json({ success: false, message: 'Invalid discount type.' });
    }

    const cleanProductIds = uniqueStrings(applicableProducts);
    if (cleanProductIds.length > MAX_COUPON_PRODUCTS || cleanProductIds.some(id => !mongoose.isValidObjectId(id))) {
      return res.status(400).json({ success: false, message: 'Invalid applicable products.' });
    }
    if (cleanProductIds.length) {
      const ownedProductCount = await Product.countDocuments({
        _id: { $in: cleanProductIds },
        sellerId: req.user._id,
        status: { $ne: 'archived' },
      }).maxTimeMS(COUPON_QUERY_MAX_TIME_MS);
      if (ownedProductCount !== cleanProductIds.length) {
        return res.status(403).json({ success: false, message: 'Coupons can only target your own products.' });
      }
    }

    const cleanApplicableTypes = uniqueStrings(applicableTypes);

    const parsedDiscountValue = discountType === 'free_shipping' ? 0 : parseMoney(discountValue);
    if (
      parsedDiscountValue === null ||
      (discountType === 'percentage' && (parsedDiscountValue <= 0 || parsedDiscountValue > 100)) ||
      (discountType === 'flat' && (parsedDiscountValue <= 0 || parsedDiscountValue > MAX_COUPON_FLAT_AMOUNT))
    ) {
      return res.status(400).json({ success: false, message: 'Invalid discount value.' });
    }

    const parsedMaxDiscountCap = parseMoney(maxDiscountCap);
    if (maxDiscountCap != null && maxDiscountCap !== '' &&
        (parsedMaxDiscountCap === null || parsedMaxDiscountCap <= 0 || parsedMaxDiscountCap > MAX_COUPON_FLAT_AMOUNT)) {
      return res.status(400).json({ success: false, message: 'Invalid max discount cap.' });
    }
    const parsedMinOrderValue = parseMoney(minOrderValue, 0);
    if (parsedMinOrderValue === null || parsedMinOrderValue < 0 || parsedMinOrderValue > MAX_COUPON_FLAT_AMOUNT) {
      return res.status(400).json({ success: false, message: 'Invalid minimum order value.' });
    }
    const parsedUsageLimit = parsePositiveInteger(usageLimit);
    const parsedPerUserLimit = parsePositiveInteger(perUserLimit, 1);
    if (usageLimit != null && usageLimit !== '' && !parsedUsageLimit) {
      return res.status(400).json({ success: false, message: 'Invalid usage limit.' });
    }
    if (!parsedPerUserLimit || (parsedUsageLimit && parsedPerUserLimit > parsedUsageLimit)) {
      return res.status(400).json({ success: false, message: 'Invalid per-user limit.' });
    }

    const startsAt = validFrom ? new Date(validFrom) : new Date();
    const endsAt = new Date(validUntil);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
      return res.status(400).json({ success: false, message: 'Valid coupon dates are required.' });
    }

    const existing = await Coupon.findOne({ code: upper }).maxTimeMS(COUPON_QUERY_MAX_TIME_MS);
    if (existing) return res.status(400).json({ success: false, message: 'Coupon code already exists. Try a different one.' });

    const coupon = new Coupon({
      category: category?.trim(),
      states: [...new Set(states)],
      code:               upper,
      createdBy:          req.user._id,
      scope:              'seller',
      discountType,
      discountValue:      parsedDiscountValue,
      maxDiscountCap:     discountType === 'percentage' ? parsedMaxDiscountCap : null,
      minOrderValue:      parsedMinOrderValue,
      budgetCapPaise,
      usageLimit:         parsedUsageLimit,
      perUserLimit:       parsedPerUserLimit,
      applicableProducts: cleanProductIds,
      applicableTypes:    cleanApplicableTypes,
      isStackable:        false,
      validFrom:          startsAt,
      validUntil:         endsAt,
    });

    if (!await moderationCheckout.couponFitsApprovedOffers(req.user._id, coupon)) {
      return res.status(409).json({ success: false, message: 'Check the approved floor for every targeted variant.' });
    }
    await changeCoupon(coupon, session => coupon.save({ session }));
    res.status(201).json({ success: true, coupon: serializeCouponWithStatus(coupon) });
  } catch (error) {
    return sendCouponServerError(res, error);
  }
};

// POST /api/coupons/validate
const { applyHold, removeHold } = require('../services/couponHolds');
const { enterCouponBurst } = require('../services/couponBurst');
exports.quoteCart = (req, res) => quoteCoupons(req, res, false, true);
exports.validateCoupon = (req, res) => quoteCoupons(req, res, false);
exports.holdCoupons = (req, res) => quoteCoupons(req, res, true);
exports.releaseHold = async (req, res) => {
  try {
    await removeHold(req.user._id, req.params.holdId);
    return res.json({ success: true });
  } catch (error) {
    if (error.couponStatus) return res.status(409).json({ success: false, message: error.message });
    return sendCouponServerError(res, error);
  }
};

async function quoteCoupons(req, res, reserve, cartOnly = false) {
  let finishBurst;
  try {
    const { code, cartItems } = req.body || {};
    const userId = req.user._id;
    if (!Array.isArray(cartItems) || !cartItems.length || cartItems.length > COUPON_VALIDATE_MAX_ITEMS) {
      return res.status(400).json({ success: false, message: 'Select eligible cart items to check a coupon.' });
    }
    const codes = readCodes(code, req.body.codes, cartItems.length);
    if (cartOnly ? codes.length : !codes.length) return invalidCouponResponse(res);
    if (reserve && req.body.holdId != null &&
        (typeof req.body.holdId !== 'string' || req.body.holdId.length !== 36)) {
      return res.status(400).json({ success: false, message: 'Invalid coupon reservation.' });
    }
    const address = sanitizeShippingAddress(req.body.shippingAddress);
    const items = [];
    const floors = new Map();
    const cleanCartItems = cartItems.map(item => ({
      productId: String(item?.productId || item?._id || '').toLowerCase(),
      variantId: parseVariantId(item?.variantId),
      expectedUnitPricePaise: item?.expectedUnitPricePaise,
      qty: Number(item?.qty ?? 1),
    }));
    const keys = cleanCartItems.map(item => JSON.stringify([item.productId, item.variantId]));
    if (new Set(keys).size !== keys.length || cleanCartItems.some(item => (
      !mongoose.isValidObjectId(item.productId) || item.variantId === null
      || !Number.isInteger(item.qty) || item.qty < 1 || item.qty > MAX_COUPON_ORDER_QTY
    ))) {
      return res.status(400).json({ success: false, message: 'Invalid cart item for coupon validation.' });
    }
    if (reserve && !req.body.holdId) finishBurst = await enterCouponBurst(codes, userId);
    const productIds = [...new Set(cleanCartItems.map(item => item.productId))];
    const products = await Product.find({ _id: { $in: productIds }, status: 'active', ...deliverable() })
      .maxTimeMS(COUPON_QUERY_MAX_TIME_MS);
    // A non-reserving coupon estimate may precede entry of a street address.
    const delivery = cartOnly || reserve || req.body.shippingAddress?.addressLine1 !== undefined
      ? validateDelivery(products, req.body.shippingAddress, address) : null;
    const byId = new Map(products.map(product => [String(product._id), product]));
    for (const item of cleanCartItems) {
      const product = byId.get(item.productId);
      const variant = product && resolvePurchaseVariant(product, item.variantId);
      if (!variant || !VALID_PRODUCT_TYPES.has(product.type)
        || (product.type === 'physical' && (
          item.qty < Math.max(1, Number(product.physical?.minimumOrderQuantity) || 1)
          || item.qty > (variant.stock ?? (Number(product.physical?.stock) || 0))
        ))) {
        return res.status(409).json({ success: false, message: 'A product, variant, or quantity is unavailable. Check your selection.' });
      }
      const binding = await moderationCheckout.check(product, item.variantId, address, null);
      if (binding) floors.set(items.length, binding.floor);
      const price = variant.price ?? product.price;
      const issue = priceIssue(item.expectedUnitPricePaise, price);
      if (issue) return res.status(issue.status).json(issue.body);
      const qty = product.type === 'physical' ? item.qty : 1;
      items.push({ ...(product.type === 'physical' && delivery), ...binding, productId: product._id, sellerId: product.sellerId,
        variantId: item.variantId, qty, price, subtotal: Math.round(price * qty * 100) / 100 });
    }
    const input = { items, products, codes, buyerId: userId, address, floors };
    const held = reserve ? await applyHold(input, req.body.holdId) : null;
    const priced = held ? held.priced : await priceCheckout(input);
    const summaries = priced.coupons.map(coupon => ({
      code: coupon.code, source: coupon.scope === 'platform' ? 'Platform' : coupon.scope === 'product' ? 'Product' : 'Seller',
      discountType: coupon.discountType, discountValue: coupon.discountValue,
    }));
    res.json({
      success: true, discount: priced.breakdown.couponDiscount, eligibleSubtotal: priced.eligibleSubtotal,
      isFreeShipping: !priced.breakdown.shippingFee && priced.lines.some(row => row.shippingDiscountPaise > 0),
      coupon: summaries.length === 1 ? summaries[0] : undefined, coupons: summaries,
      ...(held && { holdId: held.holdId, expiresAt: held.expiresAt, serverNow: new Date() }),
      lines: priced.lines, breakdown: priced.breakdown, couponQuote: priced.couponQuote,
    });
  } catch (error) {
    if (error.code === 11000 || error.hasErrorLabel?.('TransientTransactionError')) {
      return res.status(409).json({ success: false, message: 'Coupon availability changed. Try again.' });
    }
    if (error.deliveryField) return res.status(400).json({ success: false, code: 'INVALID_DELIVERY_ADDRESS',
      field: error.deliveryField, message: error.message });
    if (error.couponStatus || error.qcConflict) return res.status(error.couponStatus || 409).json({ success: false, message: error.message });
    return sendCouponServerError(res, error);
  } finally {
    finishBurst?.();
  }
};

// GET /api/seller/coupons
exports.getSellerCoupons = async (req, res) => {
  try {
    const limit = parseBoundedInt(req.query.limit, COUPON_LIST_DEFAULT_LIMIT, COUPON_LIST_MAX_LIMIT);
    const page = parseBoundedInt(req.query.page, 1, COUPON_LIST_MAX_PAGE);
    const skip = (page - 1) * limit;
    const filter = { createdBy: req.user._id };
    const [coupons, total] = await Promise.all([
      Coupon.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .maxTimeMS(COUPON_QUERY_MAX_TIME_MS),
      Coupon.countDocuments(filter).maxTimeMS(COUPON_QUERY_MAX_TIME_MS)
    ]);
    res.json({
      success: true,
      coupons: coupons.map(coupon => serializeCouponWithStatus(coupon)),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasMore: page * limit < total
      }
    });
  } catch (error) {
    return sendCouponServerError(res, error);
  }
};

// PATCH /api/seller/coupons/:id  (toggle active)
exports.toggleCoupon = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid coupon id.' });
    }
    const coupon = await Coupon.findOne({ _id: req.params.id, createdBy: req.user._id })
      .maxTimeMS(COUPON_QUERY_MAX_TIME_MS);
    if (!coupon) return res.status(404).json({ success: false, message: 'Coupon not found.' });

    // Older clients omit the body. New clients send the intended state so a retry is safe.
    const desired = req.body?.isActive === undefined ? !coupon.isActive : req.body.isActive;
    if (typeof desired !== 'boolean') {
      return res.status(400).json({ success: false, message: 'Invalid coupon state.' });
    }
    if (desired === coupon.isActive) return res.json({ success: true, coupon: serializeCouponWithStatus(coupon) });
    if (!coupon.isActive) {
      const effectiveStatus = getCouponEffectiveStatus({ ...coupon.toObject(), isActive: true });
      if (!effectiveStatus.canActivate || ['expired', 'used_up'].includes(effectiveStatus.status)) {
        return res.status(400).json({ success: false, message: effectiveStatus.message });
      }
    }

    if (!coupon.isActive && !await moderationCheckout.couponFitsApprovedOffers(req.user._id, coupon)) {
      return res.status(409).json({ success: false, message: 'Check the approved floor for every targeted variant.' });
    }
    const updated = await changeCoupon(coupon, session => Coupon.findOneAndUpdate(
      { _id: coupon._id, createdBy: req.user._id, isActive: coupon.isActive },
      { $set: { isActive: desired } }, { session, returnDocument: 'after' }).maxTimeMS(COUPON_QUERY_MAX_TIME_MS));
    if (!updated) return res.status(409).json({ success: false, message: 'Coupon changed. Refresh and try again.' });
    res.json({ success: true, coupon: serializeCouponWithStatus(updated) });
  } catch (error) {
    return sendCouponServerError(res, error);
  }
};

// DELETE /api/seller/coupons/:id
exports.deleteCoupon = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid coupon id.' });
    }
    const current = await Coupon.findOne({ _id: req.params.id, createdBy: req.user._id }).lean().maxTimeMS(COUPON_QUERY_MAX_TIME_MS);
    if (!current) return res.status(404).json({ success: false, message: 'Coupon not found.' });
    const coupon = await changeCoupon(current, session => Coupon.findOneAndDelete({
      _id: current._id, createdBy: req.user._id, reservedCount: { $in: [0, null] }, allocatedPaise: { $in: [0, null] },
    }, { session }).maxTimeMS(COUPON_QUERY_MAX_TIME_MS));
    if (!coupon) {
      if (await Coupon.exists({ _id: req.params.id, createdBy: req.user._id }).maxTimeMS(COUPON_QUERY_MAX_TIME_MS)) {
        return res.status(409).json({ success: false, message: 'This coupon has orders. Turn it off instead.' });
      }
      return res.status(404).json({ success: false, message: 'Coupon not found.' });
    }
    res.json({ success: true, message: 'Coupon deleted.' });
  } catch (error) {
    return sendCouponServerError(res, error);
  }
};
