const Product  = require('../models/Product');
const moderation = require('../services/moderationListing');
const { classify, templates } = require('../utils/marketplaceTaxonomy');
const { trailFor } = require('../services/marketplaceNavigation');
const {available:moderationReady} = require('../services/moderationStorage');
const moderationUnavailable = res => res.status(503).json({success:false,
  message:'Review storage needs setup. Keep your work with Save on this device and retry later.'});
const { ModerationWork, ModerationFlag } = require('../models/marketplaceModeration');
const Review   = require('../models/Review');
const Order    = require('../models/Order');
const User     = require('../models/User');
const Cart     = require('../models/Cart');
const StoreSettings = require('../models/StoreSettings');
const cloudinary = require('../utils/cloudinary');
const { processProductThumbnail } = require('../services/backgroundRemovalService');
const { getDocumentFileSignatureValidationError } = require('../utils/documentSignatures');
const {
  getImageFileSignatureValidationError,
  getImageSignatureValidationError,
  getImageListSignatureValidationError,
} = require('../utils/imageSignatures');
const { getMediaFileSignatureValidationError } = require('../utils/mediaSignatures');
const { normalizeHttpUrl } = require('../utils/safeUrls');
const { normalizeSearchKeywords } = require('../utils/productSearchKeywords');
const { listingIdentity } = require('../utils/listingIdentity');
const { normalizeSearchTerm } = require('../utils/productSearchRank');
const { logWarn, sendSafeServerError } = require('../utils/safeErrorLog');
const { hasUserId } = require('../utils/userVisibility');
const { availableCard, cardStockFields, parseVariantId, resolvePurchaseVariant } = require('../utils/purchaseVariant');
const { readPreview, comparison, priceIssue, deliverable } = require('../services/marketplacePreview');
const { MIN_RETURN_WINDOW_DAYS } = require('../utils/catalogQcPolicy');
const { makeReturnPolicy } = require('../utils/orderReturnPolicy');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const MAX_CART_ITEM_QTY = Math.max(1, Number(process.env.MAX_CART_ITEM_QTY || process.env.MAX_ORDER_ITEM_QTY) || 99);
const SELLER_PRODUCT_DEFAULT_LIMIT = Math.max(1, Number(process.env.SELLER_PRODUCT_DEFAULT_LIMIT) || 20);
const SELLER_PRODUCT_MAX_LIMIT = Math.max(1, Number(process.env.SELLER_PRODUCT_MAX_LIMIT) || 100);
const SELLER_PRODUCT_MAX_PAGE = Math.max(1, Number(process.env.SELLER_PRODUCT_MAX_PAGE) || 1000);
const MARKETPLACE_PRODUCT_MAX_PAGE = Math.max(1, Number(process.env.MARKETPLACE_PRODUCT_MAX_PAGE) || 200);
const MARKETPLACE_SEARCH_MAX_PAGE = Math.max(1, Number(process.env.MARKETPLACE_SEARCH_MAX_PAGE) || 10);
const MARKETPLACE_SEARCH_MAX_LENGTH = Math.max(1, Number(process.env.MARKETPLACE_SEARCH_MAX_LENGTH) || 120);
const MARKETPLACE_FILTER_VALUE_MAX_LENGTH = Math.max(1, Number(process.env.MARKETPLACE_FILTER_VALUE_MAX_LENGTH) || 80);
const MARKETPLACE_CATEGORY_FILTER_MAX = Math.max(1, Number(process.env.MARKETPLACE_CATEGORY_FILTER_MAX) || 10);
const MARKETPLACE_MAX_PRICE_FILTER = Math.max(1, Number(process.env.MARKETPLACE_MAX_PRICE_FILTER) || 10000000);
const MARKETPLACE_QUERY_MAX_TIME_MS = Math.max(100, Number(process.env.MARKETPLACE_QUERY_MAX_TIME_MS) || 5000);
const MAX_WISHLIST_ITEMS = Math.max(1, Number(process.env.MAX_WISHLIST_ITEMS) || 500);
const DIGITAL_MAX_DOWNLOADS = Math.max(1, Number(process.env.DIGITAL_MAX_DOWNLOADS) || 100);
const REVIEW_TITLE_MAX_LENGTH = Math.max(1, Number(process.env.REVIEW_TITLE_MAX_LENGTH) || 100);
const REVIEW_BODY_MAX_LENGTH = Math.max(1, Number(process.env.REVIEW_BODY_MAX_LENGTH) || 1000);
const REVIEW_REPLY_MAX_LENGTH = Math.max(1, Number(process.env.REVIEW_REPLY_MAX_LENGTH) || 1000);
const MARKETPLACE_PRODUCT_TYPES = new Set(['digital', 'physical', 'service', 'external']);
const MAX_VARIANT_LISTINGS = 12;
const MAX_VARIANT_IMAGES = 8;
const MAX_VARIANT_SPECIFICATIONS = 30;
const MAX_VARIANT_BULLET_POINTS = 5;
const MARKETPLACE_SORT_FIELDS = new Set(['createdAt', 'newest', 'relevance', 'price', 'rating', 'popular']);
const PRODUCT_EXTERNAL_PLATFORMS = new Set(['Amazon', 'Etsy', 'Gumroad', 'Flipkart', 'Other']);
const PRODUCT_IMAGE_SIGNATURE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const PRODUCT_SERVER_ERROR_MESSAGE = 'Unable to process product request';

const getSafeProductErrorStatus = (error) => {
  const status = Number(error?.statusCode || error?.status);
  return Number.isInteger(status) && status >= 400 && status < 500 ? status : 500;
};

const sendProductError = (res, error) => {
  if (error?.name === 'ValidationError' && error.errors) {
    const field = Object.keys(error.errors)[0]?.split('.')[0];
    const labels = { title: 'title', price: 'selling price', physical: 'inventory and delivery details',
      compareAtPrice: 'MRP', variantListings: 'variant details', status: 'listing status' };
    if (Object.hasOwn(labels, field)) {
      return res.status(400).json({ success: false, field, message: 'Check the ' + labels[field] + '.' });
    }
  }
  const status = getSafeProductErrorStatus(error);
  if (status >= 500) {
    return sendSafeServerError(res, '[productController] request failed:', error, PRODUCT_SERVER_ERROR_MESSAGE);
  }

  return res.status(status).json({
    success: false,
    message: error?.message || 'Invalid product request',
    ...(error?.code === 'QUOTE_CHANGED' && { code: 'QUOTE_CHANGED' }),
    ...(error?.field && { field: error.field }),
  });
};

const digitalImageMimeTypesByExt = new Map([
  ['png', new Set(['image/png'])],
  ['jpg', new Set(['image/jpeg'])],
  ['jpeg', new Set(['image/jpeg'])],
  ['webp', new Set(['image/webp'])],
]);
const digitalMediaMimeTypesByExt = new Map([
  ['mp3', new Set(['audio/mpeg', 'audio/mp3'])],
  ['wav', new Set(['audio/wav', 'audio/wave', 'audio/x-wav'])],
  ['mp4', new Set(['audio/mp4', 'audio/m4a', 'audio/x-m4a', 'video/mp4'])],
  ['mov', new Set(['video/quicktime'])],
]);
const digitalDocumentMimeTypesByExt = new Map([
  ['pdf', new Set(['application/pdf'])],
  ['zip', new Set(['application/zip', 'application/x-zip-compressed'])],
  ['epub', new Set(['application/epub+zip', 'application/zip', 'application/x-zip-compressed'])],
  ['txt', new Set(['text/plain'])],
  ['doc', new Set(['application/msword'])],
  ['docx', new Set(['application/vnd.openxmlformats-officedocument.wordprocessingml.document'])],
  ['ppt', new Set(['application/vnd.ms-powerpoint'])],
  ['pptx', new Set(['application/vnd.openxmlformats-officedocument.presentationml.presentation'])],
  ['xls', new Set(['application/vnd.ms-excel'])],
  ['xlsx', new Set(['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])],
]);

const parseBoundedInt = (value, fallback, min, max) => {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
};

const extractCloudinaryPublicId = (url = '') => {
  const match = String(url).match(/\/upload\/(?:v\d+\/)?(.+?)(?:\.[a-z0-9]+)?(?:\?.*)?$/i);
  return match ? decodeURIComponent(match[1]) : '';
};

const resolveAPlusUploadReferences = (value, uploads) => {
  if (Array.isArray(value)) return value.map((item) => resolveAPlusUploadReferences(item, uploads));
  if (!value || typeof value !== 'object') return value;

  if (Object.prototype.hasOwnProperty.call(value, '__upload')) {
    const index = Number(value.__upload);
    if (!Number.isInteger(index) || !uploads[index]?.secure_url) {
      throw buildValidationError('A+ content image information is incomplete.');
    }
    return uploads[index].secure_url;
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, resolveAPlusUploadReferences(item, uploads)])
  );
};

const getAPlusImagePublicIds = (value, publicIds = []) => {
  if (Array.isArray(value)) {
    value.forEach((item) => getAPlusImagePublicIds(item, publicIds));
  } else if (value && typeof value === 'object') {
    Object.values(value).forEach((item) => getAPlusImagePublicIds(item, publicIds));
  } else if (typeof value === 'string') {
    const publicId = extractCloudinaryPublicId(value);
    if (publicId) publicIds.push(publicId);
  }
  return publicIds;
};

const parseJsonField = (value) => {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') return value;

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

const parseArrayField = (value) => {
  const parsed = parseJsonField(value);
  if (parsed === undefined) return undefined;
  return Array.isArray(parsed) ? parsed : [parsed].filter(Boolean);
};

const parseObjectField = (value) => {
  const parsed = parseJsonField(value);
  if (parsed === undefined) return undefined;
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
};

const getUploadedFiles = (req, field) => {
  if (Array.isArray(req.files)) return field === 'images' ? req.files : [];
  return Array.isArray(req.files?.[field]) ? req.files[field] : [];
};

const parseBooleanField = (value) => {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return ['true', '1', 'yes', 'on'].includes(normalized);
  }
  return Boolean(value);
};

const buildValidationError = (message, statusCode = 400) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const normalizeReturnWindow = (value) => {
  if (!Number.isSafeInteger(value) || value < MIN_RETURN_WINDOW_DAYS) {
    throw buildValidationError(`Enter a return window of at least ${MIN_RETURN_WINDOW_DAYS} whole days.`);
  }
  return value;
};

const normalizeBoundedOptionalText = (value, maxLength, fieldName) => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw buildValidationError(`${fieldName} must be text.`);
  }
  const text = value.replace(/\s+/g, ' ').trim();
  if (text.length > maxLength) {
    throw buildValidationError(`${fieldName} must be ${maxLength} characters or fewer.`);
  }
  return text;
};

const normalizeVariantListings = (value) => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > MAX_VARIANT_LISTINGS) {
    throw buildValidationError(`A product can have up to ${MAX_VARIANT_LISTINGS} variants.`);
  }

  const ids = new Set();
  return value.map((variant) => {
    const id = normalizeBoundedOptionalText(variant?.id, 120, 'Variant id');
    if (!id || ids.has(id)) throw buildValidationError('Every variant needs a unique id.');
    ids.add(id);

    const values = variant?.values && typeof variant.values === 'object' && !Array.isArray(variant.values)
      ? Object.fromEntries(Object.entries(variant.values).slice(0, 3).map(([key, item]) => [
        normalizeBoundedOptionalText(key, 80, 'Variant option name'),
        normalizeBoundedOptionalText(item, 80, 'Variant option'),
      ]).filter(([key, item]) => key && item))
      : {};
    const price = Number(variant?.price);
    const stock = Number(variant?.stock || 0);
    const compareAtPrice = variant?.compareAtPrice === null || variant?.compareAtPrice === undefined || variant?.compareAtPrice === ''
      ? null
      : Number(variant.compareAtPrice);
    if (!Number.isFinite(price) || price < 0 || !Number.isFinite(stock) || stock < 0 || (compareAtPrice !== null && (!Number.isFinite(compareAtPrice) || compareAtPrice < 0))) {
      throw buildValidationError('Variant price, MRP, and stock must be valid positive numbers.');
    }

    const specifications = (Array.isArray(variant?.specifications) ? variant.specifications : [])
      .slice(0, MAX_VARIANT_SPECIFICATIONS)
      .map((item) => ({
        key: normalizeBoundedOptionalText(item?.key, 120, 'Variant specification key'),
        value: normalizeBoundedOptionalText(item?.value, 500, 'Variant specification value'),
      }))
      .filter((item) => item.key || item.value);

    return {
      id,
      values,
      active: variant.active !== false,
      title: normalizeBoundedOptionalText(variant?.title, 200, 'Variant title'),
      description: normalizeBoundedOptionalText(variant?.description, 10000, 'Variant description'),
      specifications,
      bulletPoints: (Array.isArray(variant?.bulletPoints) ? variant.bulletPoints : [])
        .slice(0, MAX_VARIANT_BULLET_POINTS)
        .map((item) => normalizeBoundedOptionalText(item, 500, 'Variant bullet point'))
        .filter(Boolean),
      sku: normalizeBoundedOptionalText(variant?.sku, 120, 'Variant SKU'),
      price,
      compareAtPrice,
      stock,
      seoTitle: normalizeBoundedOptionalText(variant?.seoTitle, 200, 'Variant SEO title'),
      seoDescription: normalizeBoundedOptionalText(variant?.seoDescription, 160, 'Variant SEO description'),
      promoBanner: normalizeBoundedOptionalText(variant?.promoBanner, 300, 'Variant promo banner'),
      badges: (Array.isArray(variant?.badges) ? variant.badges : [])
        .slice(0, 8)
        .map((item) => normalizeBoundedOptionalText(item, 60, 'Variant badge'))
        .filter(Boolean),
    };
  });
};

