import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { restoreListingEdits, buildEdit } from './listingForm';
import { hasFrozenReviewDetails, ListingPreview } from './ListingPreview';
import { listingDiagnostic } from './listingGuidance';
import { RecoveryPanel } from './RecoveryPanel';
import { Facts } from './ListingFields';

const clone = value => JSON.parse(JSON.stringify(value));
const offer = (id, packQuantity, price, stock) => ({
  id, variantId: id, offerId: 'offer-' + id, key: 'pack-' + packQuantity, options: { packQuantity },
  sellerSku: 'BOOKMARK-' + packQuantity, sellingPrice: price, stock, mrp: '', floorPrice: '',
  returnWindowDays: '7', itemMeasurements: { lengthMm: '150', widthMm: '24' }, packageMeasurements: {},
});
const photo = (photoId, variantKey, alt) => ({ photoId, variantKeys: [variantKey], alt });
const baseForm = () => ({
  facts: { description: 'Base botanical description', imported: 'true', depth: '1' },
  axes: ['packQuantity'],
  offers: [offer('one', '1', '119.90', '0'), offer('five', '5', '289.55', '5')],
  origin: { countryCode: 'IN', importedStock: 'true' },
  delivery: { scope: 'domestic_only', dispatchCountryCode: 'IN', method: '', dispatchPincode: '', destinationPincodes: '' },
  packageKind: 'single', tags: 'bookmark',
  photos: [photo('a', 'pack-1', 'First'), photo('b', 'pack-1', 'Second'), photo('c', 'pack-5', 'Third')],
  galleries: [{ variantKey: 'pack-1', photoIds: ['a', 'b'] }, { variantKey: 'pack-5', photoIds: ['c'] }],
});
const states = () => { const base = baseForm(); return [base, clone(base), clone(base)]; };
const reconcile = (base, device, server, choices) => {
  const result = restoreListingEdits({ form: device, baseline: base }, server, choices);
  return result?.form ? result : { form: result, conflicts: [] };
};

