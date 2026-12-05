import { expect, test } from 'vitest';
import { serializeVariantsForUpload } from './productFormUtils';

test('variant checkout receives exact IDs, prices and ordered gallery counts from the listing wizard', () => {
  const front = new Blob(['front']);
  const back = new Blob(['back']);
  const blue = new Blob(['blue']);
  const combos = [
    { id: 'red', price: '', stock: '2', active: true, values: { Color: 'Red' }, images: [{ file: back, alt: 'Red notebook back' }, { file: front, alt: 'Red notebook front' }] },
    { id: 'blue', price: '175', stock: '1', active: true, values: { Color: 'Blue' }, images: [{ file: blue, alt: 'Blue notebook cover' }] },
  ];
  const result = serializeVariantsForUpload(combos, { price: '150', compareAtPrice: '200', isFree: false });
  expect(result.listings.map(({ id, price, stock }) => ({ id, price, stock }))).toEqual([
    { id: 'red', price: 150, stock: 2 }, { id: 'blue', price: 175, stock: 1 },
  ]);
  expect(result.imageManifest).toEqual([
    { variantId: 'red', count: 2, altTexts: ['Red notebook back', 'Red notebook front'] },
    { variantId: 'blue', count: 1, altTexts: ['Blue notebook cover'] },
  ]);
  expect(result.files).toEqual([back, front, blue]);
  expect(serializeVariantsForUpload(combos, { isFree: true }).listings.map(listing => listing.price)).toEqual([0, 0]);
});
