import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { it, expect } from 'vitest';
import { Queue } from './index';
import { Actions, Inspection } from './Review';
import VerificationFields, { declarationsFor } from '../AddProduct/VerificationFields';

const render = (child) => renderToStaticMarkup(<MemoryRouter>{child}</MemoryRouter>);
it('distinguishes an approved listing from a revoked approval', () => {
  const show = state => render(<Actions data={{ flag: { _id: 'case', status: 'resolved', outcome: 'approve' },
    tier: 'senior', seller: { ready: true }, blocks: [], ...state }} />);
  expect(show({ published: true })).toContain('No further action is needed');
  expect(show({ published: true })).toContain('Revoke approval');
  expect(show({ published: true, sellerPaused: true })).toContain('seller has paused');
  expect(show({ revoked: true })).toContain('Approval revoked');
  expect(show({ revoked: true })).not.toContain('Revoke approval');
});
const row = {
  _id: 'ab',
  title: 'Indigo notebook',
  source: 'notebook',
  revision: 2,
  tier: 'junior',
  severity: 'medium',
  status: 'awaiting_seller',
};

it('keeps queue controls labelled and cases navigable with setup warnings', () => {
  const html = render(<Queue data={{ items: [row] }} view="queue" params={new URLSearchParams()} />);
  expect(html).toContain('aria-label="Review queue"');
  expect(html).toContain('aria-label="Search cases"');
  expect(html).toContain('/admin/moderation/ab');
  expect(html).toContain('Information requested');
  expect(html).toContain('storage needs setup');
});

it('keeps the gallery, measurements and floor bound to the enabled option', () => {
  const form = {
    variantsEnabled: true,
    variantCombinations: [
      { id: 'red', active: false },
      { id: 'blue', values: { Colour: 'Blue' }, images: ['/one', '/two'] },
    ],
    verification: {
      rows: [
        { id: 'red' },
        { id: 'blue', alt: ['Front', 'Back'], floorPricePaise: 8900, itemMeasurements: { weightGrams: 125 } },
      ],
    },
  };
  const declarations = declarationsFor(form, []);
  expect(declarations.rows).toEqual([
    expect.objectContaining({
      id: 'blue',
      alt: ['Front', 'Back'],
      floor: 89,
      itemMeasurements: { weightGrams: 125 },
    }),
  ]);
  const html = render(<VerificationFields form={form} images={[]} />);
  expect(html).toContain('Dispatch PIN');
  expect(html).toContain('Destination PINs');
  expect(html).toContain('Private minimum price');
  expect(html).not.toContain('type="file"');
});

it('shows gallery order and private terms and escapes seller markup', () => {
  const product = {
    title: row.title,
    listingIdentity: { modelNumber: 'INK11', safetyWarning: 'Keep dry' },
    description: '<script>alert(1)</script>',
    category: ['Books and stationery'],
    specifications: [],
    searchKeywords: ['blue'],
    physical: {},
  };
  const listing = {
    photos: ['Blue cover', 'Page layout'].map((alt, i) => ({ alt, url: '/img' + i, variantId: 'blue' })),
    offers: [{ variantId: 'blue', sellerSku: 'NB1', sellingPricePaise: 12000, floorPricePaise: 8900, stock: 5 }],
  };
  const flag = { ...row, snapshot: { product, declarations: {}, compilation: { listing } } };
  const html = render(<Inspection data={{ flag, seller: { store: 'Books' }, history: [] }} />);
  expect(html).toContain('₹89.00');
  expect(html).toContain('NB1');
  expect(html).toContain('INK11');
  expect(html).toContain('Keep dry');
  expect(html.indexOf('Blue cover')).toBeLessThan(html.indexOf('Page layout'));
  expect(html).not.toContain('<script>');
  flag.snapshot.categoryRule = { fields: { model: 'Model identifier' } };
  flag.snapshot.originalCategories = ['Technology', 'Other'];
  flag.snapshot.product.category = ['Electronics'];
  flag.snapshot.product.catalogue = { department: 'Tech', category: 'Electronics',
    subcategory: 'Computer accessories', productType: 'Gaming mouse' };
  flag.snapshot.declarations.confirmElectronics = true;
  listing.offers[0].categoryDetails = { model: 'Wired M100' };
  const changed = render(<Inspection data={{ flag, seller: { store: 'Local' }, history: [] }} />);
  expect(changed).toContain('Technology / Other');
  expect(changed).toContain('Tech / Electronics / Computer accessories / Gaming mouse');
  expect(changed).toContain('Model identifier');
  expect(changed).toContain('Wired M100');
});
