const DAY_MS = 86_400_000;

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

/**
 * Resolves the canonical Spec §6.3 status token for a listing.
 */
export function getListingDisplayStatus(product) {
  if (!product) return { key: 'draft', label: 'Draft' };
  if (product.qcStatus === 'rejected') {
    return {
      key: 'rejected',
      label: 'Rejected',
      policyReference: product.qcPolicyReference || 'QC-POLICY',
      reason: product.qcRejectionReason || '',
    };
  }
  if (product.qcStatus === 'under_review') {
    return { key: 'under_review', label: 'Under review' };
  }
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
  if (product.status !== 'active') return false;
  if (product.qcStatus === 'rejected' || product.qcStatus === 'under_review') return false;
  return true;
}

export function getMarketplaceListingPath(product) {
  if (!canViewListingInMarketplace(product)) return null;
  return `/marketplace/${encodeURIComponent(product.slug)}`;
}

/**
 * Computes effective event discount bounded by seller floorPrice (Spec §8.5).
 */
export function computePreviewClampedDiscount(price, floorPrice, requestedDiscountPct) {
  const safePrice = Number(price || 0);
  const safePct = Math.min(95, Math.max(0, Number(requestedDiscountPct || 0)));
  if (!Number.isFinite(safePrice) || safePrice <= 0) {
    return { effectivePrice: 0, effectiveDiscountPct: 0, clamped: false };
  }
  const rawPrice = safePrice * (1 - safePct / 100);
  const hasFloor = floorPrice !== null && floorPrice !== undefined && floorPrice !== '' && Number.isFinite(Number(floorPrice));
  const floor = hasFloor ? Math.min(safePrice, Math.max(0, Number(floorPrice))) : null;
  const clamped = floor !== null && rawPrice < floor;
  const effectivePrice = Math.round((clamped ? floor : rawPrice) * 100) / 100;
  const effectiveDiscountPct = Math.round(((safePrice - effectivePrice) / safePrice) * 1000) / 10;
  return { effectivePrice, effectiveDiscountPct, clamped };
}

/**
 * Builds daily series for 7d, 30d, or 90d sales trend chart with both revenue and order counts.
 */
export function buildTrendSeries({ revenueByDay = {}, ordersByDay = {}, days = 30, endDate = Date.now() }) {
  const safeDays = [7, 30, 90].includes(Number(days)) ? Number(days) : 30;
  const parsedEnd = typeof endDate === 'number' ? endDate : Date.parse(endDate);
  const endMs = Number.isFinite(parsedEnd) ? parsedEnd : Date.now();
  const lastDay = Math.floor(endMs / DAY_MS);
  const firstDay = lastDay - (safeDays - 1);

  return Array.from({ length: safeDays }, (_, offset) => {
    const date = new Date((firstDay + offset) * DAY_MS).toISOString().slice(0, 10);
    const rev = Number(revenueByDay?.[date] ?? 0);
    const ord = Number(ordersByDay?.[date] ?? 0);
    return {
      date,
      revenue: Number.isFinite(rev) ? rev : 0,
      orders: Number.isFinite(ord) ? ord : 0,
    };
  });
}
