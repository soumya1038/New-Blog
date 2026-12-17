import { describe, expect, it } from 'vitest';
import { computeNotchedCardGeometry } from './notchedCardGeometry';

describe('computeNotchedCardGeometry', () => {
  it('computes accurate notch radius, shoulder radius, and SVG path for valid dimensions', () => {
    const geom = computeNotchedCardGeometry({
      width: 360,
      height: 240,
      borderWidth: 2,
      badgeSize: 26,
      gap: 5,
    });

    expect(geom).not.toBeNull();
    expect(geom.width).toBe(358);
    expect(geom.height).toBe(238);
    expect(geom.r).toBe(18);
    expect(geom.c).toBeCloseTo(18 * Math.SQRT2, 2);
    expect(geom.a).toBeCloseTo(18 * (Math.SQRT2 - 1), 2);
    expect(geom.k).toBeCloseTo(18 / Math.SQRT2, 2);
    expect(geom.path).toContain('M0 220');
    expect(geom.path).not.toContain('NaN');
    expect(geom.path.endsWith('Z')).toBe(true);
  });

  it('returns null when dimensions are collapsed or smaller than the notch geometry', () => {
    expect(computeNotchedCardGeometry({ width: 0, height: 0 })).toBeNull();
    expect(computeNotchedCardGeometry({ width: 30, height: 30, borderWidth: 2, badgeSize: 26, gap: 5 })).toBeNull();
  });
});
