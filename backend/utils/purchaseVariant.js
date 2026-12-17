const parseVariantId = (value) => {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || value.length > 120 || /[\u0000-\u001f\u007f]/.test(value)) return null;
  return value.trim() || null;
};

const resolvePurchaseVariant = (product, variantId) => {
  const variants = product.type === 'physical' ? product.variantListings || [] : [];
  if (!variantId) return variants.length ? null : {};
  const variant = variants.find(entry => entry.id === variantId && entry.active !== false);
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

module.exports = { parseVariantId, resolvePurchaseVariant, inventoryMutation, orderProductQuantities };
