import { describe, expect, it } from 'vitest';
import {
  formatInrCompact,
  getListingDisplayStatus,
  canViewListingInMarketplace,
  getMarketplaceListingPath,
  computePreviewClampedDiscount,
  buildTrendSeries,
} from './sellerDashboardFormat';

describe('formatInrCompact', () => {
  it('formats standard rupee amounts with Indian grouping and large numbers with L/Cr', () => {
    expect(formatInrCompact(8240)).toBe('₹8,240');
    expect(formatInrCompact(124000)).toBe('₹1.24L');
    expect(formatInrCompact(25000000)).toBe('₹2.5Cr');
    expect(formatInrCompact(0)).toBe('₹0');
  });
});

describe('getListingDisplayStatus', () => {
  it('prioritizes QC rejection with policyReference and detects physical out-of-stock listings', () => {
    expect(getListingDisplayStatus({
      status: 'active',
      qcStatus: 'rejected',
      qcPolicyReference: 'POLICY-4.1',
      qcRejectionReason: 'Blurry primary photo',
    })).toMatchObject({ key: 'rejected', label: 'Rejected', policyReference: 'POLICY-4.1' });

    expect(getListingDisplayStatus({
      status: 'active',
      type: 'physical',
      physical: { stock: 0 },
    })).toEqual({ key: 'out_of_stock', label: 'Out of stock' });

    expect(getListingDisplayStatus({
      status: 'active',
      type: 'digital',
    })).toEqual({ key: 'live', label: 'Live' });
  });
});

describe('getMarketplaceListingPath', () => {
  it('allows marketplace links only for published active non-rejected listings', () => {
    expect(canViewListingInMarketplace({ status: 'active', slug: 'my-item' })).toBe(true);
    expect(getMarketplaceListingPath({ status: 'active', slug: 'my-item' })).toBe('/marketplace/my-item');
    expect(getMarketplaceListingPath({ status: 'draft', slug: 'my-item' })).toBeNull();
    expect(getMarketplaceListingPath({ status: 'paused', slug: 'my-item' })).toBeNull();
    expect(getMarketplaceListingPath({ status: 'active', qcStatus: 'rejected', slug: 'my-item' })).toBeNull();
    expect(getMarketplaceListingPath({ status: 'active', qcStatus: 'under_review', slug: 'my-item' })).toBeNull();
    expect(getMarketplaceListingPath({ status: 'active' })).toBeNull();
  });
});

describe('computePreviewClampedDiscount', () => {
  it('clamps discount when floorPrice is higher than requested discount price', () => {
    expect(computePreviewClampedDiscount(2000, 1700, 30)).toEqual({
      effectivePrice: 1700,
      effectiveDiscountPct: 15,
      clamped: true,
    });
  });
});

describe('buildTrendSeries', () => {
  it('builds exact 7d, 30d, and 90d dense daily rows with revenue and orders', () => {
    const rows7 = buildTrendSeries({
      revenueByDay: { '2026-12-15': 4200 },
      ordersByDay: { '2026-12-15': 3 },
      days: 7,
      endDate: '2026-12-15T12:00:00Z',
    });
    expect(rows7).toHaveLength(7);
    expect(rows7[0].date).toBe('2026-12-09');
    expect(rows7.at(-1)).toEqual({ date: '2026-12-15', revenue: 4200, orders: 3 });

    const rows90 = buildTrendSeries({ days: 90, endDate: '2026-12-15T12:00:00Z' });
    expect(rows90).toHaveLength(90);
  });
});
