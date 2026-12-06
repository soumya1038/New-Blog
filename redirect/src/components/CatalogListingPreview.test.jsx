import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import CatalogListingPreview from './CatalogListingPreview';

const draft = {
  id: 'internal-draft-id',
  revision: 12,
  title: 'Three paper notebooks',
  description: 'Paper stationery for writing and drawing.',
  category: 'Books and stationery',
  sellingPricePaise: 12000,
  mrpPaise: 15000,
  sellerSku: 'internal-seller-sku',
  searchKeywords: ['private-search-tag'],
  complianceHoldReason: 'private-hold-reason',
  contentsEvidence: 'private-evidence-reference',
  evidenceOptions: [{ sourceRecordId: 'private-source-id', sourceVersion: 'private-source-version' }],
};

test('shows submitted buyer disclosures and excludes internal review fields', () => {
  const markup = renderToStaticMarkup(<CatalogListingPreview draft={{
    ...draft,
    returnWindowDays: 14,
    specifications: [{ key: 'pageCount', label: 'Page count', value: 128 }],
    origin: { countryCode: 'IN', importedStock: false },
    delivery: { dispatchCountryCode: 'BD', scope: 'includes_cross_border' },
    packageContents: {
      kind: 'bundle',
      components: [{ name: 'Ruled notebook', quantity: 3, countryCode: 'IN', importedStock: false }],
    },
  }} />);

  for (const value of [
    'Submitted revision 12', draft.title, draft.description, '₹120.00', 'MRP ₹150.00',
    'Country of origin', 'India', 'Bangladesh', 'Includes overseas delivery',
    'Bundle or multipack', 'Ruled notebook', 'Quantity 3',
    'Return window', '14 days after delivery',
    'Specifications', 'Page count', '128',
  ]) expect(markup).toContain(value);
  for (const value of [
    draft.id, draft.sellerSku, draft.searchKeywords[0], draft.complianceHoldReason, draft.contentsEvidence,
    draft.evidenceOptions[0].sourceRecordId, draft.evidenceOptions[0].sourceVersion, 'Imported stock',
  ]) expect(markup).not.toContain(value);
});

test('shows gaps for missing declarations and for an empty bundle', () => {
  const markup = renderToStaticMarkup(<CatalogListingPreview draft={{
    ...draft, mrpPaise: null, packageContents: { kind: 'bundle', components: [] },
  }} />);

  expect(markup.match(/Not provided/g)).toHaveLength(4);
  expect(markup).toContain('Bundle or multipack');
  expect(markup).not.toContain('India only');
  expect(markup).not.toContain('MRP');
  expect(markup).not.toContain('Return window');
  expect(markup).not.toContain('Specifications');
});

test('shows the selected selling regions in the review preview', () => {
  const markup = renderToStaticMarkup(<CatalogListingPreview draft={{
    ...draft, delivery: { dispatchCountryCode: 'IN', scope: 'domestic_only', sellingStates: ['Uttar Pradesh', 'West Bengal'] },
  }} />);

  expect(markup).toContain('Selling regions');
  expect(markup).toContain('Uttar Pradesh, West Bengal');
});

test('approved preview waits for the approved snapshot instead of displaying draft fields', () => {
  const markup = renderToStaticMarkup(<CatalogListingPreview draft={draft} approved />);
  expect(markup).toContain('Preview approved listing');
  expect(markup).not.toContain(draft.title);
  expect(markup).not.toContain('Submitted revision');
});

test('renders variant prices and availability without private offer information', () => {
  const markup = renderToStaticMarkup(<CatalogListingPreview draft={{ ...draft, variantOffers: [
    { options: { color: 'Blue' }, sellingPricePaise: 5000, returnWindowDays: 7, stock: 0, sellerSku: 'private-blue-sku' },
    { options: { color: 'Red' }, sellingPricePaise: 7500, returnWindowDays: 14, stock: 2 },
  ] }} />);
  for (const value of ['Blue', 'Red', '₹50.00', '₹75.00', 'Out of stock', '14 days after delivery']) expect(markup).toContain(value);
  expect(markup).not.toContain('private-blue-sku');
});