describe('three-way bookmark recovery', () => {
  it('keeps the device price and authoritative stock across distinct Offers', () => {
    const [base, device, server] = states();
    device.offers[0].sellingPrice = '129.90';
    server.offers[1].stock = '8';
    server.offers.reverse();
    const recovered = reconcile(base, device, server);
    const byId = Object.fromEntries(recovered.form.offers.map(row => [row.id, row]));
    expect(byId.five.stock).toBe('8');
    expect(byId.one.sellingPrice).toBe('129.90');
    const patch = buildEdit(recovered.form, server, { schema: { axes: [{ key: 'packQuantity', type: 'number' }] }, claims: [] });
    expect(patch.variantOffers.map(row => [row.options.packQuantity, row.sellingPricePaise, row.stock])).toEqual([
      [5, 28955, 8], [1, 12990, 0],
    ]);
  });

  it('reconciles fields and individual nested measurements on the same Offer', () => {
    const [base, device, server] = states();
    device.offers[0].itemMeasurements.widthMm = '27';
    device.offers[0].sellingPrice = '129.90';
    server.offers[0].itemMeasurements.lengthMm = '156';
    server.offers[0].stock = '9';
    const result = reconcile(base, device, server);
    expect(result.conflicts).toEqual([]);
    expect(result.form.offers[0]).toMatchObject({
      sellingPrice: '129.90', stock: '9', itemMeasurements: { lengthMm: '156', widthMm: '27' },
    });
  });

  it('requires choices for overlapping values, but normalizes equivalent decimal inputs', () => {
    const [base, device, server] = states();
    device.facts.description = 'Device text';
    server.facts.description = 'Server text';
    device.offers[0].sellingPrice = '150';
    server.offers[0].sellingPrice = '150.00';
    const result = reconcile(base, device, server);
    expect(result.form.facts.description).toBe('Server text');
    expect(result.conflicts).toHaveLength(1);
    const [conflict] = result.conflicts;
    expect(conflict).toMatchObject({ local: 'Device text', server: 'Server text', base: 'Base botanical description' });
    expect(reconcile(base, device, server, { [conflict.id]: 'local' }).form.facts.description).toBe('Device text');
    expect(reconcile(base, device, server, { [conflict.id]: 'server' }).form.facts.description).toBe('Server text');
  });

  it('preserves false, zero, explicit withdrawals and unrelated server fields', () => {
    const [base, device, server] = states();
    device.facts.imported = 'false';
    device.facts.depth = '0';
    device.facts.description = '';
    server.tags = 'new server tag';
    const result = reconcile(base, device, server);
    expect(result.form.facts).toEqual({ description: '', imported: 'false', depth: '0' });
    expect(result.form.tags).toBe('new server tag');
  });

  it('keeps distinct new variants and detects conflicting additions of the same combination', () => {
    const [base, device, server] = states();
    device.offers.push(offer('local-new', '2', '50', '1'));
    server.offers.push(offer('server-new', '4', '80', '2'));
    const distinct = reconcile(base, device, server);
    expect(distinct.conflicts).toEqual([]);
    expect(distinct.form.offers.map(row => row.id)).toEqual(expect.arrayContaining(['local-new', 'server-new']));
    server.offers[2] = offer('server-new', '2', '80', '2');
    const collision = reconcile(base, device, server);
    expect(collision.conflicts).toHaveLength(1);
    expect(collision.form.offers.filter(row => row.options.packQuantity === '2')).toHaveLength(1);
  });

  it('requires a decision when a modified Offer was removed and never silently re-adds it', () => {
    const [base, device, server] = states();
    device.offers[1].stock = '7';
    server.offers.pop();
    const result = reconcile(base, device, server);
    expect(result.form.offers.map(row => row.id)).toEqual(['one']);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]).toMatchObject({ local: { id: 'five', stock: '7' } });
  });

  it('keeps a variant-scoped answer recoverable when the server removed its Offer', () => {
    const [base, device, server] = states();
    base.facts['five:care'] = 'Keep dry';
    device.facts['five:care'] = 'Wipe gently';
    server.facts['five:care'] = 'Keep dry';
    server.offers.pop();
    const result = reconcile(base, device, server);
    expect(result.form.offers.map(row => row.id)).toEqual(['one']);
    expect(result.form.facts['five:care']).toBe('Keep dry');
    expect(result.conflicts).toHaveLength(1);
    const resolved = reconcile(base, device, server, { [result.conflicts[0].id]: 'local' });
    expect(resolved.form.offers.map(row => row.id)).toEqual(['one', 'five']);
    expect(resolved.form.facts['five:care']).toBe('Wipe gently');
  });

  it('requires a decision for a local removal and a remote modification', () => {
    const [base, device, server] = states();
    device.offers.pop();
    server.offers[1].stock = '9';
    const result = reconcile(base, device, server);
    expect(result.form.offers[1].stock).toBe('9');
    expect(result.conflicts).toHaveLength(1);
  });

  it('requires a decision before applying device terms to a replacement Offer', () => {
    const [base, device, server] = states();
    device.offers[0].sellingPrice = '129.90';
    server.offers[0].offerId = 'replacement-offer';
    const result = reconcile(base, device, server);
    expect(result.conflicts).toHaveLength(1);
    expect(result.form.offers[0]).toMatchObject({ offerId: 'replacement-offer', sellingPrice: '119.90' });
    const selected = reconcile(base, device, server, { [result.conflicts[0].id]: 'local' });
    expect(selected.form.offers[0]).toMatchObject({ offerId: 'replacement-offer', sellingPrice: '129.90' });
  });

  it('keeps an Offer removal and its competing variant answers in one decision', () => {
    const [base, device, server] = states();
    base.facts['five:care'] = 'Keep dry';
    device.facts['five:care'] = 'Wipe gently';
    server.facts['five:care'] = 'Air dry';
    server.offers.pop();
    const result = reconcile(base, device, server);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0].local).toMatchObject({ facts: { 'five:care': 'Wipe gently' } });
    expect(result.form.facts['five:care']).toBe('Air dry');
  });

  it('uses comparison for an incomplete historical base even at the same revision', () => {
    const [base, device, server] = states();
    delete base.galleries;
    device.facts.description = 'Old device text';
    const result = reconcile(base, device, server);
    expect(result.conflicts).toHaveLength(1);
    expect(result.form).toEqual(server);
  });

  it('supersedes the latest saved claim when the seller chooses the device value', () => {
    const [base, device, server] = states();
    device.facts.description = 'Device answer';
    server.facts.description = 'New server answer';
    const { conflicts: [conflict] } = reconcile(base, device, server);
    const { form } = reconcile(base, device, server, { [conflict.id]: 'local' });
    const edit = buildEdit(form, server, {
      schema: { fields: [{ key: 'description', type: 'text' }] },
      claims: [
        { field: 'description', source: 'seller_confirmed', value: 'Earlier claim', id: 'old-claim' },
        { field: 'description', source: 'seller_confirmed', value: 'New server answer', id: 'new-claim', supersedes: 'old-claim' },
      ],
    });
    expect(edit).toEqual({ claims: [{ field: 'description', value: 'Device answer', supersedes: 'new-claim' }] });
  });

  it('keeps an updated cover with an independent photo alt edit and flags competing order edits', () => {
    const [base, device, server] = states();
    device.photos[2].alt = 'New alternate text';
    server.galleries[0].photoIds.reverse();
    const result = reconcile(base, device, server);
    expect(result.form.galleries[0].photoIds).toEqual(['b', 'a']);
    expect(result.form.photos.find(row => row.photoId === 'c').alt).toBe('New alternate text');
    device.galleries[0].photoIds = ['a'];
    device.photos.splice(1, 1);
    const conflict = reconcile(base, device, server);
    expect(conflict.conflicts.length).toBeGreaterThan(0);
    expect(conflict.form.galleries[0].photoIds).toEqual(['b', 'a']);
  });

  it('preserves competing photo membership and a local alt edit after another server revision', () => {
    const [base, device, server] = states();
    device.photos[0].alt = 'Device alternate text';
    server.photos[0].variantKeys = ['pack-5'];
    server.galleries = [{ variantKey: 'pack-1', photoIds: ['b'] }, { variantKey: 'pack-5', photoIds: ['c', 'a'] }];
    const first = reconcile(base, device, server);
    expect(first.form.photos[0]).toMatchObject({ variantKeys: ['pack-5'], alt: 'Device alternate text' });
    const nextServer = clone(server);
    nextServer.photos[0].alt = 'Later server alternate text';
    nextServer.offers[1].stock = '12';
    const second = reconcile(server, first.form, nextServer);
    expect(second.conflicts).toHaveLength(1);
    expect(second.form.photos[0].alt).toBe('Later server alternate text');
    expect(second.form.offers[1].stock).toBe('12');
  });

  it('preserves independent cover changes when gallery membership is stable', () => {
    const [base, device, server] = states();
    for (const form of [base, device, server]) {
      form.photos.push(photo('d', 'pack-5', 'Fourth'));
      form.galleries[1].photoIds.push('d');
    }
    device.galleries[0].photoIds.reverse();
    server.galleries[1].photoIds.reverse();
    const result = reconcile(base, device, server);
    expect(result.conflicts).toEqual([]);
    expect(result.form.galleries.map(row => row.photoIds)).toEqual([['b', 'a'], ['d', 'c']]);
  });

  it('retains unrelated Offer values when resolving linked variant and gallery changes', () => {
    const [base, device, server] = states();
    device.photos.push(photo('d', 'pack-5', 'New five-pack photo'));
    device.galleries[1].photoIds.push('d');
    server.offers.pop();
    server.offers[0].stock = '3';
    server.offers.push(offer('server-new', '7', '75', '2'));
    server.photos.pop();
    server.photos[0].alt = 'Server alternate text';
    server.galleries.pop();
    const first = reconcile(base, device, server);
    const gallery = first.conflicts.find(row => row.path[0] === 'gallery');
    const choices = { [gallery.id]: 'local' };
    const second = reconcile(base, device, server, choices);
    const structural = second.conflicts.find(row => row.path[0] === 'offerConfiguration');
    const resolved = reconcile(base, device, server, { ...choices, [structural.id]: 'local' });
    expect(resolved.form.offers.find(row => row.id === 'one').stock).toBe('3');
    expect(resolved.form.offers.map(row => row.id)).toEqual(expect.arrayContaining(['five', 'server-new']));
    expect(resolved.form.photos.map(row => row.photoId)).toContain('d');
    expect(resolved.form.photos[0].alt).toBe('Server alternate text');
  });

  it('does not mutate the current server facts during a structural rebase', () => {
    const [base, device, server] = states();
    for (const form of [base, device, server]) form.facts['five:care'] = 'Keep dry';
    device.axes = [];
    device.offers = [device.offers[0]];
    const serverBefore = clone(server);
    const result = reconcile(base, device, server);
    expect(result.form.axes).toEqual([]);
    expect(result.form.facts['five:care']).toBe('Keep dry');
    expect(server).toEqual(serverBefore);
  });

  it('keeps the current server form for an old device record until values are explicitly chosen', () => {
    const [, device, server] = states();
    device.facts.description = 'Old device text';
    server.offers[0].stock = '12';
    const result = reconcile(undefined, device, server);
    expect(result.form.facts.description).toBe(server.facts.description);
    expect(result.form.offers[0].stock).toBe('12');
    expect(result.conflicts.length).toBeGreaterThan(0);
  });
});

