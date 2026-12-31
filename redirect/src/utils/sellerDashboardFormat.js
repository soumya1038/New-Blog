const inrFullFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

const inrExactFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Formats Indian Rupee amounts compactly so KPI tiles never clip on mobile.
 * Uses Indian numbering abbreviations: Cr (1e7), L (1e5), K (1e3) for >= ₹1,00,000.
 * Under ₹1,00,000 renders exact Indian grouping (e.g., ₹8,240 or ₹94,500).
 */
export function formatInrCompact(amount) {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return '₹0';
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);

  if (abs >= 10_000_000) {
    const val = (abs / 10_000_000).toFixed(2).replace(/\.?0+$/, '');
    return `${sign}₹${val}Cr`;
  }
  if (abs >= 100_000) {
    const val = (abs / 100_000).toFixed(2).replace(/\.?0+$/, '');
    return `${sign}₹${val}L`;
  }
  return `${sign}${inrFullFormatter.format(Math.round(abs))}`;
}

export function formatInrExact(amount) {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return '₹0.00';
  return inrExactFormatter.format(num);
}

const usdExactFormatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function formatListingPrice(product, field = 'price') {
  if (product.isFree) return 'Free';
  const format = product.currency === 'USD' ? usdExactFormatter.format : formatInrExact;
  const variants = (product.variantListings || []).filter(variant => variant.active !== false);
  const prices = (variants.length ? variants : [product])
    .map(row => row[field])
    .filter(Number.isFinite)
    .map(amount => field === 'floorPricePaise' ? amount / 100 : amount);
  if (!prices.length) return field === 'price' ? format(product.price ?? 0) : '—';
  const lowest = Math.min(...prices);
  const highest = Math.max(...prices);
  return lowest === highest ? format(lowest) : format(lowest) + ' – ' + format(highest);
}

export function getListingStock(product) {
  if (!product) return 0;
  if (Array.isArray(product.variantListings) && product.variantListings.length > 0) {
    return product.variantListings.reduce(
      (sum, variant) => sum + (variant.active === false ? 0 : Number(variant.stock ?? 0)),
      0
    );
  }
  return Number(product.physical?.stock ?? 0);
}

export function publicationHold(product) {
  if (!product?.qcManaged || !product.qcApproval) return '';
  if (product.qcBlocked) return 'QC hold';
  if (!(Date.parse(product.qcValidUntil) > Date.now())) return 'QC expired';
  if (product.status === 'paused' && !product.qcSellerPaused) return 'Account hold';
  return '';
}

export function getListingDisplayStatus(product) {
  if (!product) return { key: 'draft', label: 'Draft' };
  if (product.reviewStatus === 'reject' || product.qcStatus === 'rejected') {
    return {
      key: 'rejected',
      label: 'Rejected',
      policyReference: product.qcPolicyReference,
      reason: product.qcRejectionReason || '',
    };
  }
  if (product.reviewOpen || product.qcStatus === 'under_review') {
    return { key: 'under_review', label: 'Under review' };
  }
  const hold = publicationHold(product);
  if (hold) return { key: 'paused', label: hold };
  if (product.status === 'draft') {
    return { key: 'draft', label: 'Draft' };
  }
  if (product.status === 'paused') {
    return { key: 'paused', label: 'Paused' };
  }
  if (product.status === 'active' && product.type === 'physical' && getListingStock(product) <= 0) {
    return { key: 'out_of_stock', label: 'Out of stock' };
  }
  if (product.status === 'active') {
    return { key: 'live', label: 'Live' };
  }
  return { key: 'draft', label: product.status || 'Draft' };
}

export function canViewListingInMarketplace(product) {
  if (!product || !product.slug) return false;
  if (product.status !== 'active' || publicationHold(product)) return false;
  if (product.qcStatus === 'rejected' || product.qcStatus === 'under_review') return false;
  return true;
}

export function getMarketplaceListingPath(product) {
  if (!canViewListingInMarketplace(product)) return null;
  return `/marketplace/${encodeURIComponent(product.slug)}`;
}