const normalizeVariantImageManifest = (value, variants = []) => {
  if (!variants.length) return [];
  if (!Array.isArray(value) || value.length !== variants.length) {
    throw buildValidationError('Variant image information is incomplete.');
  }

  const variantIds = new Set(variants.map((variant) => variant.id));
  const countsById = new Map();
  value.forEach((item) => {
    const id = String(item?.variantId || '');
    if (!variantIds.has(id) || countsById.has(id)) {
      throw buildValidationError('Variant image information is incomplete.');
    }
    countsById.set(id, Number(item?.count));
  });
  return variants.map((variant) => {
    const count = countsById.get(variant.id);
    if (!Number.isInteger(count) || count < 0 || count > MAX_VARIANT_IMAGES) {
      throw buildValidationError(`Each variant can have up to ${MAX_VARIANT_IMAGES} images.`);
    }
    return count;
  });
};

const uploadBufferToCloudinary = (file, folder) => {
  const signatureError = getImageSignatureValidationError(file, PRODUCT_IMAGE_SIGNATURE_MIME_TYPES);
  if (signatureError) {
    throw buildValidationError(signatureError);
  }

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder },
      (err, result) => (err ? reject(err) : resolve(result))
    );
    stream.end(file.buffer);
  });
};

const getDigitalFileSignatureValidationError = async (file) => {
  const ext = path.extname(file?.originalname || '').replace(/^\./, '').toLowerCase();
  if (digitalImageMimeTypesByExt.has(ext)) {
    return getImageFileSignatureValidationError(file, digitalImageMimeTypesByExt.get(ext));
  }
  if (digitalMediaMimeTypesByExt.has(ext)) {
    return getMediaFileSignatureValidationError(file, digitalMediaMimeTypesByExt.get(ext));
  }
  if (digitalDocumentMimeTypesByExt.has(ext)) {
    return getDocumentFileSignatureValidationError(file, digitalDocumentMimeTypesByExt.get(ext));
  }
  return 'This digital file type is not allowed';
};

const compactUnique = (values = []) =>
  [...new Set(values.filter(Boolean).map(value => String(value)))];

const parseCartQuantity = (value, { allowZero = false } = {}) => {
  const parsed = Number(value);
  const minimum = allowZero ? 0 : 1;
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > MAX_CART_ITEM_QTY) return null;
  return parsed;
};
const physicalMinimumQty = product => Math.max(1, Number(product?.physical?.minimumOrderQuantity) || 1);
const physicalStockQty = product => Math.max(0, Number(product?.physical?.stock) || 0);
const CART_PRODUCT_POPULATE_FIELDS = 'title slug thumbnail price compareAtPrice type category status averageRating reviewCount ' +
  'physical.shippingFee physical.estimatedDeliveryDays physical.returnWindowDays isFree sellerId ' + cardStockFields;
const cartLineMatch = (productId, variantId) => ({ productId, variantId: variantId || { $in: [null, ''] } });

const buildCartItemSnapshot = (product, qty, variant) => ({
  productId: product._id,
  ...(variant.id && { variantId: variant.id }),
  qty,
  priceSnapshot: variant.price ?? product.price,
  titleSnapshot: variant.title || product.title,
  thumbnailSnapshot: variant.thumbnail || product.thumbnail,
});

const buildCartItemSnapshotSet = (product, variant) => ({
  'items.$.priceSnapshot': variant.price ?? product.price,
  'items.$.titleSnapshot': variant.title || product.title,
  'items.$.thumbnailSnapshot': variant.thumbnail || product.thumbnail,
});

const ensureUserCart = async (userId) => {
  try {
    await Cart.updateOne(
      { userId },
      { $setOnInsert: { userId, items: [], couponCode: '' } },
      { upsert: true }
    );
  } catch (error) {
    if (error?.code !== 11000) throw error;
  }
};

const getPopulatedCartForUser = async (userId) => {
  const cart = await Cart.findOne({ userId })
    .populate({ path: 'items.productId', match: deliverable(), select: CART_PRODUCT_POPULATE_FIELDS+' qcManaged qcApproval qcBlocked qcValidUntil',
      transform: (doc, id) => doc || { _id: id, status: 'deleted' } })
    .lean();
  if (!cart) return { items: [], couponCode: '' };
  for (const item of cart.items) {
    const product = item.productId;
    if (!product) { item.unavailable = true; continue; }
    const variant = resolvePurchaseVariant(product, item.variantId);
    const { variantListings, qcManaged, qcApproval, qcBlocked, qcValidUntil, ...publicProduct } = product;
    item.productId = publicProduct;
    if (product.type === 'physical') publicProduct.returnPolicy = makeReturnPolicy(product);
    const mrp = item.variantId ? variantListings?.find(v => v.id === item.variantId)?.compareAtPrice : product.compareAtPrice;
    publicProduct.compareAtPrice = variant ? comparison(variant.price ?? product.price, mrp) : null;
    const stock = variant?.id ? variant.stock : product.physical?.stock;
    item.unavailable = !variant || product.status !== 'active' ||
      (product.type === 'physical' && (!Number.isSafeInteger(stock) || stock < item.qty ||
        item.qty < (product.physical?.minimumOrderQuantity || 1))) ||
      Boolean(qcManaged && (!qcApproval || qcBlocked || !(qcValidUntil>new Date())));
    if (variant?.id) {
      publicProduct.title = variant.title;
      publicProduct.price = variant.price;
      publicProduct.thumbnail = variant.thumbnail;
      publicProduct.physical = { ...product.physical, stock: variant.stock };
    } else if (item.variantId) {
      publicProduct.title = item.titleSnapshot;
      publicProduct.price = item.priceSnapshot;
      publicProduct.thumbnail = item.thumbnailSnapshot;
    }
  }
  return cart;
};

const parseImageListField = (value) => compactUnique(parseArrayField(value) || []);
const topCountKeys = (counts = {}, limit = 6) =>
  Object.entries(counts || {})
    .sort((a, b) => (b[1] || 0) - (a[1] || 0))
    .slice(0, limit)
    .map(([key]) => key)
    .filter(Boolean);
const MARKETPLACE_PREF_LIMITS = {
  products: 20,
  categories: 20,
  types: 8,
};

const escapeRegex = (value = '') =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const normalizeMarketplaceFilterValue = (value = '') =>
  String(value || '').trim().slice(0, MARKETPLACE_FILTER_VALUE_MAX_LENGTH);

const normalizeMarketplaceCategories = (value) => {
  const rawValues = Array.isArray(value) ? value : [value];
  return compactUnique(
    rawValues
      .flatMap(item => String(item || '').split(','))
      .map(normalizeMarketplaceFilterValue)
      .filter(Boolean)
  ).slice(0, MARKETPLACE_CATEGORY_FILTER_MAX);
};

const parseMarketplaceNumberFilter = (value, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) => {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    return undefined;
  }
  return parsed;
};

const normalizeProductSlugParam = (value = '') => String(value || '').trim().toLowerCase();

const isValidProductSlug = (value = '') =>
  value.length > 0 && value.length <= 220 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);

const buildMarketplaceSearchQuery = (baseQuery, search) => {
  const term = normalizeSearchTerm(search);
  if (!term) return baseQuery;

  const containsRegex = new RegExp(escapeRegex(term), 'i');
  const matchingTypes = templates.filter(t =>
    [t.department, t.subcategory, t.label].some(name => containsRegex.test(name))).map(t => t.key);
  // A substring match already covers exact matches. Ranking still gives
  // exact titles and slugs precedence before pagination.
  const tokenRegexes = [...new Set(term
    .split(' ')
    .filter(token => token.length > 1 && token !== term)
    .slice(0, 5))]
    .map(token => new RegExp(escapeRegex(token), 'i'));

  const searchOr = [
    { title: containsRegex },
    { slug: containsRegex },
    { 'listingIdentity.brand': containsRegex },
    { 'listingIdentity.modelNumber': containsRegex },
    { searchKeywords: containsRegex },
    { tags: containsRegex },
    { category: containsRegex },
    ...(matchingTypes.length ? [catalogueFilter(matchingTypes)] : []),
    { description: containsRegex },
    ...tokenRegexes.flatMap(regex => ([
      { title: regex },
      { tags: regex },
      { category: regex },
    ])),
  ];

  return { ...baseQuery, $or: searchOr };
};


const normalizeSignalList = (items = [], keyName, limit) =>
  [...items]
    .filter(item => item?.[keyName])
    .map(item => ({
      [keyName]: String(item[keyName]),
      count: Math.max(parseInt(item.count, 10) || 1, 1),
      lastSeenAt: item.lastSeenAt || new Date(),
    }))
    .sort((a, b) => {
      const countDiff = (b.count || 0) - (a.count || 0);
      if (countDiff) return countDiff;
      return new Date(b.lastSeenAt || 0) - new Date(a.lastSeenAt || 0);
    })
    .slice(0, limit);

const bumpSignalList = (items = [], keyName, value, limit) => {
  if (!value) return normalizeSignalList(items, keyName, limit);
  const now = new Date();
  const normalizedValue = String(value);
  const next = normalizeSignalList(items, keyName, limit + 1);
  const existing = next.find(item => item[keyName] === normalizedValue);
  if (existing) {
    existing.count += 1;
    existing.lastSeenAt = now;
  } else {
    next.push({ [keyName]: normalizedValue, count: 1, lastSeenAt: now });
  }
  return normalizeSignalList(next, keyName, limit);
};

const normalizeRecentProducts = (items = []) =>
  [...items]
    .filter(item => item?.productId)
    .map(item => ({
      productId: item.productId,
      views: Math.max(parseInt(item.views, 10) || 1, 1),
      viewedAt: item.viewedAt || new Date(),
    }))
    .sort((a, b) => new Date(b.viewedAt || 0) - new Date(a.viewedAt || 0))
    .slice(0, MARKETPLACE_PREF_LIMITS.products);

const bumpRecentProduct = (items = [], productId) => {
  const productIdString = String(productId);
  const now = new Date();
  const next = normalizeRecentProducts(items).filter(item => String(item.productId) !== productIdString);
  const existing = normalizeRecentProducts(items).find(item => String(item.productId) === productIdString);
  next.unshift({
    productId,
    views: existing ? existing.views + 1 : 1,
    viewedAt: now,
  });
  return next.slice(0, MARKETPLACE_PREF_LIMITS.products);
};

const formatMarketplacePreferences = (preferences = {}) => ({
  recentProducts: (preferences.recentProducts || [])
    .map(item => item?.productId?.type ? { ...item, productId: availableCard(item.productId) } : item)
    .filter(item => item?.productId)
    .map(item => {
      const product = item.productId;
      const isPopulated = typeof product === 'object' && product?._id;
      return {
        id: String(isPopulated ? product._id : product),
        title: isPopulated ? product.title : '',
        selectedVariantId: product.selectedVariantId,
        slug: isPopulated ? product.slug : '',
        thumbnail: isPopulated ? product.thumbnail : '',
        price: isPopulated ? product.price : 0,
        isFree: isPopulated ? product.isFree : false,
        type: isPopulated ? product.type : '',
        category: isPopulated ? product.category || [] : [],
        views: item.views || 1,
        viewedAt: item.viewedAt,
      };
    }),
  categoryCounts: Object.fromEntries((preferences.categorySignals || []).map(item => [item.category, item.count || 1]).filter(([key]) => key)),
  typeCounts: Object.fromEntries((preferences.typeSignals || []).map(item => [item.type, item.count || 1]).filter(([key]) => key)),
  updatedAt: preferences.updatedAt || null,
});

const sanitizePublicProduct = (product, { includeDigitalPreview = false } = {}) => {
  if (!product) return product;
  const obj = typeof product.toObject === 'function' ? product.toObject() : { ...product };

  delete obj.imagePublicIds;
  delete obj.qcApproval;
  delete obj.qcManaged;
  delete obj.qcDraft;
  delete obj.qcDraftRevision;
  delete obj.initialDraft;
  delete obj.qcBlocked;
  delete obj.qcSellerPaused;
  delete obj.qcValidUntil;
  delete obj.transparentThumbnailPublicId;
  delete obj.backgroundRemovalStatus;
  delete obj.backgroundRemovalError;
  delete obj.backgroundRemovalSourceHash;
  delete obj.backgroundRemovedAt;
  delete obj.searchKeywords;
  delete obj.__v;
  if (Array.isArray(obj.variantListings)) {
    obj.variantListings = obj.variantListings.map((variant) => {
      const { imagePublicIds, ...publicVariant } = variant;
      return publicVariant;
    });
  }

  if (obj.digital) {
    obj.digital = { ...obj.digital };
    delete obj.digital.fileUrl;
    delete obj.digital.filePublicId;
    if (!includeDigitalPreview) delete obj.digital.previewUrl;
  }

  return obj;
};

const getProductImagePublicIds = (product) =>
  compactUnique([
    ...(product.imagePublicIds || []),
    ...(product.images || []).map(extractCloudinaryPublicId),
    ...(product.variantListings || []).flatMap((variant) => [
      ...(variant.imagePublicIds || []),
      ...(variant.images || []).map(extractCloudinaryPublicId),
    ]),
    ...getAPlusImagePublicIds(product.decoration?.aPlusContent),
    product.thumbnail ? extractCloudinaryPublicId(product.thumbnail) : '',
    product.transparentThumbnailPublicId,
    product.transparentThumbnail ? extractCloudinaryPublicId(product.transparentThumbnail) : '',
    product.digital?.previewUrl ? extractCloudinaryPublicId(product.digital.previewUrl) : '',
  ]);