const measurements = { lengthMm: 150, widthMm: 24, heightMm: 2, weightGrams: 12 };
const reviewOffer = (id, sku, quantity, price, days) => ({
  offerId: id, variantId: id, key: 'pack-' + quantity, options: { packQuantity: quantity }, sellerSku: sku,
  sellingPricePaise: price, stock: 0, returnWindowDays: days, mrpPaise: price + 1000, floorPricePaise: price - 1000,
  itemMeasurements: measurements, packageMeasurements: measurements, currency: 'INR',
});
const frozen = {
  resolvedFacts: [{ field: 'title', value: 'Frozen botanical bookmark' }],
  snapshot: { listing: {
    offers: [reviewOffer('one', 'SKU-ONE', 1, 12990, 7), reviewOffer('five', 'SKU-FIVE', 5, 28955, 14)],
    photos: [
      { photoId: 'other-one', alt: 'Single reverse', variantKeys: ['pack-1'] },
      { photoId: 'front-five', alt: 'Five cover', variantKeys: ['pack-5'] },
      { photoId: 'front-one', alt: 'Single cover', variantKeys: ['pack-1'] },
      { photoId: 'other-five', alt: 'Five reverse', variantKeys: ['pack-5'] },
    ],
    variantGalleries: [
      { variantKey: 'pack-1', photoIds: ['front-one', 'other-one'] },
      { variantKey: 'pack-5', photoIds: ['front-five', 'other-five'] },
    ],
    origin: { countryCode: 'IN', importedStock: false },
    packageContents: { kind: 'single' },
    delivery: { dispatchCountryCode: 'IN', scope: 'domestic_only' },
  } },
};

