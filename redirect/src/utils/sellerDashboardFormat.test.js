import { describe, expect, it } from 'vitest';
import {
  formatInrCompact,
  formatListingPrice,
  getListingDisplayStatus,
  canViewListingInMarketplace,
  getMarketplaceListingPath,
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
    expect(
      getListingDisplayStatus({
        status: 'active',
        qcStatus: 'rejected',
        qcPolicyReference: 'POLICY-4.1',
        qcRejectionReason: 'Blurry primary photo',
      })
    ).toMatchObject({ key: 'rejected', label: 'Rejected', policyReference: 'POLICY-4.1' });

    expect(
      getListingDisplayStatus({
        status: 'active',
        type: 'physical',
        physical: { stock: 0 },
      })
    ).toEqual({ key: 'out_of_stock', label: 'Out of stock' });

    expect(
      getListingDisplayStatus({
        status: 'active',
        type: 'digital',
      })
    ).toEqual({ key: 'live', label: 'Live' });
  });
});

describe('getMarketplaceListingPath', () => {
  it('allows marketplace links only for published active non-rejected listings', () => {
    expect(canViewListingInMarketplace({ status: 'active', slug: 'my-item' })).toBe(true);
    expect(getMarketplaceListingPath({ status: 'active', slug: 'my-item' })).toBe('/marketplace/my-item');
    expect(getMarketplaceListingPath({ status: 'draft', slug: 'my-item' })).toBeNull();
    expect(getMarketplaceListingPath({ status: 'paused', slug: 'my-item' })).toBeNull();
    expect(getMarketplaceListingPath({ status: 'active', qcStatus: 'rejected', slug: 'my-item' })).toBeNull();
    expect(
      getMarketplaceListingPath({ status: 'active', qcStatus: 'under_review', slug: 'my-item' })
    ).toBeNull();
    expect(getMarketplaceListingPath({ status: 'active' })).toBeNull();
  });
});

describe('formatListingPrice', () => {
  it('uses one price when enabled variants agree, and the base price without any enabled variants', () => {
    const variantListings = [{ price: 70 }, { price: 70 }, { price: 40, active: false }];
    expect(formatListingPrice({ price: 90, variantListings })).toBe('₹70.00');
    expect(formatListingPrice({ price: 90, variantListings: [variantListings[2]] })).toBe('₹90.00');
  });

  it('preserves free listings and formats USD ranges in their original currency', () => {
    const product = { currency: 'USD', variantListings: [{ price: 1.25 }, { price: 4 }] };
    expect(formatListingPrice(product)).toBe('$1.25 – $4.00');
    expect(formatListingPrice({ ...product, isFree: true })).toBe('Free');
  });
});
