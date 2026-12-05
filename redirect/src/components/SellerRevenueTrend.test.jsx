import { describe, expect, it } from 'vitest';
import { sellerRevenueSeries } from './SellerRevenueTrend';

describe('sellerRevenueSeries', () => {
  it('shows sparse daily totals at the same UTC dates across month boundaries', () => {
    const rows = sellerRevenueSeries({
      '2026-10-29': 900,
      '2026-10-30': 19.25,
      '2026-11-28': 215.5,
      '2026-11-30': 700,
    }, { start: '2026-10-30T08:00:00Z', end: '2026-11-29T08:00:00Z' });

    expect(rows).toHaveLength(31);
    expect(rows[0]).toEqual({ date: '2026-10-30', revenue: 19.25 });
    expect(rows[1]).toEqual({ date: '2026-10-31', revenue: 0 });
    expect(rows.at(-1)).toEqual({ date: '2026-11-29', revenue: 0 });
    expect(rows.reduce((total, row) => total + row.revenue, 0)).toBe(234.75);
  });

  it('supports the older stats response without an explicit revenue window', () => {
    const rows = sellerRevenueSeries({ '2026-11-29': 100 }, undefined, Date.parse('2026-11-29T14:22:00Z'));
    expect(rows[0].date).toBe('2026-10-30');
    expect(rows.at(-1)).toEqual({ date: '2026-11-29', revenue: 100 });
  });
});
