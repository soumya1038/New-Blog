const Product = require('../models/Product');
const { cardStockFields, parseVariantId, resolvePurchaseVariant } = require('../utils/purchaseVariant');
const group = require('../utils/groupPendingReads')();

// Test presence in MongoDB. Cart, coupon and payment reads need no file ID.
const deliverable = () => ({ $or: [
  { type: { $ne: 'digital' } }, { 'digital.filePublicId': /\S/ },
] });

function validPrice(value) {
  return Number.isFinite(value) && value >= 0 && Number.isSafeInteger(Math.round(value * 100))
    && Number(value.toFixed(2)) === value;
}

// The client can reject a change, never supply the amount used to charge.
// Older clients omit the comparison and still get current database pricing.
function priceIssue(expected, actual) {
  if (expected !== undefined && (!Number.isSafeInteger(expected) || expected < 0)) {
    return { status: 400, body: { success: false, message: 'Invalid displayed price.' } };
  }
  if (!validPrice(actual) || (expected !== undefined && expected !== Math.round(actual * 100))) {
    return { status: 409, body: { success: false, code: 'QUOTE_CHANGED',
      message: 'The price has changed. Review the latest price before continuing.' } };
  }
  return null;
}

function comparison(price, mrp) {
  return validPrice(mrp) && mrp > price && price > 0 ? mrp : null;
}

// Private download credentials are used only as a presence check.
function preview(product, limit) {
  if (!product || product.currency !== 'INR' || !['physical', 'digital', 'service', 'external'].includes(product.type)
      || typeof product.slug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(product.slug)) return null;
  const physical = product.type === 'physical';
  const minimum = physical ? product.physical?.minimumOrderQuantity ?? 1 : 1;
  if (!Number.isSafeInteger(minimum) || minimum < 1) return null;
  const variants = product.variantListings || [];
  if (!Array.isArray(variants) || variants.length > 12 || variants.some(v => !v)
      || (!physical && variants.length)) return null;
  const options = [];
  for (const row of variants.length ? variants : [product]) {
    const variantId = variants.length ? row.id : '';
    if (variants.length && (!variantId || parseVariantId(variantId) !== variantId)) continue;
    const variant = resolvePurchaseVariant(product, variantId);
    if (!variant || !validPrice(row.price) || (product.isFree && row.price !== 0)) continue;
    const stock = variants.length ? row.stock : product.physical?.stock;
    const maximumQuantity = physical ? (Number.isSafeInteger(stock) && stock > 0 ? Math.min(stock, limit, 99) : 0)
      : product.type === 'external' || (product.type === 'digital' && !product.digital?.filePublicId?.trim()) ? 0 : 1;
    const gallery = Array.isArray(row.images) ? row.images : [];
    const images = [...new Set([variant.thumbnail || product.thumbnail, ...gallery]
      .filter(url => typeof url === 'string' && url && url.length <= 2048))].slice(0, 8);
    options.push({ variantId, title: variant.title || product.title, price: row.price,
      compareAtPrice: comparison(row.price, row.compareAtPrice), images,
      available: maximumQuantity >= minimum, maximumQuantity });
  }
  if (!options.length) return null;
  return { _id: product._id, slug: product.slug, title: product.title, type: product.type,
    currency: 'INR', minimumOrderQuantity: minimum, options };
}

function readPreview(id, limit, maxTimeMS) {
  return group(id, async () => {
    const product = await Product.findOne({ _id: id, status: 'active' })
      .select('title slug thumbnail images price compareAtPrice type isFree currency digital.filePublicId ' + cardStockFields)
      .lean().maxTimeMS(maxTimeMS);
    return preview(product, limit);
  });
}

module.exports = { readPreview, comparison, priceIssue, deliverable };
