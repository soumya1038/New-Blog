const parseVariantId = (value) => {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || value.length > 120 || /[\u0000-\u001f\u007f]/.test(value)) return null;
  return value.trim() || null;
};

const resolvePurchaseVariant = (product, variantId) => {
  const variants = product.type === 'physical' ? product.variantListings || [] : [];
  if (!variantId) return variants.length ? null : {};
  const matches = variants.filter(entry => entry.id === variantId);
  if (matches.length !== 1 || matches[0].active === false) return null;
  const [variant] = matches;
  if (!variant || !Number.isFinite(variant.price) || variant.price < 0) return null;
  const options = Object.values(variant.values || {}).filter(Boolean).join(' / ');
  const title = variant.title || product.title;
  return {
    id: variantId,
    title: options && !title?.includes(options) ? [title, options].filter(Boolean).join(' · ') : title,
    price: variant.price,
    stock: Math.max(0, Math.floor(Number(variant.stock) || 0)),
    thumbnail: variant.images?.[0] || product.thumbnail,
  };
};

// The positional update is bound to the same row as the stock predicate.
const inventoryMutation = (productId, variantId, delta, qcOfferId) => {
  const filter = { _id: productId };
  let path = 'physical.stock';
  if (variantId) {
    const variant = { id: variantId };
    if (delta < 0) {
      variant.stock = { $gte: -delta };
      variant.active = { $ne: false };
    }
    filter.variantListings = { $elemMatch: variant };
    path = 'variantListings.$.stock';
  } else if (delta < 0) {
    filter[path] = { $gte: -delta };
  }
  const changes = { [path]: delta };
  if (variantId && qcOfferId) changes['physical.stock'] = delta;
  return [filter, { $inc: changes }];
};

const orderProductQuantities = (items) => {
  const quantities = new Map();
  for (const item of items) {
    const productId = String(item.productId);
    quantities.set(productId, (quantities.get(productId) || 0) + (item.qty || 1));
  }
  return quantities;
};

// For small, already bounded sets such as recent views and featured products.
const cardStockFields = 'physical.stock physical.minimumOrderQuantity variantListings.id variantListings.title variantListings.active variantListings.values variantListings.images variantListings.price variantListings.compareAtPrice variantListings.stock';
function availableCard(source) {
  if (!source) return null;
  const { variantListings = [], physical, ...product } = source.toObject ? source.toObject() : source;
  if (product.type !== 'physical') return product;
  const minimum = Math.max(1, Number(physical?.minimumOrderQuantity) || 1);
  if (minimum > 1) product.minimumOrderQuantity = minimum;
  if (!variantListings.length) return physical?.stock >= minimum ? product : null;
  const row = variantListings.reduce((best, v) =>
    v.active !== false && v.stock >= minimum && Number.isFinite(v.price) && v.price >= 0 &&
    v.id && parseVariantId(v.id) === v.id && (!best || v.price < best.price) ? v : best, null);
  const selected = row && resolvePurchaseVariant({ type: product.type, title: product.title,
    thumbnail: product.thumbnail, variantListings }, row.id);
  return selected ? { ...product, selectedVariantId: row.id, title: selected.title, price: row.price,
    isFree: row.price === 0, compareAtPrice: row.compareAtPrice, thumbnail: selected.thumbnail } : null;
}

module.exports = { availableCard, cardStockFields, parseVariantId, resolvePurchaseVariant, inventoryMutation, orderProductQuantities };