const destroyCloudinaryAssets = async ({ imagePublicIds = [], rawPublicIds = [] } = {}) => {
  const imageDeletes = compactUnique(imagePublicIds).map(publicId =>
    cloudinary.uploader.destroy(publicId, { resource_type: 'image', invalidate: true })
  );
  const rawDeletes = compactUnique(rawPublicIds).map(publicId =>
    cloudinary.uploader.destroy(publicId, { resource_type: 'raw', invalidate: true })
  );

  return Promise.allSettled([...imageDeletes, ...rawDeletes]);
};

const normalizeExternalProductDetails = (external) => {
  if (external === undefined) return undefined;
  if (!external || typeof external !== 'object') return {};
  const platform = PRODUCT_EXTERNAL_PLATFORMS.has(external.platform) ? external.platform : 'Other';
  return {
    url: normalizeHttpUrl(external.url),
    platform,
  };
};

const normalizeDigitalDetails = (digital, existing = {}) => {
  if (digital === undefined) return undefined;
  const current = existing?.toObject ? existing.toObject() : (existing || {});
  const maxDownloads = parseBoundedInt(
    digital?.maxDownloads ?? current.maxDownloads,
    Number(current.maxDownloads) || 5,
    1,
    DIGITAL_MAX_DOWNLOADS
  );
  const previewUrl = digital?.previewUrl !== undefined
    ? normalizeHttpUrl(digital.previewUrl)
    : (current.previewUrl || '');

  return {
    fileUrl: current.fileUrl || '',
    filePublicId: current.filePublicId || '',
    fileSize: Number(current.fileSize || 0),
    fileFormat: current.fileFormat || '',
    maxDownloads,
    previewUrl,
  };
};

const normalizeProductBody = (body = {}) => ({
  ...body,
  category: parseArrayField(body.category),
  tags: parseArrayField(body.tags),
  searchKeywords: normalizeSearchKeywords(body.searchKeywords),
  specifications: parseArrayField(body.specifications),
  digital: parseObjectField(body.digital),
  physical: parseObjectField(body.physical),
  service: parseObjectField(body.service),
  external: normalizeExternalProductDetails(parseObjectField(body.external)),
  decoration: parseObjectField(body.decoration),
  variantListings: normalizeVariantListings(parseArrayField(body.variantListings)),
  variantImageManifest: parseArrayField(body.variantImageManifest),
  isFree: parseBooleanField(body.isFree),
  replaceImages: parseBooleanField(body.replaceImages),
});

function catalogueFilter(keys) {
  return { type: 'physical', 'catalogue.templateKey': { $in: keys },
    ...(moderation.enabled() && { qcManaged: true }) };
}

function applyDirectCatalogue(product, body) {
  const key = body.templateKey === undefined ? product.catalogue?.templateKey : body.templateKey;
  if (product.type !== 'physical' && key) {
    throw Object.assign(buildValidationError('Product types are for physical listings.'), { field: 'category' });
  }
  if (product.type === 'physical' && moderation.enabled() && (key || '') !== (product.catalogue?.templateKey || '')) {
    throw Object.assign(buildValidationError('Choose the product type in Inventory checks and submit it for review.', 409),
      { field: 'templateKey' });
  }
  if (key) product.catalogue = classify(product.category, key, product.specifications, product.status === 'draft');
  else if (product.catalogue) product.catalogue = null;
}

function checkProductFields(body, creating) {
  if (body.templateKey !== undefined && (typeof body.templateKey !== 'string' || body.templateKey.length > 80)) {
    throw Object.assign(buildValidationError('Choose a valid product type.'), { field: 'category' });
  }
  if ((creating || body.title !== undefined) &&
      (typeof body.title !== 'string' || !body.title.trim() || body.title.trim().length > 200)) {
    throw Object.assign(buildValidationError('Enter a product title of up to 200 characters.'), { field: 'title' });
  }
  if (body.price !== undefined && body.price !== '' &&
      (!['string', 'number'].includes(typeof body.price) || !Number.isFinite(Number(body.price)) || Number(body.price) < 0)) {
    throw Object.assign(buildValidationError('Enter a valid selling price.'), { field: 'price' });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
//  PUBLIC — Browse & Search
// ─────────────────────────────────────────────────────────────────────────────

// Public, read-only and deliberately separate from PDP view tracking.
exports.getCataloguePreview = async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { id } = req.params;
  if (!/^[a-f0-9]{24}$/i.test(id) || Object.keys(req.query).length) {
    return res.status(400).json({ success: false, message: 'Invalid preview request.' });
  }
  const start = performance.now();
  try {
    const product = await readPreview(id.toLowerCase(), MAX_CART_ITEM_QTY, MARKETPLACE_QUERY_MAX_TIME_MS);
    res.set('Server-Timing', 'preview;dur=' + Math.round(performance.now() - start));
    if (!product) return res.status(404).json({ success: false, message: 'This product is no longer available.' });
    return res.json({ success: true, product });
  } catch {
    return res.status(503).json({ success: false, message: 'Preview temporarily unavailable.' });
  }
};

// GET /api/marketplace/catalogue/sections
exports.getCatalogueSections = async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (Object.keys(req.query).length) {
    return res.status(400).json({ success: false, message: 'Catalogue sections take no parameters.' });
  }
  const start = performance.now();
  try {
    const data = await require('../services/marketplaceSections').catalogue(MARKETPLACE_QUERY_MAX_TIME_MS);
    res.set('Server-Timing', 'catalogue;dur=' + Math.round(performance.now() - start));
    return res.json(data);
  } catch {
    return res.status(503).json({ success: false, message: 'Catalogue temporarily unavailable.' });
  }
};

// GET /api/marketplace
exports.getProducts = async (req, res) => {
  res.set?.('Cache-Control', 'private, no-store');
  try {
    const {
      type, category, minPrice, maxPrice, search,
      sort = 'createdAt', order = 'desc',
      page = 1, limit = 20, isFree, rating, includeCategories,
    } = req.query;

    const scalar = [type, search, sort, order, minPrice, maxPrice, rating, isFree, page, limit, includeCategories];
    if (scalar.some(v => v !== undefined && !['string', 'number'].includes(typeof v)) ||
        !MARKETPLACE_SORT_FIELDS.has(sort) || !['asc', 'desc'].includes(order) ||
        [page, limit].some(v => !/^[1-9]\d{0,8}$/.test(v)) ||
        [isFree, includeCategories].some(v => v !== undefined && !['true', 'false'].includes(v)) ||
        [minPrice, maxPrice, rating].some(v => v !== undefined && v !== '' && !/^(?:\d+|\d*\.\d{1,2})$/.test(v))) {
      return res.status(400).json({ success: false, message: 'Invalid marketplace filters or sorting.' });
    }
    const labels = (Array.isArray(category) ? category : [category ?? '']).flatMap(c =>
      typeof c === 'string' ? c.split(',') : [null]);
    if (labels.length > MARKETPLACE_CATEGORY_FILTER_MAX || labels.some(c => c === null ||
        c.trim().length > MARKETPLACE_FILTER_VALUE_MAX_LENGTH || /[\x00-\x1f\x7f]/.test(c))) {
      return res.status(400).json({ success: false, message: 'Invalid category filter.' });
    }
    const normalizedSearch = normalizeSearchTerm(search).normalize('NFC');
    if (normalizedSearch.length > MARKETPLACE_SEARCH_MAX_LENGTH) {
      return res.status(400).json({
        success: false,
        message: `Search query must be ${MARKETPLACE_SEARCH_MAX_LENGTH} characters or fewer.`,
      });
    }

    const maxPage = normalizedSearch ? MARKETPLACE_SEARCH_MAX_PAGE : MARKETPLACE_PRODUCT_MAX_PAGE;
    if (Number.parseInt(page, 10) > maxPage) {
      return res.status(400).json({ success: false, message: 'End of results. Narrow your search or change the filters.' });
    }
    const parsedPage = parseBoundedInt(page, 1, 1, maxPage);
    const parsedLimit = parseBoundedInt(limit, 20, 1, 50);
    const skip = (parsedPage - 1) * parsedLimit;

    const baseQuery = { status: 'active' };
    const collection = req.query.collection;
    if (collection !== undefined) {
      if (!['deals', 'bestsellers', 'local'].includes(collection) || normalizedSearch) {
        return res.status(400).json({ success: false, message: 'Choose a marketplace collection or search separately.' });
      }
      if (collection === 'bestsellers') baseQuery['stats.sales'] = { $gt: 0 };
      if (collection === 'local') baseQuery.$and = [{ category: 'Handmade and local goods' }];
    }
    if (type) {
      const normalizedType = String(type || '').trim().toLowerCase();
      if (!MARKETPLACE_PRODUCT_TYPES.has(normalizedType)) {
        return res.status(400).json({ success: false, message: 'Invalid product type.' });
      }
      baseQuery.type = normalizedType;
    }
    const categories = normalizeMarketplaceCategories(category);
    if (categories.length) {
      // Keep the existing flat filter and expand hierarchy labels to a bounded set of pinned types.
      const paths = new Set();
      const keys = [];
      for (const t of templates) {
        const hits = [t.department, t.subcategory, t.label].filter(name => categories.includes(name));
        if (hits.length) keys.push(t.key);
        for (const name of hits) paths.add(name);
      }
      // A free-form legacy tag cannot act as a reviewed catalogue path.
      if (keys.length) baseQuery.$and = [...(baseQuery.$and || []), { $or: [
        { category: { $in: categories.filter(name => !paths.has(name)) } },
        { type: { $ne: 'physical' }, category: { $in: categories } },
        catalogueFilter(keys),
      ] }];
      else baseQuery.category = { $in: categories };
    }
    if (isFree === 'true') baseQuery.isFree = true;
    if (minPrice || maxPrice) {
      const parsedMinPrice = parseMarketplaceNumberFilter(minPrice, { min: 0, max: MARKETPLACE_MAX_PRICE_FILTER });
      const parsedMaxPrice = parseMarketplaceNumberFilter(maxPrice, { min: 0, max: MARKETPLACE_MAX_PRICE_FILTER });
      if (parsedMinPrice === undefined || parsedMaxPrice === undefined) {
        return res.status(400).json({ success: false, message: 'Invalid price filter.' });
      }
      if (parsedMinPrice !== null && parsedMaxPrice !== null && parsedMinPrice > parsedMaxPrice) {
        return res.status(400).json({ success: false, message: 'Minimum price cannot exceed maximum price.' });
      }
      baseQuery.price = {};
      if (parsedMinPrice !== null) baseQuery.price.$gte = parsedMinPrice;
      if (parsedMaxPrice !== null) baseQuery.price.$lte = parsedMaxPrice;
    }
    if (rating) {
      const parsedRating = parseMarketplaceNumberFilter(rating, { min: 0, max: 5 });
      if (parsedRating === undefined) {
        return res.status(400).json({ success: false, message: 'Invalid rating filter.' });
      }
      if (parsedRating !== null) baseQuery.averageRating = { $gte: parsedRating };
    }
    const query = buildMarketplaceSearchQuery(baseQuery, normalizedSearch);

    const sortObj = {};
    if (sort === 'popular' || (collection === 'bestsellers' && sort === 'createdAt')) sortObj['stats.sales'] = -1;
    else if (sort === 'price') sortObj.price = order === 'asc' ? 1 : -1;
    else if (sort === 'rating') sortObj.averageRating = -1;
    else sortObj.createdAt = -1;
    // Existing search clients send createdAt for the default relevance order.
    const rank = sort === 'createdAt' || sort === 'relevance';
    const navigation = includeCategories === 'true' && categories.length <= 1
      ? { category: categories[0] || '', reviewed: moderation.enabled(), maxLength: MARKETPLACE_FILTER_VALUE_MAX_LENGTH }
      : null;
    const [products, total, choices] = await require('../services/marketplaceDeals')(
      query, sortObj, skip, parsedLimit, MARKETPLACE_QUERY_MAX_TIME_MS,
      { deals: collection === 'deals', search: rank ? normalizedSearch : '', navigation });

    res.json({
      success: true,
      products: products.map(product => sanitizePublicProduct(product)),
      ...(navigation && { navigation: { trail: trailFor(navigation.category), categories: choices } }),
      total,
      page:  parsedPage,
      limit: parsedLimit,
      pages: Math.min(maxPage, Math.ceil(total / parsedLimit)),
      truncated: total > parsedLimit * maxPage,
    });
  } catch (error) {
    const statusCode = error.statusCode && error.statusCode < 500 ? error.statusCode : 500;
    res.status(statusCode).json({
      success: false,
      message: statusCode >= 500 ? 'Failed to load products' : error.message,
    });
  }
};

