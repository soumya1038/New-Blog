/**
 * Pure math helpers for the interactive 3D Product Listing Studio & Parcel Visualizer.
 * Decoupled from Three.js / React so calculations are deterministic and unit-tested.
 */

export const SUPPORTED_STUDIO_TYPES = ['physical', 'digital', 'service', 'external'];

export function normalizeStudioType(type) {
  return SUPPORTED_STUDIO_TYPES.includes(type) ? type : 'physical';
}

/**
 * Computes normalized 3D bounding scales (sx, sy, sz) and shipping metrics
 * for the live Physical parcel visualizer from centimeter dimensions and gram weight.
 */
export function computeParcel3DMetrics({ lengthCm, widthCm, heightCm, weightGrams } = {}) {
  const rawL = Number(lengthCm);
  const rawW = Number(widthCm);
  const rawH = Number(heightCm);
  const rawG = Number(weightGrams);

  const hasValidDims =
    Number.isFinite(rawL) && rawL > 0 &&
    Number.isFinite(rawW) && rawW > 0 &&
    Number.isFinite(rawH) && rawH > 0;

  const l = hasValidDims ? Math.min(rawL, 400) : 24;
  const w = hasValidDims ? Math.min(rawW, 400) : 18;
  const h = hasValidDims ? Math.min(rawH, 400) : 12;

  // Normalize longest edge to ~1.45 world units while keeping thin faces readable (>= 0.34)
  const maxEdge = Math.max(l, w, h, 1);
  const targetMax = 1.45;
  const clampScale = (edge) => {
    const proportional = (edge / maxEdge) * targetMax;
    return Number(Math.max(0.34, Math.min(1.55, proportional)).toFixed(3));
  };

  const sx = clampScale(l);
  const sy = clampScale(h);
  const sz = clampScale(w);

  const volumeCm3 = hasValidDims ? Math.round(rawL * rawW * rawH) : null;
  // Standard Indian courier volumetric divisor: (L * W * H) / 5000 in kg
  const volumetricWeightKg =
    volumeCm3 !== null ? Number((volumeCm3 / 5000).toFixed(2)) : null;

  const actualWeightKg =
    Number.isFinite(rawG) && rawG > 0 ? Number((rawG / 1000).toFixed(2)) : null;

  const chargeableWeightKg =
    volumetricWeightKg !== null && actualWeightKg !== null
      ? Math.max(volumetricWeightKg, actualWeightKg)
      : actualWeightKg ?? volumetricWeightKg;

  const dimensionLabel = hasValidDims
    ? `${trimTrailingZeros(rawL)} × ${trimTrailingZeros(rawW)} × ${trimTrailingZeros(rawH)} cm`
    : 'Default sample · 24 × 18 × 12 cm';

  return {
    hasValidDims,
    sx,
    sy,
    sz,
    volumeCm3,
    volumetricWeightKg,
    actualWeightKg,
    chargeableWeightKg,
    dimensionLabel,
  };
}

function trimTrailingZeros(n) {
  return Number(n.toFixed(1)).toString();
}

/**
 * Computes wizard completion percentage for display in the left progress rail.
 */
export function computeWizardProgress(currentIndex, highestIndex, totalSteps) {
  if (!Number.isFinite(totalSteps) || totalSteps <= 0) {
    return { stepNumber: 1, total: 1, percent: 0 };
  }
  const safeCurrent = Math.max(0, Math.min(currentIndex, totalSteps - 1));
  const safeHighest = Math.max(safeCurrent, Math.min(highestIndex, totalSteps - 1));
  const percent = totalSteps === 1 ? 100 : Math.round((safeHighest / (totalSteps - 1)) * 100);
  return {
    stepNumber: safeCurrent + 1,
    total: totalSteps,
    percent,
  };
}
