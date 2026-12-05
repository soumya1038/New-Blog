import { expect, test } from 'vitest';
import { getWizardSteps, LISTING_WIZARD_VERSION, restoreListingProgress, FIELD_STEPS } from './wizardSteps';

test('the regular physical listing uses the approved section order', () => {
  expect(getWizardSteps('physical').map(step => step.id)).toEqual([
    'category', 'basic', 'specifications', 'variants', 'pricing', 'details', 'images', 'aplus', 'tags', 'review',
  ]);
  expect(getWizardSteps('digital').map(step => step.id)).not.toContain('variants');
  expect(FIELD_STEPS.searchKeywords).toBe('tags');
  expect(FIELD_STEPS.specifications).toBe('specifications');
});

test('restores old saved copies by section rather than trusting the old step order', () => {
  expect(restoreListingProgress({ activeStepId: 'attributes', highestStepIndex: 7 }, 'physical')).toEqual({
    stepId: 'basic', highestIndex: 1,
  });
  expect(restoreListingProgress({ activeStepId: 'marketing', highestStepIndex: 9 }, 'physical')).toEqual({
    stepId: 'aplus', highestIndex: 7,
  });
  expect(restoreListingProgress({ wizardVersion: LISTING_WIZARD_VERSION, activeStepId: 'pricing', highestStepIndex: 8 }, 'physical')).toEqual({
    stepId: 'pricing', highestIndex: 8,
  });
});