// GET /api/marketplace/suggestions?q=
exports.getProductSuggestions = async (req, res) => {
  res.set?.('Cache-Control', 'private, no-store');
  try {
    const term = normalizeSearchTerm(req.query.q).normalize('NFC');
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 8, 4), 12);

    if (term.length > MARKETPLACE_SEARCH_MAX_LENGTH) {
      return res.status(400).json({
        success: false,
        message: `Search query must be ${MARKETPLACE_SEARCH_MAX_LENGTH} characters or fewer.`,
      });
    }

    if (term.length < 2) {
      return res.json({ success: true, suggestions: [] });
    }

    const query = buildMarketplaceSearchQuery({ status: 'active' }, term);
    const [products] = await require('../services/marketplaceDeals')(query, { createdAt: -1 },
      0, limit, MARKETPLACE_QUERY_MAX_TIME_MS, { deals: false, search: term, suggestions: true });
    const categoryCounts = new Map();
    const tagCounts = new Map();

    products.forEach(product => {
      (product.category || []).forEach(category => {
        if (normalizeSearchTerm(category).includes(term)) {
          categoryCounts.set(category, (categoryCounts.get(category) || 0) + 1);
        }
      });
      (product.tags || []).forEach(tag => {
        if (normalizeSearchTerm(tag).includes(term)) {
          tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
        }
      });
    });

    const productSuggestions = products.map(product => ({
      type: 'product',
      selectedVariantId: product.selectedVariantId,
      label: product.title,
      value: product.title,
      slug: product.slug,
      thumbnail: product.thumbnail,
      price: product.price,
      isFree: product.isFree,
      productType: product.type,
    }));

    const categorySuggestions = [...categoryCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([category, count]) => ({
        type: 'category',
        label: category,
        value: category,
        count,
      }));

    const tagSuggestions = [...tagCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([tag, count]) => ({
        type: 'search',
        label: tag,
        value: tag,
        count,
      }));

    res.json({
      success: true,
      suggestions: [
        ...productSuggestions,
        ...categorySuggestions,
        ...tagSuggestions,
      ].slice(0, limit + 4),
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to load product suggestions' });
  }
};

const groupPendingReads = require('../utils/groupPendingReads');
const groupRecent = groupPendingReads();
const groupPreferences = groupPendingReads();
const recentFields = 'title slug thumbnail price isFree type category status ' + cardStockFields;
const historyMatch = () => ({ status: 'active', currency: 'INR', ...deliverable() });

// A guest's local history is a list of candidates, never proof of publication.
exports.getRecentProducts = async (req, res) => {
  res.set?.('Cache-Control', 'private, no-store');
  const ids = req.body?.ids;
  if (!Array.isArray(ids) || ids.length > 20 || ids.some(id => typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id))) {
    return res.status(400).json({ success: false, message: 'Choose up to 20 products.' });
  }
  try {
    const products = await groupRecent(JSON.stringify(ids), () =>
      Product.find({ ...historyMatch(), _id: { $in: ids } })
        .select(recentFields).lean().maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS).exec());
    const byId = new Map(products.map(product => [String(product._id), product]));
    const recentProducts = [...new Set(ids)].map(id => ({ productId: byId.get(id) }));
    return res.json({ success: true, ...formatMarketplacePreferences({ recentProducts }) });
  } catch (error) {
    return sendProductError(res, error);
  }
};

async function readPersonalization(buyerId) {
  const user = await User.findById(buyerId)
    .select({ marketplacePreferences: 1, wishlist: { $slice: -MAX_WISHLIST_ITEMS } })
    .lean().maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS)
    .populate({ path: 'marketplacePreferences.recentProducts.productId', select: recentFields, match: historyMatch(),
      options: { maxTimeMS: MARKETPLACE_QUERY_MAX_TIME_MS } });

  const prefs = user?.marketplacePreferences || {};
  const savedIds = user?.wishlist || [];
  // Saved items are interest signals only. Never put private membership in the public catalogue.
  // Exclude the whole wishlist, but limit the cost of reading category signals.
  const saved = savedIds.length ? await Product.find({ ...historyMatch(), _id: { $in: savedIds.slice(-20) } })
    .select('category type price ' + cardStockFields).lean().maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS) : [];
  const savedCategories = compactUnique(saved.filter(availableCard).flatMap(p => p.category || []))
    .filter(c => c !== 'Other').slice(0, 6);
  const filteredPrefs = {
    ...prefs,
    recentProducts: (prefs.recentProducts || []).filter(item => item.productId?.status === 'active'),
  };
  const formattedPrefs = formatMarketplacePreferences(filteredPrefs);
  const recentProductIds = (prefs.recentProducts || [])
    .map(item => item.productId?._id || item.productId)
    .filter(Boolean);

  const recentOrders = await Order.find({
    buyerId,
    status: { $in: ['paid', 'processing', 'shipped', 'delivered', 'completed'] },
  })
    .select('items.productId items.type')
    .sort({ createdAt: -1 })
    .limit(12).lean().maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS)
    .populate({ path: 'items.productId', select: 'category type', options: { maxTimeMS: MARKETPLACE_QUERY_MAX_TIME_MS } });

  const orderProductIds = compactUnique(recentOrders.flatMap(order =>
    (order.items || []).map(item => item.productId?._id || item.productId)
  ));
  const orderCategories = compactUnique(recentOrders.flatMap(order =>
    (order.items || []).flatMap(item => item.productId?.category || [])
  ));
  const orderTypes = compactUnique(recentOrders.flatMap(order =>
    (order.items || []).map(item => item.productId?.type || item.type)
  ));

  const topCategories = compactUnique([
    ...savedCategories,
    ...topCountKeys(formattedPrefs.categoryCounts, 6),
    ...orderCategories,
  ]).filter(c => c !== 'Other').slice(0, 8);
  const topTypes = compactUnique([
    ...topCountKeys(formattedPrefs.typeCounts, 4),
    ...orderTypes,
  ]).slice(0, 4);

  const recommendedProducts = topCategories.length || topTypes.length
    ? await require('../services/marketplaceSections').recommendations({
      buyerId, categories: topCategories, types: topTypes, savedCategories,
      exclude: compactUnique([...savedIds, ...recentProductIds, ...orderProductIds])
        .filter(id => mongoose.isObjectIdOrHexString(id)).map(id => new mongoose.Types.ObjectId(id)),
    }, MARKETPLACE_QUERY_MAX_TIME_MS) : [];
  return { ...formattedPrefs, recommendedProducts };
}

// GET /api/marketplace/personalization
exports.getMarketplacePersonalization = async (req, res) => {
  res.set?.('Cache-Control', 'private, no-store');
  try {
    const buyerId = req.user._id;
    const personalization = await groupPreferences(String(buyerId), () => readPersonalization(buyerId));
    res.json({ success: true, personalization });
  } catch (error) {
    return sendProductError(res, error);
  }
};

// POST /api/marketplace/personalization/view
exports.recordMarketplaceProductView = async (req, res) => {
  try {
    const { productId } = req.body;
    if (!productId) {
      return res.status(400).json({ success: false, message: 'Product ID is required.' });
    }

    const product = await Product.findOne({ _id: productId, status: 'active' })
      .select('type category');
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    const user = await User.findById(req.user._id).select('marketplacePreferences');
    const prefs = user.marketplacePreferences || {};

    user.marketplacePreferences = {
      recentProducts: bumpRecentProduct(prefs.recentProducts || [], product._id),
      categorySignals: (product.category || []).reduce(
        (signals, category) => bumpSignalList(signals, 'category', category, MARKETPLACE_PREF_LIMITS.categories),
        prefs.categorySignals || []
      ),
      typeSignals: bumpSignalList(prefs.typeSignals || [], 'type', product.type, MARKETPLACE_PREF_LIMITS.types),
      updatedAt: new Date(),
    };

    await user.save({ validateModifiedOnly: true });

    res.json({
      success: true,
      personalization: formatMarketplacePreferences(user.marketplacePreferences),
    });
  } catch (error) {
    return sendProductError(res, error);
  }
};

// GET /api/marketplace/:slug
exports.getProductBySlug = async (req, res) => {
  res.set?.('Cache-Control', 'private, no-store');
  try {
    const slug = normalizeProductSlugParam(req.params.slug);
    if (!isValidProductSlug(slug)) {
      return res.status(400).json({ success: false, message: 'Invalid product slug.' });
    }

    const product = await Product.findOne({ slug, status: 'active' })
      .populate('sellerId', 'username name profileImage isSeller isVerified createdAt bio sellerApprovedAt')
      .select('+digital.filePublicId')
      .maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS)
      .lean();

    if (!product) return res.status(404).json({ success: false, message: 'Product not found.' });

    // Increment view count (fire-and-forget)
    Product.findByIdAndUpdate(product._id, { $inc: { 'stats.views': 1 } })
      .maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS)
      .exec()
      .catch((error) => {
        logWarn('[marketplace] Product view increment failed:', error);
      });

    const reviews = await readPublicProductReviews({ productId: product._id });

    const ratingBuckets = await Review.aggregate([
      { $match: { productId: product._id, isVerifiedPurchase: true } },
      { $group: { _id: '$rating', count: { $sum: 1 } } },
    ]).option({ maxTimeMS: MARKETPLACE_QUERY_MAX_TIME_MS });
    const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    ratingBuckets.forEach(bucket => {
      distribution[bucket._id] = bucket.count;
    });

    // Derive the headline and histogram from one aggregation, even during a concurrent rating.
    product.reviewCount = ratingBuckets.reduce((n, row) => n + row.count, 0);
    product.averageRating = product.reviewCount
      ? Math.round(10 * ratingBuckets.reduce((n, row) => n + row._id * row.count, 0) / product.reviewCount) / 10 : 0;

    // Related products (same category, excluding this one)
    const related = product.category?.length
      ? await Product.find({
          status:   'active',
          _id:      { $ne: product._id },
          category: { $in: product.category },
        })
          .select('title slug thumbnail price compareAtPrice type averageRating reviewCount ' + cardStockFields)
          .limit(6)
          .maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS)
          .lean()
      : [];

    const publicProduct = sanitizePublicProduct(product, { includeDigitalPreview: true });
    if (product.type === 'physical') publicProduct.returnPolicy = makeReturnPolicy(product);
    if (product.type === 'digital') {
      publicProduct.digital = {
        ...publicProduct.digital,
        downloadAvailable: Boolean(product.digital?.filePublicId),
      };
    }
    const sellerObjectId = product.sellerId?._id || product.sellerId;
    if (sellerObjectId && publicProduct.sellerId && typeof publicProduct.sellerId === 'object') {
      const storeSettings = await StoreSettings.findOne({ sellerId: sellerObjectId })
        .select('storeName bio publicLocation stats.averageRating stats.ratingCount')
        .maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS)
        .lean()
        .catch(error => {
          logWarn('[marketplace] Store profile lookup failed:', error);
          return null;
        });
      publicProduct.sellerId.storeName = storeSettings?.storeName || '';
      publicProduct.sellerId.storeBio = storeSettings?.bio || '';
      publicProduct.sellerId.publicLocation = storeSettings?.publicLocation || '';
      const approvedAt = product.sellerId.sellerApprovedAt;
      if (approvedAt instanceof Date && Number.isFinite(approvedAt.getTime())) {
        publicProduct.sellerId.sellingSince = approvedAt.getUTCFullYear();
      }
      delete publicProduct.sellerId.sellerApprovedAt;
      publicProduct.sellerId.storeRating = {
        averageRating: storeSettings?.stats?.averageRating || 0,
        ratingCount: storeSettings?.stats?.ratingCount || 0,
      };
    }

    res.json({
      success: true,
      product: publicProduct,
      reviews: reviews.slice(0, 10),
      moreReviews: reviews.length > 10,
      related: related.map(availableCard).filter(Boolean),
      ratingSummary: {
        average: product.averageRating || 0,
        total: product.reviewCount || 0,
        distribution,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to load product' });
  }
};

// GET /api/marketplace/:id/delivery-estimate?pincode=000000
exports.getDeliveryEstimate = async (req, res) => {
  res.set?.('Cache-Control', 'private, no-store');
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid product id.' });
    }

    const pincode = String(req.query.pincode || '').trim();
    if (!/^[1-9][0-9]{5}$/.test(pincode)) {
      return res.status(400).json({ success: false, message: 'Enter a valid 6 digit Indian pincode.' });
    }

    const variantId = parseVariantId(req.query.variantId);
    if (variantId === null) return res.status(400).json({ success: false, message: 'Invalid product variant.' });
    const product = await Product.findOne({ _id: req.params.id, status: 'active' })
      .select('status sellerId currency price qcManaged qcApproval qcBlocked qcValidUntil type physical variantListings.id variantListings.active variantListings.price variantListings.stock')
      .maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS)
      .lean();

    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    if (product.type !== 'physical') {
      return res.status(400).json({ success: false, message: 'Delivery estimate is available for physical products only.' });
    }

    const estimatedDeliveryDays = product.physical?.estimatedDeliveryDays;
    const shippingFee = product.physical?.shippingFee;
    const variant = resolvePurchaseVariant(product, variantId);
    if (!variant) return res.status(409).json({ success: false, message: 'Choose an available variant to check delivery.' });
    const stock = variant.stock ?? (Number(product.physical?.stock) || 0);
    const stockAvailable = stock >= physicalMinimumQty(product);
    const { resolveDeliveryRegion, normalizeDistrict } = require('../utils/catalogPostalDirectory');
    let region;
    let serviceability = 'unverified';
    try {
      region = resolveDeliveryRegion(pincode, normalizeDistrict(req.query.district));
    } catch (error) {
      if (error.field === 'pincode') return res.status(400).json({ success: false, message: error.message });
      if (error.field !== 'district') throw error;
      serviceability = 'district_required';
    }
    if (region && product.qcManaged && stockAvailable) {
      try {
        await require('../services/moderationCheckout').check(product, variantId, {
          country: 'India', pin: pincode, state: region.state, district: region.district || '',
        }, null);
        serviceability = 'eligible';
      } catch (error) {
        if (!error.qcConflict) throw error;
        serviceability = 'unavailable';
      }
    }

    res.json({
      success: true,
      estimate: {
        pincode,
        ...(variant.id && { variantId: variant.id }),
        estimatedDeliveryDays: Number.isFinite(estimatedDeliveryDays) && estimatedDeliveryDays > 0 ? estimatedDeliveryDays : null,
        shippingFee: Number.isFinite(shippingFee) && shippingFee >= 0 ? shippingFee : null,
        stockAvailable,
        serviceability,
        deliverable: stockAvailable && serviceability !== 'unavailable' ? null : false,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to load delivery estimate' });
  }
};

exports.getFrequentlyBoughtTogether = async (req, res) => {
  res.set?.('Cache-Control', 'private, no-store');
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: 'Invalid product id.' });
    }
    const product = await Product.findOne({ _id: id, type: 'physical', status: 'active' })
      .select('currency').maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS).lean();
    if (!product) return res.json({ success: true, products: [] });

    const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const pairs = await Order.aggregate([
      { $match: {
        'items.productId': product._id,
        status: { $in: ['paid', 'processing', 'shipped', 'delivered', 'completed'] },
        createdAt: { $gte: since },
      } },
      { $sort: { createdAt: -1 } },
      { $limit: 200 },
      { $project: { buyerId: 1, companions: { $setDifference: ['$items.productId', [product._id]] } } },
      { $unwind: '$companions' },
      { $group: { _id: { productId: '$companions', buyerId: '$buyerId' }, orders: { $sum: 1 } } },
      { $group: { _id: '$_id.productId', buyers: { $sum: 1 }, orders: { $sum: '$orders' } } },
      { $match: { buyers: { $gte: 2 } } },
      { $sort: { buyers: -1, orders: -1, _id: 1 } },
      { $limit: 24 },
    ]).option({ maxTimeMS: MARKETPLACE_QUERY_MAX_TIME_MS });
    if (!pairs.length) return res.json({ success: true, products: [] });

    const products = await Product.find({ _id: { $in: pairs.map(pair => pair._id) }, type: 'physical', status: 'active' })
      .select('title slug thumbnail price type currency ' + cardStockFields)
      .maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS)
      .lean();
    const byId = new Map(products.map(item => [String(item._id), item]));
    const recommendations = [];
    for (const pair of pairs) {
      const item = byId.get(String(pair._id));
      if (!item?.slug || (item.currency || 'INR') !== (product.currency || 'INR')) continue;
      const card = availableCard(item);
      if (!card || !Number.isFinite(card.price) || card.price < 0) continue;
      recommendations.push({
        _id: card._id, title: card.title, slug: card.slug, thumbnail: card.thumbnail,
        price: card.price, hasVariants: Boolean(card.selectedVariantId), selectedVariantId: card.selectedVariantId,
        minimumQuantity: physicalMinimumQty(item),
      });
      if (recommendations.length === 3) break;
    }
    return res.json({ success: true, products: recommendations });
  } catch (error) {
    return sendProductError(res, error);
  }
};

