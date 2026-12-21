const { resolvePurchaseVariant } = require('./purchaseVariant');

const COUPON_CODE_MIN_LENGTH = 3;
const COUPON_CODE_MAX_LENGTH = Math.min(
  Math.max(COUPON_CODE_MIN_LENGTH, Number(process.env.COUPON_CODE_MAX_LENGTH) || 40),
  80
);
const COUPON_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]*$/;

const normalizeCouponCode = (code) => {
  const normalized = String(code || '').trim().toUpperCase();
  if (
    normalized.length < COUPON_CODE_MIN_LENGTH ||
    normalized.length > COUPON_CODE_MAX_LENGTH ||
    !COUPON_CODE_PATTERN.test(normalized)
  ) {
    return '';
  }
  return normalized;
};

const toId = (value) => value?.toString?.() || String(value || '');

const toNumber = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const hasUsageLimit = (coupon) => coupon?.usageLimit !== null && coupon?.usageLimit !== undefined;

const getCouponEffectiveStatus = (coupon, now = new Date()) => {
  if (!coupon) {
    return {
      status: 'missing',
      label: 'Missing',
      isUsable: false,
      canActivate: false,
      message: 'Coupon not found.',
    };
  }

  if (now >= new Date(coupon.validUntil)) {
    return {
      status: 'expired',
      label: 'Expired',
      isUsable: false,
      canActivate: false,
      message: 'This coupon has expired.',
    };
  }

  if (hasUsageLimit(coupon) && toNumber(coupon.usedCount) >= toNumber(coupon.usageLimit)) {
    return {
      status: 'used_up',
      label: 'Used up',
      isUsable: false,
      canActivate: false,
      message: 'This coupon has reached its usage limit.',
    };
  }

  if (hasUsageLimit(coupon) && toNumber(coupon.usedCount) + toNumber(coupon.reservedCount) >= coupon.usageLimit) {
    return { status: 'reserved', label: 'Reserved', isUsable: false, canActivate: true,
      message: 'All remaining uses are reserved. Try again later.' };
  }

  if (!coupon.isActive) {
    return {
      status: 'off',
      label: 'Off',
      isUsable: false,
      canActivate: true,
      message: 'This coupon is turned off.',
    };
  }

  if (now < new Date(coupon.validFrom)) {
    return {
      status: 'scheduled',
      label: 'Scheduled',
      isUsable: false,
      canActivate: true,
      message: 'This coupon is not active yet.',
    };
  }

  return {
    status: 'active',
    label: 'Active',
    isUsable: true,
    canActivate: true,
    message: '',
  };
};

const countUserUses = (coupon, userId) => {
  const targetUserId = toId(userId);
  if (!targetUserId || !Array.isArray(coupon?.usedBy)) return 0;
  return coupon.usedBy.filter((usage) => toId(usage.userId) === targetUserId).length;
};

const buildEligibleCartLines = ({ coupon, cartItems = [], products = [] }) => {
  if (!cartItems.length || !products.length) return [];

  const productById = new Map(products.map((product) => [toId(product._id), product]));
  const applicableProductIds = new Set((coupon.applicableProducts || []).map(toId).filter(Boolean));
  const applicableTypes = new Set((coupon.applicableTypes || []).filter(Boolean));

  return cartItems
    .map((item, index) => {
      const productId = toId(item.productId || item._id);
      const product = productById.get(productId);
      if (!product) return null;

      let eligible = true;
      if (coupon.scope === 'seller') {
        eligible = toId(product.sellerId) === toId(coupon.createdBy);
      } else if (coupon.scope === 'product') {
        eligible = toId(product.sellerId) === toId(coupon.createdBy) && applicableProductIds.has(productId);
      } else if (coupon.scope !== 'platform') {
        eligible = false;
      }

      if (eligible && applicableProductIds.size > 0) {
        eligible = applicableProductIds.has(productId);
      }

      if (eligible && applicableTypes.size > 0) {
        eligible = applicableTypes.has(product.type);
      }
      if (coupon.category && product.category?.[0] !== coupon.category) return null;
      if (coupon.states?.length && !coupon.states.includes(item.deliveryState)) return null;

      if (!eligible) return null;

      const qty = product.type === 'physical'
        ? Math.max(parseInt(item.qty, 10) || 1, 1)
        : 1;
      const variant = resolvePurchaseVariant(product, item.variantId);
      if (!variant) return null;
      const price = toNumber(variant.price ?? product.price);

      return {
        index,
        product,
        qty,
        subtotalPaise: Math.round(price * 100) * qty,
      };
    })
    .filter(Boolean);
};

