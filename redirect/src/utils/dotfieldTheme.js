const mixChannel = (a, b, t) => a + (b - a) * t;

export const SELLER_DOTFIELD_PALETTES = Object.freeze({
  light: Object.freeze({
    background: '#faf7ef',
    idle: [231, 221, 196], // --sd-dot (#e7ddc4)
    peak: [201, 162, 39],  // --sd-brand-primary (#c9a227)
    hoverDelta: [-24, -26, -12], // Shift warmer & deeper on cream background
  }),
  dark: Object.freeze({
    background: '#1a1c11',
    idle: [43, 47, 29],    // --sd-dot (#2b2f1d)
    peak: [127, 143, 70],  // --sd-brand-primary-hover (#7f8f46)
    hoverDelta: [24, 28, 14], // Lift warmer olive highlight on dark canvas
  }),
});

export function getDotfieldPalette(isDark) {
  return isDark ? SELLER_DOTFIELD_PALETTES.dark : SELLER_DOTFIELD_PALETTES.light;
}

export function buildDotfieldColorRamp(palette, steps = 128) {
  const count = Math.max(2, steps);
  return Array.from({ length: count }, (_, i) => {
    const t = i / (count - 1);
    const r = Math.round(mixChannel(palette.idle[0], palette.peak[0], t));
    const g = Math.round(mixChannel(palette.idle[1], palette.peak[1], t));
    const b = Math.round(mixChannel(palette.idle[2], palette.peak[2], t));
    return `rgb(${r},${g},${b})`;
  });
}

export function getHoverDotColor(palette, energy, hoverBoost) {
  const [dr, dg, db] = palette.hoverDelta;
  const r = Math.max(0, Math.min(255, Math.round(mixChannel(palette.idle[0], palette.peak[0], energy) + dr * hoverBoost)));
  const g = Math.max(0, Math.min(255, Math.round(mixChannel(palette.idle[1], palette.peak[1], energy) + dg * hoverBoost)));
  const b = Math.max(0, Math.min(255, Math.round(mixChannel(palette.idle[2], palette.peak[2], energy) + db * hoverBoost)));
  return `rgb(${r},${g},${b})`;
}