// POST /api/marketplace/:id/external-click  (track external link clicks)
exports.trackExternalClick = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid product id.' });
    }

    const result = await Product.updateOne(
      { _id: req.params.id, status: 'active', type: 'external' },
      { $inc: { 'stats.clicks': 1 } }
    ).maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS);
    if (!result.matchedCount) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to track external click' });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  SELLER — Product CRUD
// ─────────────────────────────────────────────────────────────────────────────

// POST /api/seller/products
exports.createProduct = async (req, res) => {
  let uploadedImagePublicIds = [];
  try {
    const body = normalizeProductBody(req.body);
    const {
      type, title, description, category, tags, searchKeywords,
      specifications, warranty, countryOfOrigin,
      price, compareAtPrice, currency, isFree,
      digital, physical, service, external,
      seoTitle, seoDescription, decoration, status,
      variantListings, variantImageManifest,
    } = body;

    if (!MARKETPLACE_PRODUCT_TYPES.has(type)) {
      return res.status(400).json({ success: false, message: 'Invalid product type.' });
    }
    const identity = listingIdentity(body);
    checkProductFields(body, true);
    if (status === 'submitted' && !(type === 'physical' && moderation.enabled())) {
      throw buildValidationError('Review is unavailable. Reload the listing before submitting.', 409);
    }
    if (type === 'digital' && status === 'active') {
      return res.status(400).json({ success: false, field: 'digitalFile', message: 'Save a draft and upload the download file before publishing.' });
    }
    if (type==='physical' && moderation.enabled() && status!=='draft' && !await moderationReady()) return moderationUnavailable(res);

    if (['active', 'submitted'].includes(status) && !searchKeywords?.length) {
      return res.status(400).json({ success: false, field: 'searchKeywords', message: 'Enter at least one Search Tag before publishing.' });
    }

    if (type === 'external' && status !== 'draft' && !external?.url) {
      return res.status(400).json({ success: false, message: 'External products require a valid http or https URL.' });
    }

    const product = new Product({
      sellerId:       req.user._id,
      type,
      title,
      description:    description    || '',
      specifications: (specifications || []).filter(item => item?.key || item?.value),
      warranty:       warranty       || '',
      countryOfOrigin:countryOfOrigin || '',
      category:       category       || [],
      listingIdentity: identity,
      tags:           tags           || [],
      searchKeywords,
      price:          isFree ? 0 : Number(price || 0),
      compareAtPrice: compareAtPrice ? parseFloat(compareAtPrice) : null,
      currency:       currency       || 'INR',
      isFree:         !!isFree,
      seoTitle:       seoTitle       || title,
      seoDescription: seoDescription || '',
      decoration:     decoration     || {},
      status:         status         || 'draft',
    });

    if (type === 'digital') product.digital = normalizeDigitalDetails(digital || {}, {});
    if (type === 'physical') {
      product.physical = {
        ...physical,
        returnWindowDays: physical?.returnWindowDays === undefined
          ? MIN_RETURN_WINDOW_DAYS : normalizeReturnWindow(physical.returnWindowDays),
      };
    }
    if (type !== 'physical' || !moderation.enabled()) applyDirectCatalogue(product, body);
    if (type === 'service'  && service)  product.service  = service;
    if (type === 'external' && external) product.external = external;

    const productImageFiles = getUploadedFiles(req, 'images');
    const variantImageFiles = getUploadedFiles(req, 'variantImages');
    const aplusImageFiles = getUploadedFiles(req, 'aplusImages');

    const aplusUploads = await Promise.all(
      aplusImageFiles.map((file) => uploadBufferToCloudinary(file, 'lekhon/products'))
    );
    uploadedImagePublicIds = aplusUploads.map((upload) => upload.public_id).filter(Boolean);
    product.decoration.aPlusContent = resolveAPlusUploadReferences(
      product.decoration.aPlusContent || [],
      aplusUploads
    );

    if (variantListings?.length) {
      const imageCounts = normalizeVariantImageManifest(variantImageManifest, variantListings);
      const expectedImageCount = imageCounts.reduce((total, count) => total + count, 0);
      if (status === 'active' && variantListings.some((variant, index) => variant.active && imageCounts[index] === 0)) {
        throw buildValidationError('Upload at least one image for every active variant.');
      }
      if (variantImageFiles.length !== expectedImageCount) {
        throw buildValidationError('Variant images did not match the submitted variants.');
      }
      if (productImageFiles.length) {
        throw buildValidationError('Use either the default gallery or variant galleries, not both.');
      }

      const uploads = await Promise.all(
        variantImageFiles.map((file) => uploadBufferToCloudinary(file, 'lekhon/products'))
      );
      uploadedImagePublicIds = compactUnique([
        ...uploadedImagePublicIds,
        ...uploads.map((upload) => upload.public_id).filter(Boolean),
      ]);
      let imageOffset = 0;
      product.variantListings = variantListings.map((variant, index) => {
        const variantUploads = uploads.slice(imageOffset, imageOffset + imageCounts[index]);
        imageOffset += imageCounts[index];
        return {
          ...variant,
          images: variantUploads.map((upload) => upload.secure_url).filter(Boolean),
          imagePublicIds: variantUploads.map((upload) => upload.public_id).filter(Boolean),
        };
      });

      const defaultVariant = product.variantListings.find(variant => variant.active) || product.variantListings[0];
      product.images = defaultVariant.images || [];
      product.imagePublicIds = defaultVariant.imagePublicIds || [];
      product.thumbnail = product.images[0] || '';
    } else if (productImageFiles.length > 0) {
      const uploads = await Promise.all(
        productImageFiles.map((file) => uploadBufferToCloudinary(file, 'lekhon/products'))
      );
      product.images    = uploads.map(r => r.secure_url).filter(Boolean);
      product.imagePublicIds = uploads.map(r => r.public_id).filter(Boolean);
      uploadedImagePublicIds = compactUnique([...uploadedImagePublicIds, ...product.imagePublicIds]);
      product.thumbnail = product.images[0] || '';
    }

    product.backgroundRemovalStatus = product.thumbnail ? 'pending' : 'skipped';
    if (type === 'physical' && moderation.enabled()) {
      product.qcManaged = true;
      product.status = 'draft';
      const result = await moderation.stage(product, body, true, moderation.requestHash(req));
      if (result.replay) await destroyCloudinaryAssets({ imagePublicIds: uploadedImagePublicIds });
      uploadedImagePublicIds = [];
      return res.status(201).json({ success:true, ...result });
    }
    if (product.status === 'draft') product.initialDraft = true;
    await product.save();
    uploadedImagePublicIds = [];
    let responseProduct = await Product.findById(product._id).select('+searchKeywords');

    if (product.thumbnail) {
      await processProductThumbnail(product._id);
      responseProduct = await Product.findById(product._id).select('+searchKeywords');
    }

    res.status(201).json({ success: true, product: responseProduct });
  } catch (error) {
    if (uploadedImagePublicIds.length) {
      await destroyCloudinaryAssets({ imagePublicIds: uploadedImagePublicIds });
    }
    return sendProductError(res, error);
  }
};