it('renders competing values and keeps the recover action disabled until the seller chooses', () => {
  const [baseline, form, latest] = states();
  form.facts.description = 'Device version';
  latest.facts.description = 'Authoritative version';
  const record = { baseline, form };
  const result = reconcile(baseline, form, latest);
  const markup = renderToStaticMarkup(<RecoveryPanel record={record} latest={latest} result={result}
    schema={{ fields: [{ key: 'description', label: 'Description' }] }} />);
  expect(markup).toContain('Original value');
  expect(markup).toContain('Base botanical description');
  expect(markup).toContain('Device version');
  expect(markup).toContain('Authoritative version');
  expect(markup).toContain('aria-describedby="apie-recovery-0-server-value"');
  expect(markup).toMatch(/disabled=""[^>]*>Apply edits to form/);
});

describe('frozen admin Offer review', () => {
  it('renders each submitted cover, photo order and commercial terms with its own Offer', () => {
    const markup = renderToStaticMarkup(<ListingPreview compilation={frozen} showReviewTerms photoPath={id => id} />);
    const [, single, five] = markup.split('<section');
    expect(single).toContain('SKU-ONE');
    expect(single).toContain('7 days');
    expect(single).toContain('Cover photo');
    expect(single).toContain('Single cover');
    expect(single.indexOf('Single cover')).toBeLessThan(single.indexOf('Single reverse'));
    expect(single).not.toContain('Five cover');
    expect(five).toContain('14 days');
    expect(five).toContain('SKU-FIVE');
    expect(five).toContain('Private floor price');
    expect(five).toContain('India only');
    expect(five.indexOf('Five cover')).toBeLessThan(five.indexOf('Five reverse'));
    expect(five).not.toContain('Single cover');
  });

  it('renders an unavailable message when frozen gallery information cannot be established', () => {
    const damaged = clone(frozen);
    damaged.snapshot.listing.variantGalleries[0].photoIds = ['not-in-snapshot'];
    const markup = renderToStaticMarkup(<ListingPreview compilation={damaged} showReviewTerms photoPath={id => id} />);
    expect(markup).toContain('Submitted gallery unavailable');
    expect(hasFrozenReviewDetails(damaged)).toBe(false);
    expect(hasFrozenReviewDetails(frozen)).toBe(true);
  });

  it('reads historical gallery membership from the submitted photos in order', () => {
    const historical = clone(frozen);
    delete historical.snapshot.listing.variantGalleries;
    expect(hasFrozenReviewDetails(historical)).toBe(true);
    const [, single] = renderToStaticMarkup(<ListingPreview compilation={historical} showReviewTerms photoPath={id => id} />).split('<section');
    expect(single.indexOf('Single reverse')).toBeLessThan(single.indexOf('Single cover'));
  });
});

