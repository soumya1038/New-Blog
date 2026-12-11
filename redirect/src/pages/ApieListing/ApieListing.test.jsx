import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildEdit, listingForm, newOffer, paise, restoreListingEdits } from './listingForm';
import { Facts } from './ListingFields';
import { ListingPreview } from './ListingPreview';

const schema = {
  fields: [{ key: 'title', label: 'Title', scope: 'product', type: 'text', required: true },
    { key: 'detail', label: 'Conditional detail', scope: 'product', type: 'text', required: true, condition: { field: 'title' } },
    { key: 'imported', label: 'Imported', scope: 'product', type: 'boolean', required: false }],
  axes: [{ key: 'packQuantity', label: 'Pack quantity', type: 'number' }],
};
const limits = { minReturnWindowDays: 7 };
const draft = { schema, listing: { photos: [], offers: [] }, claims: [
  { id: 'earlier', field: 'title', value: 'Earlier claim', source: 'seller_confirmed' },
  { id: 'current', field: 'title', value: 'Handmade bookmark', supersedes: 'earlier', source: 'seller_confirmed' },
] };

describe('bookmark listing editor', () => {
  it('sends only changed claims and preserves typed false', () => {
    const current = listingForm(draft, limits);
    const body = buildEdit({ ...current, facts: { ...current.facts, title: 'Blue Bookmark', imported: 'false' } }, current, draft);
    expect(body).toEqual({ claims: [
      { field: 'title', value: 'Blue Bookmark', supersedes: 'current' }, { field: 'imported', value: false },
    ] });
  });

  it('keeps only chosen variant rows and uses exact integer paise and stock', () => {
    const current = listingForm(draft, limits);
    const row = (quantity, sku) => ({ ...newOffer(7, sku), options: { packQuantity: String(quantity) },
      sellerSku: sku, stock: '0', sellingPrice: '129.09' });
    const body = buildEdit({ ...current, axes: ['packQuantity'], offers: [row(1, 'ONE'), row(5, 'FIVE')] }, current, draft);
    expect(body.variantAxes).toEqual([{ key: 'packQuantity', values: [1, 5] }]);
    expect(body.variantOffers.map(offer => [offer.options.packQuantity, offer.sellingPricePaise, offer.stock]))
      .toEqual([[1, 12909, 0], [5, 12909, 0]]);
    expect(() => paise('2.119', 'sellingPrice')).toThrow('up to two decimal places');
  });

  it('shows server unresolved and inapplicable states while retaining the same form values', () => {
    const form = listingForm(draft, limits);
    const reason = 'Confirm this required detail.';
    const render = (mode, state) => renderToStaticMarkup(<Facts schema={schema} form={form} set={() => {}}
      compilation={{ questions: [{ field: 'title' }, { field: 'detail' }],
        applicability: [{ field: 'detail', state }] }} mode={mode} errors={{ detail: reason }} />);
    const guided = render('guided', 'unresolved');
    expect(guided).toContain('Handmade bookmark');
    expect(guided).toContain('Answer Title and validate');
    expect(guided).toContain('disabled=""');
    expect(render('all', 'applicable')).toContain(reason);
    expect(render('all', 'not_applicable')).toContain('Not applicable to the saved answers');
    expect(render('guided', 'not_applicable')).not.toContain('Conditional detail');
  });

  it('resolves a changed fact explicitly over a newer form and keeps unrelated values', () => {
    const baseline = listingForm(draft, limits);
    const form = { ...baseline, facts: { ...baseline.facts, title: 'Device title' } };
    const latest = { ...baseline, facts: { title: 'Server title', imported: 'false' }, tags: 'server tag' };
    const recovery = restoreListingEdits({ form, baseline }, latest);
    expect(recovery.form).toEqual(latest);
    expect(recovery.conflicts).toHaveLength(1);
    expect(restoreListingEdits({ form, baseline }, latest, { [recovery.conflicts[0].id]: 'local' }).form).toEqual({
      ...latest, facts: { title: 'Device title', imported: 'false' },
    });
    expect(latest.facts.title).toBe('Server title');
  });

  it('renders private preview without internal commercial or evidence fields', () => {
    const result = renderToStaticMarkup(<ListingPreview approved={{
      facts: [{ field: 'title', value: 'Private bookmark' }],
      offers: [{ listingId: 'LKL-PRIVATE', options: { packQuantity: 5 }, sellerSku: 'private-sku',
        sellingPricePaise: 12345, floorPricePaise: 6000, stock: 10, returnWindowDays: 7 }],
    }} />);
    expect(result).toContain('Private bookmark');
    expect(result).toContain('₹123.45');
    expect(result).toContain('LKL-PRIVATE');
    expect(result).toContain('Pack Quantity: 5');
    expect(result).not.toContain('private-sku');
  });
});
