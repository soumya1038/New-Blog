// Steps are a function of product type: 'variants' only exists for physical
// products. Everything downstream reads the step list off getWizardSteps()
// rather than a fixed array, so the wizard degrades gracefully when the
// seller switches product type after already moving forward.

export const BASE_STEPS = [
  { id: 'basic', label: 'Basic Information', short: 'Basics' },
  { id: 'attributes', label: 'Item Attributes', short: 'Attributes' },
  { id: 'variants', label: 'Variants', short: 'Variants', types: ['physical'] },
  { id: 'images', label: 'Product Images', short: 'Images' },
  { id: 'details', label: 'Product Details', short: 'Details' },
  { id: 'pricing', label: 'Pricing', short: 'Pricing' },
  { id: 'marketing', label: 'Marketing & SEO', short: 'Marketing' },
  { id: 'aplus', label: 'A+ Content', short: 'A+ Content' },
  { id: 'review', label: 'Review & Publish', short: 'Review' },
];

export const getWizardSteps = (type) =>
  BASE_STEPS.filter((step) => !step.types || step.types.includes(type));

export const getStepIndex = (steps, stepId) => {
  const index = steps.findIndex((step) => step.id === stepId);
  return index === -1 ? 0 : index;
};

// Which step a validation/error message for a given form field belongs to.
export const FIELD_STEPS = {
  type: 'basic',
  title: 'basic',
  description: 'basic',
  specifications: 'basic',

  brand: 'attributes',
  manufacturer: 'attributes',
  modelNumber: 'attributes',
  bulletPoints: 'attributes',
  identifierValue: 'attributes',
  searchKeywords: 'attributes',
  condition: 'attributes',
  warranty: 'attributes',
  countryOfOrigin: 'attributes',
  safetyWarning: 'attributes',

  images: 'images',

  variants: 'variants',

  stock: 'details',
  weight: 'details',
  dimensions: 'details',
  returnWindowDays: 'details',
  externalUrl: 'details',
  digitalFile: 'details',

  price: 'pricing', compareAtPrice: 'pricing',

  marketing: 'marketing',
  aplus: 'aplus',
  review: 'review',
};