// PUT /api/seller/products/:id
exports.updateProduct = async (req, res) => {
  let uploadedImagePublicIds = [];
  try {
    const product = await Product.findOne({ _id: req.params.id, sellerId: req.user._id })
      .select('+digital.fileUrl +digital.filePublicId +searchKeywords +qcDraft +initialDraft');
    if (!product) return res.status(404).json({ success: false, message: 'Product not found.' });
    const body = normalizeProductBody(req.body);
    checkProductFields(body, false);
    const requestedPrice = body.price !== undefined ? Number(body.price) : null;
    if (product.qcManaged) {
      if (!(product.qcDraft && body.status==='draft') && !await moderationReady()) return moderationUnavailable(res);
      const work = product.qcDraft || await ModerationWork.findById(product._id);
      if (!work || !moderation.enabled()) throw buildValidationError('Marketplace review is unavailable.',409);
      if (work.proposal) product.set(work.proposal);
      if (req.body.existingImages && parseImageListField(req.body.existingImages).some(url=>!product.images.includes(url)))
        throw buildValidationError('Keep only images belonging to this submission.');
      if (product.variantListings.length) {
        if (getUploadedFiles(req,'images').length || req.body.existingImages !== undefined)
          throw buildValidationError('Edit the variant gallery separately.');
        if (body.variantListings) {
          const saved = product.variantListings;
          if (body.variantListings.length !== saved.length) throw buildValidationError('Retain each existing variant.');
          const files = getUploadedFiles(req,'variantImages');
          const positions = parseArrayField(req.body.galleryOrder);
          const used = new Set();
          for(const row of body.variantListings){
            const current = saved.find(v=>v.id===row.id);
            const order = positions?.find(v=>v.id===row.id)?.images;
            if(!current || !Array.isArray(order) || order.length>8) throw buildValidationError('Invalid variant gallery.');
            const urls=[], ids=[];
            for (const value of order) {
              if (Number.isInteger(value) && files[value] && !used.has(value)) {
                used.add(value);
                const asset=await uploadBufferToCloudinary(files[value],'lekhon/products');
                uploadedImagePublicIds.push(asset.public_id);urls.push(asset.secure_url);ids.push(asset.public_id);
              } else if(typeof value==='string' && current.images.includes(value) && !urls.includes(value)) {
                urls.push(value);ids.push(current.imagePublicIds[current.images.indexOf(value)]);
              } else throw buildValidationError('Use only photos from this variant.');
            }
            current.set({sku:row.sku,price:row.price,stock:row.stock,compareAtPrice:row.compareAtPrice,images:urls,imagePublicIds:ids});
          }
          if(used.size!==files.length) throw buildValidationError('Unassigned variant photo.');
        }
        const cover=product.variantListings.find(v=>v.active!==false);
        if(cover) { product.images=cover.images;product.imagePublicIds=cover.imagePublicIds;product.thumbnail=cover.images[0]||''; }
      }
      if (body.decoration) body.decoration = {...product.decoration.toObject(), ...body.decoration};
    }
    if (body.status === 'submitted' && !product.qcManaged) {
      throw buildValidationError('Review is unavailable for this listing. Reload before submitting.', 409);
    }
    product.listingIdentity = listingIdentity(body, product.listingIdentity);
    if (product.type === 'digital' && body.status === 'active' && !product.digital?.filePublicId) {
      return res.status(400).json({ success: false, field: 'digitalFile', message: 'Upload the download file before publishing.' });
    }
    if (['active', 'submitted'].includes(body.status) && (product.status !== 'active' || product.qcManaged) &&
        !(body.searchKeywords ?? product.searchKeywords)?.length) {
      return res.status(400).json({ success: false, field: 'searchKeywords', message: 'Enter at least one Search Tag before publishing.' });
    }

    if (product.type === 'external' && (body.status ?? product.status) === 'active' && !(body.external ?? product.external)?.url) {
      return res.status(400).json({ success: false, message: 'External products require a valid http or https URL.' });
    }

    // Returning a published product to draft must never reset its price approval.
    const firstDraft = product.initialDraft === true && product.status === 'draft' && !product.qcManaged;
    if (!firstDraft && !product.qcManaged && Number.isFinite(requestedPrice) && requestedPrice > Number(product.price || 0)) {
      return res.status(403).json({
        success: false,
        message: 'Price increases need admin approval. Create a price-change token from your seller dashboard.',
      });
    }

    if (body.status === 'draft' && body.price === '') delete body.price;
    const allowed = [
      'title', 'description', 'category', 'tags', 'searchKeywords',
      'specifications', 'warranty', 'countryOfOrigin',
      'price', 'compareAtPrice', 'isFree', 'currency',
      'status', 'videoUrl', 'seoTitle', 'seoDescription', 'decoration',
      'physical', 'service', 'external',
    ];
    if (product.type === 'physical' && body.physical) {
      body.physical.returnWindowDays = body.physical.returnWindowDays === undefined
        ? product.physical?.returnWindowDays
        : normalizeReturnWindow(body.physical.returnWindowDays);
    }
    allowed.forEach(field => {
      if (body[field] !== undefined) product[field] = body[field];
    });
    if (!product.qcManaged) applyDirectCatalogue(product, body);
    if (product.type === 'digital' && body.digital !== undefined) {
      product.digital = normalizeDigitalDetails(body.digital, product.digital);
    }

    const previousThumbnail = product.thumbnail;
    const previousImages = product.images || [];
    const previousTransparentPublicId = product.transparentThumbnailPublicId ||
      (product.transparentThumbnail ? extractCloudinaryPublicId(product.transparentThumbnail) : '');

    // Handle image updates
    const productImageFiles = getUploadedFiles(req, 'images');
    if (productImageFiles.length > 0) {
      // Upload new images
      const uploads = await Promise.all(
        productImageFiles.map((file) => uploadBufferToCloudinary(file, 'lekhon/products'))
      );
      const newUrls = uploads.map(r => r.secure_url).filter(Boolean);
      const newPublicIds = uploads.map(r => r.public_id).filter(Boolean);
      uploadedImagePublicIds = newPublicIds;

      // Merge with any existing images the frontend wants to keep
      const existingKept = req.body.existingImages !== undefined
        ? parseImageListField(req.body.existingImages)
        : [];
      product.images    = [...existingKept, ...newUrls].slice(0, 8);
      product.imagePublicIds = compactUnique([
        ...existingKept.map(extractCloudinaryPublicId),
        ...newPublicIds.slice(0, Math.max(0, 8 - existingKept.length)),
      ]);
      product.thumbnail = product.images[0] || '';

    } else if (req.body.existingImages !== undefined) {
      // No new uploads but frontend sent a list of images to keep (after removals)
      const kept = parseImageListField(req.body.existingImages);
      product.images    = kept;
      product.imagePublicIds = compactUnique(kept.map(extractCloudinaryPublicId));
      product.thumbnail = kept[0] || '';
    }

    if (product.qcManaged) {
      const result = await moderation.stage(product,body,false,moderation.requestHash(req));
      if (result.replay) await destroyCloudinaryAssets({ imagePublicIds: uploadedImagePublicIds });
      uploadedImagePublicIds = [];
      return res.json({success:true,...result});
    }
    const removedImageUrls = previousImages.filter(url => !(product.images || []).includes(url));
    const thumbnailChanged = product.thumbnail !== previousThumbnail;

    if (thumbnailChanged) {
      product.backgroundRemovalStatus = product.thumbnail ? 'pending' : 'skipped';
      product.transparentThumbnail = '';
      product.transparentThumbnailPublicId = '';
      product.backgroundRemovedAt = null;
      product.backgroundRemovalError = '';
      product.backgroundRemovalSourceHash = '';
    }

    // Do not let a legacy edit that began before publication overwrite a reviewed product.
    product.$where = { qcManaged: { $ne: true } };
    if (firstDraft) {
      Object.assign(product.$where, { initialDraft: true, status: 'draft' });
      if (product.status !== 'draft') product.initialDraft = undefined;
    }
    await product.save();
    uploadedImagePublicIds = [];
    if (removedImageUrls.length || (thumbnailChanged && previousTransparentPublicId)) {
      await destroyCloudinaryAssets({
        imagePublicIds: [
          ...removedImageUrls.map(extractCloudinaryPublicId),
          thumbnailChanged ? previousTransparentPublicId : '',
        ],
      });
    }

    let responseProduct = await Product.findById(product._id).select('+searchKeywords');
    if (product.thumbnail && thumbnailChanged) {
      await processProductThumbnail(product._id);
      responseProduct = await Product.findById(product._id).select('+searchKeywords');
    }

    res.json({ success: true, product: responseProduct });
  } catch (error) {
    if (uploadedImagePublicIds.length) {
      await destroyCloudinaryAssets({ imagePublicIds: uploadedImagePublicIds });
    }
    return sendProductError(res, error);
  }
};

// DELETE /api/seller/products/:id  (soft-archive — orders are never broken)
exports.archiveProduct = async (req, res) => {
  try {
    const product = await Product.findOne({ _id: req.params.id, sellerId: req.user._id })
      .select('+digital.filePublicId');
    if (!product) return res.status(404).json({ success: false, message: 'Product not found.' });

    if (product.qcManaged) {
      await moderation.archive(product);
      return res.json({success:true,message:'Archived.'});
    }
    const deleted = await Product.deleteOne({ _id: product._id, sellerId: req.user._id, qcManaged: { $ne: true } });
    if (!deleted.deletedCount) return res.status(409).json({ success: false, message: 'Listing changed. Refresh before archiving.' });
    const imageCleanup = await destroyCloudinaryAssets({
      imagePublicIds: getProductImagePublicIds(product),
      rawPublicIds: [product.digital?.filePublicId],
    });

    await Promise.all([
      User.updateMany({ wishlist: product._id }, { $pull: { wishlist: product._id } }),
      Cart.updateMany({ 'items.productId': product._id }, { $pull: { items: { productId: product._id } } }),
    ]);

    const failedCleanup = imageCleanup.filter(result => result.status === 'rejected').length;
    res.json({
      success: true,
      message: 'Product deleted.',
      imageCleanup: {
        attempted: imageCleanup.length,
        failed: failedCleanup,
      },
    });
  } catch (error) {
    return sendProductError(res, error);
  }
};

// GET /api/seller/products
exports.getSellerProducts = async (req, res) => {
  try {
    const { status, page = 1, limit = 20 } = req.query;
    const parsedPage = parseBoundedInt(page, 1, 1, SELLER_PRODUCT_MAX_PAGE);
    const parsedLimit = parseBoundedInt(limit, SELLER_PRODUCT_DEFAULT_LIMIT, 1, SELLER_PRODUCT_MAX_LIMIT);
    const query = { sellerId: req.user._id };
    if (status) query.status = status;

    const [products, total] = await Promise.all([
      Product.find(query).select('+qcDraft')
        .sort({ createdAt: -1, _id: -1 })
        .skip((parsedPage - 1) * parsedLimit)
        .limit(parsedLimit),
      Product.countDocuments(query),
    ]);

    const ids = products.filter(p=>p.qcManaged && !p.qcDraftRevision).map(p=>p._id);
    const workByProduct = new Map();
    const flagsById = new Map();
    if (ids.length) {
      const work = await ModerationWork.find({_id:{$in:ids},sellerId:req.user._id})
        .select('current declarations.rows.id declarations.rows.floorPricePaise').lean();
      for (const row of work) workByProduct.set(String(row._id), row);
      const flagIds = [...work.map(row => row.current), ...products.map(p => p.qcApproval)].filter(Boolean);
      const flags = await ModerationFlag.find({_id:{$in:flagIds},sellerId:req.user._id})
        .select('productId status outcome snapshot.declarations.rows.id snapshot.declarations.rows.floorPricePaise').lean();
      for (const flag of flags) flagsById.set(String(flag._id), flag);
    }
    res.json({
      success: true,
      products: products.map(product => {
        const { qcDraft, ...item } = product.toObject();
        if (!item.qcManaged) return item;
        const work = workByProduct.get(product.id);
        const current = flagsById.get(String(work?.current));
        if (current && String(current.productId) === product.id) {
          item.reviewStatus = current.outcome || current.status;
          item.reviewOpen = current.status !== 'resolved';
          if (item.qcBlocked && String(current._id) === String(item.qcApproval)) item.reviewStatus = 'revoked';
        }
        // Keep a pending proposal's private floor separate from the published offer.
        const approved = flagsById.get(String(item.qcApproval));
        const declarations = item.qcApproval
          ? (String(approved?.productId) === product.id && approved.snapshot?.declarations)
          : (qcDraft || work)?.declarations;
        const floors = new Map((declarations?.rows || []).map(row => [row.id, row.floorPricePaise]));
        if (item.variantListings?.length) {
          for (const variant of item.variantListings) variant.floorPricePaise = floors.get(variant.id);
        } else {
          item.floorPricePaise = floors.get('default');
        }
        return item;
      }),
      total,
      page: parsedPage,
      limit: parsedLimit,
      pages: Math.ceil(total / parsedLimit),
    });
  } catch (error) {
    return sendProductError(res, error);
  }
};

// GET /api/seller/products/:id  (seller views own product by ID for editing)
exports.getSellerProductById = async (req, res) => {
  try {
    const product = await Product.findOne({
      _id: req.params.id,
      sellerId: req.user._id,
    }).select('+searchKeywords +qcDraft');
    if (!product) return res.status(404).json({ success: false, message: 'Product not found.' });
    if (product.qcManaged) {
      const work = product.qcDraft || await ModerationWork.findById(product._id).lean();
      if (!work) throw buildValidationError('Review data unavailable.',409);
      const baseStock = moderation.stock(product);
      const proposal = {...product.toObject(),...work.proposal};
      const stockChanged = Boolean(work.published && work.proposal &&
        JSON.stringify(work.baseStock) !== JSON.stringify(baseStock));
      if (stockChanged) {
        const quantities = new Map(baseStock);
        for (const row of proposal.variantListings) {
          if (quantities.has(row.id)) row.stock = quantities.get(row.id);
        }
        proposal.physical.stock = product.physical.stock;
      }
      return res.json({success:true,product:proposal,review:{
        declarations:work.declarations,revision:work.revision,baseStock,stockChanged}});
    }
    res.json({ success: true, product });
  } catch (error) {
    return sendProductError(res, error);
  }
};

// Upload private digital file
// POST /api/seller/products/:id/upload-file
exports.uploadDigitalFile = async (req, res) => {
  let uploadedRawPublicId = '';
  let productSaved = false;
  const tempFilePath = req.file?.path;

  try {
    const product = await Product.findOne({ _id: req.params.id, sellerId: req.user._id })
      .select('+digital.filePublicId');
    if (!product) return res.status(404).json({ success: false, message: 'Product not found.' });
    if (product.type !== 'digital') return res.status(400).json({ success: false, message: 'Only digital products can have file uploads.' });
    if (!req.file) return res.status(400).json({ success: false, message: 'No file provided.' });
    const previousRawPublicId = product.digital?.filePublicId || '';

    // Upload as private (authenticated delivery) resource
    const signatureError = await getDigitalFileSignatureValidationError(req.file);
    if (signatureError) {
      return res.status(400).json({ success: false, message: signatureError });
    }
    const result = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder:        'lekhon/digital-files',
          resource_type: 'raw',
          access_mode:   'authenticated', // private — requires signed URL
          use_filename:  true,
          unique_filename: true,
        },
        (err, r) => (err ? reject(err) : resolve(r))
      );
        if (req.file.path) {
          fs.createReadStream(req.file.path)
            .on('error', reject)
            .pipe(stream);
        } else {
          stream.end(req.file.buffer);
        }
      });
    uploadedRawPublicId = result.public_id;

    product.digital.fileUrl      = result.secure_url;
    product.digital.filePublicId = result.public_id;
    product.digital.fileSize     = req.file.size;
    product.digital.fileFormat   = result.format || req.file.originalname.split('.').pop();
    await product.save();
    productSaved = true;
    if (previousRawPublicId && previousRawPublicId !== result.public_id) {
      await destroyCloudinaryAssets({ rawPublicIds: [previousRawPublicId] });
    }

    res.json({ success: true, message: 'File uploaded successfully.', fileSize: req.file.size, fileFormat: product.digital.fileFormat });
  } catch (error) {
    if (uploadedRawPublicId && !productSaved) {
      await destroyCloudinaryAssets({ rawPublicIds: [uploadedRawPublicId] });
    }
    return sendProductError(res, error);
  } finally {
    if (tempFilePath) {
      await fs.promises.unlink(tempFilePath).catch(() => {});
    }
  }
};