const merchandiseDiscountPaise = (coupon, subtotalPaise) => {
  if (coupon.discountType === 'flat') return Math.min(subtotalPaise, Math.round(coupon.discountValue * 100));
  if (coupon.discountType !== 'percentage') return 0;
  const basisPoints = Math.round(coupon.discountValue * 100);
  const amount = Number((BigInt(subtotalPaise) * BigInt(basisPoints) + 5000n) / 10000n);
  return coupon.maxDiscountCap ? Math.min(amount, Math.round(coupon.maxDiscountCap * 100)) : amount;
};

const calculateCouponApplication = ({
  coupon,
  userId,
  cartTotal = 0,
  cartItems = [],
  products = [],
  now = new Date(),
}) => {
  const effectiveStatus = getCouponEffectiveStatus(coupon, now);
  if (!effectiveStatus.isUsable) {
    return {
      valid: false,
      message: effectiveStatus.message,
      effectiveStatus,
      discount: 0,
      isFreeShipping: false,
    };
  }

  const userUses = countUserUses(coupon, userId);
  if (userUses >= toNumber(coupon.perUserLimit, 1)) {
    return {
      valid: false,
      message: 'You have already used this coupon the maximum number of times.',
      effectiveStatus,
      discount: 0,
      isFreeShipping: false,
    };
  }

  const eligibleLines = buildEligibleCartLines({ coupon, cartItems, products });
  const hasProductContext = cartItems.length > 0 && products.length > 0;
  const eligiblePaise = hasProductContext
    ? eligibleLines.reduce((sum, line) => sum + line.subtotalPaise, 0)
    : Math.round(toNumber(cartTotal) * 100);

  if (hasProductContext && eligibleLines.length === 0) {
    return {
      valid: false,
      message: 'This coupon is not applicable to the selected products.',
      effectiveStatus,
      discount: 0,
      isFreeShipping: false,
    };
  }

  if (!Number.isSafeInteger(eligiblePaise) || eligiblePaise < Math.round(toNumber(coupon.minOrderValue) * 100)) {
    return {
      valid: false,
      message: `Minimum order value of Rs. ${toNumber(coupon.minOrderValue).toLocaleString('en-IN')} required for this coupon.`,
      effectiveStatus,
      discount: 0,
      isFreeShipping: false,
    };
  }

  const discountPaise = merchandiseDiscountPaise(coupon, eligiblePaise);
  let isFreeShipping = false;

  if (coupon.discountType === 'free_shipping') {
    isFreeShipping = !hasProductContext || eligibleLines.some((line) => line.product.type === 'physical');
  }

  return {
    valid: true,
    message: '',
    effectiveStatus,
    eligibleSubtotal: eligiblePaise / 100,
    eligibleLineIndexes: eligibleLines.map(line => line.index),
    discount: discountPaise / 100,
    isFreeShipping,
  };
};

const serializeCouponWithStatus = (coupon, now = new Date()) => {
  const plain = typeof coupon.toObject === 'function' ? coupon.toObject() : { ...coupon };
  delete plain.usedBy;
  delete plain.__v;
  const effectiveStatus = getCouponEffectiveStatus(coupon, now);
  return {
    ...plain,
    effectiveStatus: effectiveStatus.status,
    statusLabel: effectiveStatus.label,
    canActivate: effectiveStatus.canActivate,
  };
};

module.exports = {
  COUPON_CODE_MAX_LENGTH,
  COUPON_CODE_MIN_LENGTH,
  normalizeCouponCode,
  getCouponEffectiveStatus,
  calculateCouponApplication,
  merchandiseDiscountPaise,
  countUserUses,
  serializeCouponWithStatus,
};
