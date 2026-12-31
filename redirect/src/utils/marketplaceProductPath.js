// Keep a card bound to the same selection on the product page.
export function marketplaceProductPath(product) {
  const path = '/marketplace/' + product.slug;
  const variant = product.dealVariantId || product.selectedVariantId;
  return variant ? path + '?variant=' + encodeURIComponent(variant) : path;
}

export function needsProductSelection(product) {
  return product.type === 'physical' && Boolean(product.variantListings?.length || product.selectedVariantId ||
    product.minimumOrderQuantity > 1 || product.physical?.minimumOrderQuantity > 1);
}

export function selectableVariants(rows = []) {
  const ids = new Set();
  const duplicates = new Set();
  for (const row of rows) {
    if (ids.has(row.id)) duplicates.add(row.id);
    ids.add(row.id);
  }
  return rows.filter(row => row.active !== false && typeof row.id === 'string' && row.id.trim() &&
    row.id === row.id.trim() && !duplicates.has(row.id) && Number.isFinite(row.price) && row.price >= 0);
}

export function selectVariant(rows, requested, minimum) {
  if (requested !== null) return rows.find(row => row.id === requested) || null;
  const best = rows.reduce((option, row) => row.stock >= minimum && (!option || row.price < option.price)
    ? row : option, null);
  // Sold-out options stay accessible for restock notifications.
  return best || rows[0] || null;
}