// POST /api/marketplace/seller/products/:id/remove-background/retry
exports.retryBackgroundRemoval = async (req, res) => {
  try {
    const product = await Product.findOne({ _id: req.params.id, sellerId: req.user._id });
    if (!product) return res.status(404).json({ success: false, message: 'Product not found.' });

    await processProductThumbnail(product);
    const safeProduct = await Product.findById(product._id);
    res.json({ success: true, product: safeProduct });
  } catch (error) {
    return sendProductError(res, error);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  REVIEWS
// ─────────────────────────────────────────────────────────────────────────────

const readPublicProductReviews = (filter, sort = { createdAt: -1, _id: -1 }, page = 1) =>
  Review.find({ ...filter, isVerifiedPurchase: true })
    .select('-orderId')
    .populate('buyerId', 'username name profileImage')
    .sort(sort)
    .skip((page - 1) * 10)
    .limit(11)
    .maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS)
    .lean();

exports.getProductReviews = async (req, res) => {
  try {
    const { id } = req.params;
    res.set?.('Cache-Control', 'no-store');
    const { rating, filter = 'all', sort = 'recent', page = '1' } = req.query;
    if (typeof page !== 'string' || !/^[1-9]\d{0,3}$/.test(page)) {
      return res.status(400).json({ success: false, message: 'Invalid review page.' });
    }
    const variantId = parseVariantId(req.query.variantId);
    if (!mongoose.isValidObjectId(id) || variantId === null
      || (rating !== undefined && !['1', '2', '3', '4', '5'].includes(rating))
      || !['all', 'photos', 'critical', 'seller-reply'].includes(filter)
      || !['recent', 'top'].includes(sort)) {
      return res.status(400).json({ success: false, message: 'Invalid review filters.' });
    }
    if (!await Product.exists({ _id: id, status: 'active' }).maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS)) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    const match = { productId: id };
    if (rating) match.rating = Number(rating);
    if (variantId) match.variantId = variantId;
    if (filter === 'photos') match['images.0'] = { $exists: true };
    if (filter === 'seller-reply') match.sellerReply = { $exists: true, $nin: ['', null] };
    if (filter === 'critical') match.rating = { ...(rating && { $eq: Number(rating) }), $lte: 3 };
    const order = sort === 'top' ? { rating: -1, createdAt: -1, _id: -1 } : { createdAt: -1, _id: -1 };
    const reviews = await readPublicProductReviews(match, order, Number(page));
    return res.json({ success: true, reviews: reviews.slice(0, 10), page: Number(page), moreReviews: reviews.length > 10 });
  } catch (error) {
    return sendProductError(res, error);
  }
};

// POST /api/marketplace/:id/reviews
exports.addReview = async (req, res) => {
  let uploadedReviewPublicIds = [];
  try {
    const { orderId, rating, title, body } = req.body;
    const productId = req.params.id;
    const variantId = parseVariantId(req.body.variantId);
    const parsedRating = ['string', 'number'].includes(typeof rating) && /^[1-5]$/.test(String(rating)) ? Number(rating) : NaN;

    if (!mongoose.isValidObjectId(productId) || !mongoose.isValidObjectId(orderId)) {
      return res.status(400).json({ success: false, message: 'Invalid product or order id.' });
    }
    if (variantId === null) return res.status(400).json({ success: false, message: 'Invalid product variant.' });

    if (!Number.isInteger(parsedRating) || parsedRating < 1 || parsedRating > 5) {
      return res.status(400).json({ success: false, message: 'Rating must be between 1 and 5.' });
    }
    const safeTitle = normalizeBoundedOptionalText(title, REVIEW_TITLE_MAX_LENGTH, 'Review title');
    const safeBody = normalizeBoundedOptionalText(body, REVIEW_BODY_MAX_LENGTH, 'Review body');

    // Verify this buyer actually purchased this product in this order
    const order = await Order.findOne({
      _id:      orderId,
      buyerId:  req.user._id,
      'items.productId': productId, buyerHiddenAt: null, 'payment.paidAt': { $type: 'date' },
      status:   { $in: ['completed', 'delivered'] },
    }).select('items.productId items.sellerId items.variantId items.title').lean().maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS);
    if (!order) {
      return res.status(403).json({ success: false, message: 'You can only review products you have purchased.' });
    }

    const purchases = order.items.filter(item => String(item.productId) === String(productId).toLowerCase());
    const purchase = variantId ? purchases.find(item => item.variantId === variantId) : purchases.length === 1 ? purchases[0] : null;
    if (!purchase) {
      return res.status(400).json({ success: false, message: 'Choose a variant purchased in this order.' });
    }

    if (!purchase.sellerId || String(purchase.sellerId) === String(req.user._id)) {
      return res.status(403).json({ success: false, message: 'You cannot review your own listing.' });
    }
    const exists = await Review.exists({ orderId, productId }).maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS);
    if (exists) return res.status(400).json({ success: false, code: 'ALREADY_REVIEWED', message: 'You have already reviewed this product for this order.' });

    const files = req.files || [];
    if (!Array.isArray(files) || files.length > 4) throw buildValidationError('Choose up to four review photos.');
    const invalidPhoto = getImageListSignatureValidationError(files, PRODUCT_IMAGE_SIGNATURE_MIME_TYPES);
    if (invalidPhoto) throw buildValidationError(invalidPhoto);
    // Wait for late upload successes too, so a failed sibling cannot orphan them.
    const results = await Promise.allSettled(files.map(file => uploadBufferToCloudinary(file, 'lekhon/reviews')));
    const reviewImages = results.filter(row => row.status === 'fulfilled').map(row => row.value);
    uploadedReviewPublicIds = reviewImages.map(result => result?.public_id).filter(Boolean);
    if (reviewImages.length !== files.length || reviewImages.some(image => !image?.public_id || !image.secure_url)) {
      throw new Error('Review image upload incomplete');
    }

    // Upload once outside transaction retries. Recheck the purchased line at the write boundary.
    const reviewId = new mongoose.Types.ObjectId();
    const review = await mongoose.connection.transaction(async session => {
      const sold = await Order.exists({ _id: orderId, buyerId: req.user._id,
        buyerHiddenAt: null, 'payment.paidAt': { $type: 'date' },
        status: { $in: ['completed', 'delivered'] },
        items: { $elemMatch: { productId, sellerId: purchase.sellerId,
          variantId: purchase.variantId || { $in: [null, ''] } } },
      }).session(session).maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS);
      if (!sold) throw buildValidationError('This purchase is no longer eligible for review.', 409);
      const [entry] = await Review.create([{
        _id: reviewId, productId, buyerId: req.user._id, orderId,
        ...(purchase.variantId && { variantId: purchase.variantId, variantLabel: purchase.title }),
        rating: parsedRating, title: safeTitle, body: safeBody,
        images: reviewImages.map(result => result.secure_url), isVerifiedPurchase: true,
      }], { session });
      const [summary] = await Review.aggregate([
        { $match: { productId: entry.productId, isVerifiedPurchase: true } },
        { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } },
      ]).session(session).option({ maxTimeMS: MARKETPLACE_QUERY_MAX_TIME_MS });
      const product = await Product.findOneAndUpdate({ _id: productId, sellerId: purchase.sellerId },
        { averageRating: Math.round(summary.average * 10) / 10, reviewCount: summary.count },
        { session, projection: { slug: 1 }, returnDocument: 'after' });
      if (!product) throw buildValidationError('The original listing is unavailable.', 409);
      await require('../models/Notification').create([{
        recipient: purchase.sellerId, sender: req.user._id, type: 'new_review', productSlug: product.slug,
        productVariantId: purchase.variantId, message: 'A buyer reviewed your product.',
      }], { session });
      return entry;
    }).catch(async error => {
      if (!error?.hasErrorLabel?.('UnknownTransactionCommitResult')) throw error;
      // Never destroy a possibly committed photo. Only our exact insert can
      // confirm success, even if another request reviewed the same order.
      uploadedReviewPublicIds = [];
      const persisted = await Review.findOne({ _id: reviewId, orderId, productId, buyerId: req.user._id })
        .readConcern('majority').maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS);
      if (persisted) return persisted;
      throw error;
    });
    uploadedReviewPublicIds = [];

    await review.populate('buyerId', 'username name profileImage');
    const publicReview = review.toObject();
    delete publicReview.orderId;
    res.status(201).json({ success: true, review: publicReview });
  } catch (error) {
    if (uploadedReviewPublicIds.length) {
      const cleanup = await destroyCloudinaryAssets({ imagePublicIds: uploadedReviewPublicIds });
      if (cleanup.some(row => row.status === 'rejected')) console.warn('[reviews] Photo cleanup incomplete');
    }
    if (error?.code === 11000) {
      return res.status(400).json({ success: false, code: 'ALREADY_REVIEWED', message: 'You have already reviewed this product for this order.' });
    }
    return sendProductError(res, error);
  }
};

// POST /api/seller/reviews/:id/reply
exports.replyToReview = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid review id.' });
    }

    const reply = normalizeBoundedOptionalText(req.body?.reply, REVIEW_REPLY_MAX_LENGTH, 'Seller reply');
    if (!reply) return res.status(400).json({ success: false, message: 'Enter a reply.' });
    const publicReply = await mongoose.connection.transaction(async session => {
      const review = await Review.findById(req.params.id).session(session)
        .populate('productId', 'sellerId slug').maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS);
      if (!review?.productId) throw buildValidationError('Review not found.', 404);
      if (String(review.productId.sellerId) !== String(req.user._id)) {
        throw buildValidationError('Not your product.', 403);
      }
      // The review write serializes concurrent first replies. Retries and
      // later edits must not generate more inbox notices.
      if (review.sellerReply !== reply) {
        const first = !review.sellerRepliedAt && !review.sellerReply;
        review.sellerReply = reply;
        review.sellerRepliedAt = new Date();
        await review.save({ session });
        if (first && !review.buyerId.equals(req.user._id)) {
          await require('../models/Notification').create([{
            recipient: review.buyerId, sender: req.user._id, type: 'review_reply', silent: true,
            productSlug: review.productId.slug, productVariantId: review.variantId,
            message: 'The seller replied to your product review.',
          }], { session });
        }
      }
      return review.toObject();
    });
    delete publicReply.orderId;
    delete publicReply.productId.slug;
    res.json({ success: true, review: publicReply });
  } catch (error) {
    return sendProductError(res, error);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  WISHLIST
// ─────────────────────────────────────────────────────────────────────────────

// PUT saves and DELETE removes. POST preserves the legacy toggle contract.
const wishlistAccount = (req, res) => {
  res.set?.('Cache-Control', 'private, no-store');
  if (req.user?._id && !req.user.isGuest && req.user.role !== 'guest') return true;
  res.status(403).json({ success: false, message: 'Sign in to use your wishlist.' });
  return false;
};
exports.toggleWishlist = async (req, res) => {
  if (!wishlistAccount(req, res)) return;
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid product id.' });
    }
    if (req.method === 'DELETE') {
      // Removal must still work after a QC hold or withdrawal.
      await User.updateOne({ _id: req.user._id }, { $pull: { wishlist: req.params.id } })
        .maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS);
      return res.json({ success: true, added: false });
    }
    const product = await Product.findOne({ _id: req.params.id, status: 'active' })
      .select('_id')
      .maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS);
    if (!product) return res.status(404).json({ success: false, message: 'Product not found.' });

    const removeResult = req.method === 'PUT' ? null : await User.updateOne(
      { _id: req.user._id, wishlist: product._id },
      { $pull: { wishlist: product._id } }
    ).maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS);
    if (removeResult?.modifiedCount === 1) {
      return res.json({ success: true, added: false });
    }

    const addResult = await User.updateOne(
      {
        _id: req.user._id,
        wishlist: { $ne: product._id },
        $expr: {
          $lt: [
            { $size: { $ifNull: ['$wishlist', []] } },
            MAX_WISHLIST_ITEMS
          ]
        }
      },
      { $addToSet: { wishlist: product._id } }
    ).maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS);
    if (addResult.modifiedCount === 1) {
      return res.json({ success: true, added: true });
    }

    const user = await User.findById(req.user._id)
      .select({ _id: 1, wishlist: { $slice: MAX_WISHLIST_ITEMS + 1 } })
      .lean()
      .maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS);
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' });
    if (hasUserId(user.wishlist, product._id)) {
      return res.json({ success: true, added: true });
    }
    return res.status(409).json({
      success: false,
      message: `Wishlist is limited to ${MAX_WISHLIST_ITEMS} products.`
    });
  } catch (error) {
    return sendProductError(res, error);
  }
};