describe('pinned Description guidance', () => {
  it.each([50, 60])('shows the pinned %i-character minimum and links it to the textarea', minimum => {
    const schema = { fields: [{ key: 'description', type: 'text', label: 'Description', scope: 'product',
      required: true, minLength: minimum, maxLength: 6000 }] };
    const form = { facts: { description: 'a'.repeat(49) }, offers: [], tags: '' };
    const markup = renderToStaticMarkup(<Facts schema={schema} form={form} set={() => {}} mode="all"
      compilation={{ questions: [], applicability: [] }} errors={{ description: 'Enter a value that meets the field rules.' }} />);
    expect(markup).toContain('Minimum ' + minimum + ' characters');
    expect(markup).toContain('aria-describedby="apie-edit-description-error apie-edit-description-hint"');
  });

  it('explains the saved 49-character value and respects trimming, multiline values and other blockers', () => {
    const schema = { fields: [{ key: 'description', type: 'text', scope: 'product', minLength: 50, maxLength: 6000 }] };
    const diagnostic = { field: 'description', code: 'INVALID_VALUE', explanation: 'Use a valid description.' };
    expect(listingDiagnostic(diagnostic, schema, { description: '  ' + 'a'.repeat(49) + ' ' })).toBe(
      'Enter at least 50 characters. The saved value has 49.');
    expect(listingDiagnostic(diagnostic, schema, { description: 'a'.repeat(25) + '\n' + 'b'.repeat(24) })).toBe(diagnostic.explanation);
    expect(listingDiagnostic({ ...diagnostic, code: 'PLACEHOLDER' }, schema, { description: 'TBD' })).toBe(diagnostic.explanation);
  });
});
