import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  computeParcel3DMetrics,
  computeWizardProgress,
  normalizeStudioType,
} from './listingStudio3DMath.js';

test('normalizeStudioType falls back to physical for unknown or empty values', () => {
  assert.equal(normalizeStudioType('digital'), 'digital');
  assert.equal(normalizeStudioType('service'), 'service');
  assert.equal(normalizeStudioType('external'), 'external');
  assert.equal(normalizeStudioType(''), 'physical');
  assert.equal(normalizeStudioType('unknown'), 'physical');
});

test('computeParcel3DMetrics returns safe defaults when dimensions are blank or invalid', () => {
  const result = computeParcel3DMetrics({ lengthCm: '', widthCm: '0', heightCm: '-5', weightGrams: '' });
  assert.equal(result.hasValidDims, false);
  assert.equal(result.volumeCm3, null);
  assert.equal(result.volumetricWeightKg, null);
  assert.ok(result.sx > 0 && result.sy > 0 && result.sz > 0);
  assert.match(result.dimensionLabel, /Default sample/);
});

test('computeParcel3DMetrics computes proportional 3D scales and volumetric weight accurately', () => {
  const result = computeParcel3DMetrics({
    lengthCm: 30,
    widthCm: 20,
    heightCm: 15,
    weightGrams: 1200,
  });
  assert.equal(result.hasValidDims, true);
  assert.equal(result.volumeCm3, 9000);
  assert.equal(result.volumetricWeightKg, 1.8);
  assert.equal(result.actualWeightKg, 1.2);
  assert.equal(result.chargeableWeightKg, 1.8);
  assert.equal(result.sx, 1.45);
  assert.ok(result.sz < result.sx);
  assert.ok(result.sy < result.sz);
  assert.equal(result.dimensionLabel, '30 × 20 × 15 cm');
});

test('computeParcel3DMetrics clamps extreme flat ratios so the 3D box stays legible', () => {
  const flatBook = computeParcel3DMetrics({ lengthCm: 100, widthCm: 80, heightCm: 1, weightGrams: 500 });
  assert.equal(flatBook.sy, 0.34);
  assert.equal(flatBook.sx, 1.45);
});

test('computeWizardProgress computes bounded step number and percentage', () => {
  assert.deepEqual(computeWizardProgress(0, 0, 9), { stepNumber: 1, total: 9, percent: 0 });
  assert.deepEqual(computeWizardProgress(2, 4, 9), { stepNumber: 3, total: 9, percent: 50 });
  assert.deepEqual(computeWizardProgress(8, 8, 9), { stepNumber: 9, total: 9, percent: 100 });
});