// GET /api/marketplace/wishlist
exports.getWishlist = async (req, res) => {
  if (!wishlistAccount(req, res)) return;
  try {
    const user = await User.findById(req.user._id)
      .select({ _id: 1, wishlist: { $slice: MAX_WISHLIST_ITEMS } })
      .lean()
      .maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS);
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' });
    if (req.query?.summary === 'ids') return res.json({ success: true, ids: user.wishlist || [] });
    const products = await Product.find({
      _id:    { $in: user.wishlist || [] },
      status: 'active',
    })
      .select('title slug thumbnail price compareAtPrice type averageRating reviewCount isFree category ' + cardStockFields)
      .limit(MAX_WISHLIST_ITEMS).lean()
      .maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS);

    const visible = products.map(product => availableCard(product) || {
      _id: product._id, slug: product.slug, title: product.title, type: product.type, thumbnail: product.thumbnail,
      soldOut: true, isWishlisted: true,
    });
    res.json({ success: true, products: visible, total: visible.length });
  } catch (error) {
    return sendProductError(res, error);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  CART
// ─────────────────────────────────────────────────────────────────────────────

// GET /api/marketplace/cart
exports.getCart = async (req, res) => {
  try {
    res.set?.('Cache-Control', 'private, no-store');
    const cart = await getPopulatedCartForUser(req.user._id);
    res.json({ success: true, cart });
  } catch (error) {
    return sendProductError(res, error);
  }
};

// POST /api/marketplace/cart/add
exports.addToCart = async (req, res) => {
  try {
    const { productId, qty = 1 } = req.body;
    const variantId = parseVariantId(req.body.variantId);
    if (variantId === null) return res.status(400).json({ success: false, message: 'Invalid product variant.' });
    if (!mongoose.isValidObjectId(productId)) {
      return res.status(400).json({ success: false, message: 'Invalid product id.' });
    }
    const requestedQty = parseCartQuantity(qty);
    if (!requestedQty) {
      return res.status(400).json({ success: false, message: `Quantity must be a whole number from 1 to ${MAX_CART_ITEM_QTY}.` });
    }
    const product = await Product.findOne({ _id: productId, status: 'active', ...deliverable() })
      .maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS);
    if (!product) return res.status(404).json({ success: false, message: 'Product not found.' });
    if (product.type === 'external') {
      return res.status(400).json({ success: false, message: 'External products cannot be added to cart.' });
    }
    const variant = resolvePurchaseVariant(product, variantId);
    if (!variant) {
      return res.status(409).json({
        success: false,
        code: variantId ? 'VARIANT_UNAVAILABLE' : 'VARIANT_REQUIRED',
        message: variantId ? 'This variant is unavailable.' : 'Choose a variant on the product page.',
      });
    }
    const issue = priceIssue(req.body.expectedUnitPricePaise, variant.price ?? product.price);
    if (issue) return res.status(issue.status).json(issue.body);
    const minimumOrderQuantity = product.type === 'physical' ? physicalMinimumQty(product) : 1;
    const effectiveQty = product.type === 'physical' ? requestedQty : 1;
    const stockCap = product.type === 'physical' ? Math.min(variant.stock ?? physicalStockQty(product), MAX_CART_ITEM_QTY) : 1;
    if (effectiveQty < minimumOrderQuantity) {
      return res.status(400).json({
        success: false,
        message: `Minimum order quantity for "${product.title}" is ${minimumOrderQuantity}.`,
      });
    }
    if (product.type === 'physical' && effectiveQty > stockCap) {
      return res.status(409).json({ success: false, code: 'VARIANT_UNAVAILABLE',
        message: `"${product.title}" does not have enough stock.` });
    }

    await ensureUserCart(req.user._id);

    const snapshotSet = buildCartItemSnapshotSet(product, variant);
    const line = cartLineMatch(product._id, variantId);
    const itemFilter = product.type === 'physical' ? { ...line, qty: { $lte: stockCap - effectiveQty } } : line;
    const existingFilter = { userId: req.user._id, items: { $elemMatch: itemFilter } };
    const existingUpdate = product.type === 'physical'
      ? { $inc: { 'items.$.qty': effectiveQty }, $set: snapshotSet }
      : { $set: { ...snapshotSet, 'items.$.qty': 1 } };

    let updateResult = await Cart.updateOne(existingFilter, existingUpdate);
    if (updateResult.matchedCount === 0) {
      const pushResult = await Cart.updateOne(
        { userId: req.user._id, items: { $not: { $elemMatch: line } } },
        { $push: { items: buildCartItemSnapshot(product, effectiveQty, variant) } }
      );

      if (pushResult.matchedCount === 0) {
        updateResult = await Cart.updateOne(existingFilter, existingUpdate);
        if (updateResult.matchedCount === 0 && product.type === 'physical') {
          return res.status(409).json({ success: false, message: `"${product.title}" does not have enough stock.` });
        }
      }
    }

    const cart = await getPopulatedCartForUser(req.user._id);
    res.json({ success: true, cart });
  } catch (error) {
    return sendProductError(res, error);
  }
};

// This operation ensures quantities are in the cart, so a retry cannot increment them twice.
exports.addCartSelection = (req, res) => saveCartSelection(req, res, false);
exports.mergeGuestCart = (req, res) => saveCartSelection(req, res, true);

async function saveCartSelection(req, res, fromGuest) {
  const orderId = req.params?.orderId;
  const items = req.body?.items;
  if (fromGuest) {
    res.set?.('Cache-Control', 'private, no-store');
    // The displayed account is a stale-session check only. The authenticated
    // principal remains the sole source of ownership.
    if (!req.user?._id || req.user.isGuest || req.user.role === 'guest' ||
        req.body?.accountId !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: 'Check the signed-in account and reopen the cart.' });
    }
    if (orderId || !Array.isArray(items) || !items.length || items.length > 50 ||
        Object.keys(req.body).some(key => !['accountId', 'items'].includes(key)) ||
        items.some(item => !item || typeof item.productId !== 'string' || !/^[a-f\d]{24}$/i.test(item.productId) ||
          !Number.isSafeInteger(item.qty) || !['digital', 'physical'].includes(item.type) ||
          Object.keys(item).some(key => !['productId', 'type', 'qty'].includes(key)))) {
      return res.status(400).json({ success: false, message: 'Review the items saved on this device.' });
    }
  }
  if (orderId && !mongoose.isValidObjectId(orderId)) {
    return res.status(400).json({ success: false, message: 'Invalid order.' });
  }
  if (!fromGuest && !orderId && (!Array.isArray(items) || items.length < 1 || items.length > 4)) {
    return res.status(400).json({ success: false, message: 'Select between one and four items.' });
  }
  try {
    const merge = () => mongoose.connection.transaction(async session => {
      let lines = items;
      if (orderId) {
        const order = await Order.findOne({ _id: orderId, buyerId: req.user._id, buyerHiddenAt: null })
          .select('status items').session(session).maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS).lean();
        if (!order) throw buildValidationError('Order unavailable.', 404);
        if (!['completed', 'delivered', 'cancelled', 'refunded'].includes(order.status)) {
          throw buildValidationError('Resolve the existing order before buying again.', 409);
        }
        lines = order.items;
      }
      const limit = Math.max(1, Number(process.env.MAX_PAYMENT_ITEMS || 100));
      if (!lines?.length || lines.length > limit) throw buildValidationError('Check the number of items in this order.', 409);
      const selections = lines.map(item => ({
        productId: item?.productId, variantId: parseVariantId(item?.variantId), qty: parseCartQuantity(item?.qty ?? 1),
      }));
      if (selections.some(item => !mongoose.isValidObjectId(item.productId) || item.variantId === null || !item.qty)) {
        throw buildValidationError('Invalid cart selection.');
      }
      const ids = selections.map(item => String(item.productId).toLowerCase());
      const keys = selections.map((item, index) => JSON.stringify([ids[index], item.variantId]));
      if (new Set(keys).size !== selections.length) throw buildValidationError('Each selection must be unique.');
      const products = await Product.find({ _id: { $in: ids }, status: 'active', ...deliverable(),
        type: fromGuest ? { $in: ['physical', 'digital'] } : orderId ? { $in: ['physical', 'digital', 'service'] } : 'physical' })
        .select('type sellerId title price thumbnail physical.stock physical.minimumOrderQuantity variantListings.id variantListings.active variantListings.values variantListings.title variantListings.stock variantListings.images variantListings.price')
        .session(session).lean().maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS);
      const byId = new Map(products.map(product => [String(product._id), product]));
      const cart = await Cart.findOne({ userId: req.user._id }).session(session) || new Cart({ userId: req.user._id });

      for (const [index, selection] of selections.entries()) {
        const product = byId.get(ids[index]);
        if (fromGuest && (!product || product.type !== lines[index].type)) {
          throw buildValidationError('A saved item changed or is unavailable. Deselect it and try again.', 409);
        }
        if (orderId && (!product || String(product.sellerId) !== String(lines[index].sellerId) || product.type !== lines[index].type)) {
          throw buildValidationError('An original listing is no longer available. Your cart is unchanged.', 409);
        }
        const variant = product && resolvePurchaseVariant(product, selection.variantId);
        if (!variant) throw buildValidationError('A selection is unavailable. Return to its product page to check your options.', 409);
        const issue = priceIssue(orderId ? undefined : lines[index].expectedUnitPricePaise, variant.price ?? product.price);
        if (issue) throw Object.assign(buildValidationError(issue.body.message, issue.status), { code: issue.body.code });
        const existing = cart.items.find(item => String(item.productId) === ids[index] && (item.variantId || '') === selection.variantId);
        const requested = fromGuest && product.type === 'digital' ? 1 : selection.qty;
        const qty = Math.max(requested, existing?.qty || 0);
        const stock = product.type === 'physical' ? Math.min(variant.stock ?? physicalStockQty(product), MAX_CART_ITEM_QTY) : 1;
        if (qty > stock || (product.type === 'physical' && qty < physicalMinimumQty(product))) {
          throw buildValidationError(`Check the available quantity for "${variant.title || product.title}".`, 409);
        }
        const snapshot = buildCartItemSnapshot(product, qty, variant);
        if (existing) existing.set(snapshot);
        else cart.items.push(snapshot);
      }
      if (cart.items.length > limit) throw buildValidationError('Make room in the cart before adding this order.', 409);
      await cart.save({ session });
    });
    try { await merge(); }
    catch (err) {
      // Two tabs can simultaneously create the first cart. Retry once
      // against the winning userId, only for that unique-key conflict.
      if (err.code !== 11000 || !err.keyPattern?.userId) throw err;
      await merge();
    }
    return res.json({ success: true, cart: await getPopulatedCartForUser(req.user._id) });
  } catch (error) {
    return sendProductError(res, error);
  }
}

// PATCH /api/marketplace/cart/update
exports.updateCartItem = async (req, res) => {
  try {
    const { productId, qty } = req.body;
    const variantId = parseVariantId(req.body.variantId);
    if (variantId === null) return res.status(400).json({ success: false, message: 'Invalid product variant.' });
    if (!mongoose.isValidObjectId(productId)) {
      return res.status(400).json({ success: false, message: 'Invalid product id.' });
    }
    const requestedQty = parseCartQuantity(qty, { allowZero: true });
    if (requestedQty === null) {
      return res.status(400).json({ success: false, message: `Quantity must be a whole number from 0 to ${MAX_CART_ITEM_QTY}.` });
    }
    const line = cartLineMatch(productId, variantId);
    const lineFilter = { userId: req.user._id, items: { $elemMatch: line } };
    if (requestedQty < 1) {
      const updateResult = await Cart.updateOne(
        lineFilter,
        { $pull: { items: line } }
      );
      if (updateResult.matchedCount === 0) {
        return res.status(404).json({ success: false, message: 'Item not in cart.' });
      }
      const cart = await getPopulatedCartForUser(req.user._id);
      return res.json({ success: true, cart });
    } else {
      const product = await Product.findOne({ _id: productId, status: 'active', ...deliverable() })
        .maxTimeMS(MARKETPLACE_QUERY_MAX_TIME_MS);
      if (!product || product.type === 'external') {
        return res.status(404).json({ success: false, message: 'Product not available.' });
      }
      const variant = resolvePurchaseVariant(product, variantId);
      if (!variant) return res.status(409).json({ success: false, message: 'This cart selection is unavailable.' });
      const minimumOrderQuantity = product.type === 'physical' ? physicalMinimumQty(product) : 1;
      const effectiveQty = product.type === 'physical' ? requestedQty : 1;
      const stockCap = product.type === 'physical' ? Math.min(variant.stock ?? physicalStockQty(product), MAX_CART_ITEM_QTY) : 1;
      if (effectiveQty < minimumOrderQuantity) {
        return res.status(400).json({
          success: false,
          message: `Minimum order quantity is ${minimumOrderQuantity}.`,
        });
      }
      if (product.type === 'physical' && effectiveQty > stockCap) {
        return res.status(409).json({ success: false, message: `"${product.title}" does not have enough stock.` });
      }
      const updateResult = await Cart.updateOne(
        lineFilter,
        {
          $set: {
            'items.$.qty': effectiveQty,
            ...buildCartItemSnapshotSet(product, variant),
          },
        }
      );
      if (updateResult.matchedCount === 0) {
        return res.status(404).json({ success: false, message: 'Item not in cart.' });
      }
    }

    const cart = await getPopulatedCartForUser(req.user._id);
    res.json({ success: true, cart });
  } catch (error) {
    return sendProductError(res, error);
  }
};

// DELETE /api/marketplace/cart/:productId
exports.removeFromCart = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.productId)) {
      return res.status(400).json({ success: false, message: 'Invalid product id.' });
    }
    const variantId = parseVariantId(req.query.variantId);
    if (variantId === null) return res.status(400).json({ success: false, message: 'Invalid product variant.' });
    await Cart.updateOne(
      { userId: req.user._id },
      { $pull: { items: cartLineMatch(req.params.productId, variantId) } }
    );
    const cart = await getPopulatedCartForUser(req.user._id);
    res.json({ success: true, cart });
  } catch (error) {
    return sendProductError(res, error);
  }
};

// DELETE /api/marketplace/cart
exports.clearCart = async (req, res) => {
  try {
    await Cart.findOneAndUpdate({ userId: req.user._id }, { items: [], couponCode: '' });
    res.json({ success: true, cart: { items: [], couponCode: '' } });
  } catch (error) {
    return sendProductError(res, error);
  }
};
