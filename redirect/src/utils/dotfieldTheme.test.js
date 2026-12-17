import { describe, it, expect } from 'vitest';
import {
  buildDotfieldColorRamp,
  getDotfieldPalette,
  getHoverDotColor,
} from './dotfieldTheme';

describe('dotfieldTheme', () => {
  it('uses existing light and dark seller background colors instead of external HTML colors', () => {
    const light = getDotfieldPalette(false);
    const dark = getDotfieldPalette(true);

    expect(light.background).toBe('#faf7ef');
    expect(light.idle).toEqual([231, 221, 196]);
    expect(light.peak).toEqual([201, 162, 39]);

    expect(dark.background).toBe('#1a1c11');
    expect(dark.idle).toEqual([43, 47, 29]);
    expect(dark.peak).toEqual([127, 143, 70]);
  });

  it('builds valid RGB color ramps and clamped hover colors', () => {
    const light = getDotfieldPalette(false);
    const ramp = buildDotfieldColorRamp(light, 128);
    expect(ramp).toHaveLength(128);
    expect(ramp[0]).toBe('rgb(231,221,196)');
    expect(ramp[127]).toBe('rgb(201,162,39)');

    expect(getHoverDotColor(light, 0.5, 1)).toMatch(/^rgb\(\d+,\d+,\d+\)$/);
    expect(getHoverDotColor(getDotfieldPalette(true), 1, 1)).toMatch(/^rgb\(\d+,\d+,\d+\)$/);
  });
});
