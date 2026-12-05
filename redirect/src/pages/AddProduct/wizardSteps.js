export const LISTING_WIZARD_VERSION = 2;

export const BASE_STEPS = [
  { id: 'category', label: 'Type and category', short: 'Category' },
  { id: 'basic', label: 'Product details', short: 'Details' },
  { id: 'specifications', label: 'Specifications', short: 'Specs' },
  { id: 'variants', label: 'Variants', short: 'Variants', types: ['physical'] },
  { id: 'pricing', label: 'Pricing', short: 'Pricing' },
  { id: 'details', label: 'Inventory and delivery', short: 'Delivery' },
  { id: 'images', label: 'Images', short: 'Images' },
  { id: 'aplus', label: 'Rich Content', short: 'Content' },
  { id: 'tags', label: 'Search Tags', short: 'Search Tags' },
  { id: 'review', label: 'Review and publish', short: 'Review' },
];

export const restoreListingProgress = (record, type) => {
  const steps = getWizardSteps(type);
  const oldStep = { attributes: 'basic', marketing: 'aplus' }[record.activeStepId] || record.activeStepId;
  const activeIndex = getStepIndex(steps, oldStep);
  const highest = record.wizardVersion === LISTING_WIZARD_VERSION && Number.isInteger(record.highestStepIndex)
    ? Math.min(steps.length - 1, record.highestStepIndex)
    : activeIndex;
  return { stepId: steps[activeIndex].id, highestIndex: Math.max(activeIndex, highest) };
};

export const getWizardSteps = (type) =>
  BASE_STEPS.filter((step) => !step.types || step.types.includes(type));

export const getStepIndex = (steps, stepId) => {
  const index = steps.findIndex((step) => step.id === stepId);
  return index === -1 ? 0 : index;
};

// Which step a validation/error message for a given form field belongs to.
export const FIELD_STEPS = {
  type: 'category',
  category: 'category',
  title: 'basic',
  description: 'basic',
  specifications: 'specifications',

  brand: 'basic',
  manufacturer: 'basic',
  modelNumber: 'basic',
  bulletPoints: 'basic',
  identifierValue: 'basic',
  searchKeywords: 'tags',
  condition: 'basic',
  warranty: 'basic',
  countryOfOrigin: 'basic',
  safetyWarning: 'basic',

  images: 'images',

  variants: 'variants',

  stock: 'details',
  weight: 'details',
  dimensions: 'details',
  returnWindowDays: 'details',
  externalUrl: 'details',
  digitalFile: 'details',

  price: 'pricing', compareAtPrice: 'pricing',

  marketing: 'aplus',
  aplus: 'aplus',
  review: 'review',
};
