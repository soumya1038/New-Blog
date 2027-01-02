// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CatalogueShowcase from './CatalogueShowcase';
import { buildCatalogue, formatInr } from './catalogueItems';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';

vi.mock('../context/AuthContext', async () => ({ AuthContext: (await import('react')).createContext({ user: null }) }));
vi.mock('../services/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const row = (n, extra = {}) => ({
  _id: String(n).padStart(24, '0'), title: 'Item ' + n, slug: 'item-' + n,
  type: 'physical', currency: 'INR', status: 'active', price: n * 100,
  physical: { stock: 5 }, category: ['Kitchen'], thumbnail: '/item-' + n + '.png', ...extra,
});
const latest = [row(1), row(3, { category: ['Technology'] }), row(2), row(5)];
const offer = row(1, { title: 'Ocean mug', price: 153.21, compareAtPrice: 235.50,
  selectedVariantId: 'Blue & white', dealVariantId: 'Blue & white', thumbnail: '/ocean.png' });
const bestseller = row(6, { stats: { sales: 20 } });
const option = (r, extra = {}) => ({
  variantId: r.selectedVariantId || '', title: r.title, price: r.price,
  compareAtPrice: r.compareAtPrice || null, images: [r.thumbnail],
  available: true, maximumQuantity: 5, ...extra,
});
const preview = (r, options = [option(r)]) => ({ data: { success: true, product: {
  _id: r._id, type: r.type, currency: 'INR', slug: r.slug, title: r.title,
  minimumOrderQuantity: 2, options,
} } });
const switchOption = value => act(async () => {
  const select = get('.ce-variant-select');
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
});
const sponsored = { label: 'Sponsored', placement: 'category_browse', slug: 'eligible',
  title: 'Sponsored kettle', pricePaise: 10555, variantId: 'M', thumbnail: '' };
const adResponse = (cards, extra = {}) => ({ ok: true, json: async () =>
  ({ simulation: true, billingEnabled: false, sponsored: cards, ...extra }) });
const key = p => p._id + (p.selectedVariantId ? '::' + p.selectedVariantId : '');
const plan = () => ({
  success: true, version: 1, products: [...latest, offer, bestseller],
  sections: [
    { id: 'new-arrivals', items: latest.map(key) },
    { id: 'latest-deals', items: [key(offer)] },
    { id: 'best-sellers', items: [key(bestseller)] },
    { id: 'under-500', items: latest.slice(0, 3).map(key) },
    { id: 'price-500-plus', items: [key(latest[3]), key(bestseller)] },
    { id: 'category:kitchen', name: 'Kitchen', items: [key(bestseller), key(latest[0])] },
    { id: 'category:technology', name: 'Technology', items: [key(latest[1])] },
  ],
  posters: [{ sectionId: 'new-arrivals', coverId: key(latest[2]) }],
  decks: [{ sectionId: 'under-500', items: [key(latest[1]), key(latest[0])] }],
});
let root, host, navigate;
function Page({ products }) {
  navigate = useNavigate();
  return <CatalogueShowcase products={products}/>;
}
const mount = async (products = latest, user = null) => act(async () => root.render(
  <React.StrictMode><AuthContext.Provider value={{ user }}>
    <MemoryRouter initialEntries={['/marketplace']}><Page products={products}/></MemoryRouter>
  </AuthContext.Provider></React.StrictMode>
));
const get = selector => host.querySelector(selector);
const all = selector => [...host.querySelectorAll(selector)];
const click = selector => act(async () => get(selector).click());
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', vi.fn(async () => adResponse([])));
  vi.stubGlobal('scrollTo', vi.fn());
  api.get.mockImplementation(async path => {
    if (path === '/marketplace/catalogue/sections') return { data: plan() };
    const r = latest.find(p => path === '/marketplace/catalogue/preview/' + p._id);
    return preview(r, r._id === offer._id ? [option(offer)] : [option(r)]);
  });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function featured(now = Date.now()) {
  const data = plan();
  data.featuredDealId = key(offer);
  data.sections.push({ id: 'season:new-year', name: 'New year essentials', coverId: key(latest[1]),
    startsAt: new Date(now - 1000).toISOString(), endsAt: new Date(now + 1000).toISOString(),
    items: [key(latest[1]), key(latest[2])] });
  return data;
}

it('opens the exact discounted variant from the feature and keeps seasonal membership separate', async () => {
  vi.useFakeTimers();
  api.get.mockResolvedValueOnce({ data: featured() });
  await mount();
  expect(get('.cs-featured-deal').textContent).toContain('Save ₹82.29');
  await click('.cs-featured-deal');
  expect(get('.cs-dialog-cta').getAttribute('href')).toBe('/marketplace/item-1?variant=Blue%20%26%20white');
  await act(async () => navigate(-1));
  expect(get('.cs-seasonal').textContent).toContain('New year essentials');
  await click('.cs-seasonal');
  expect(all('dialog .ce-card-title').filter(el => !el.closest('.ce-related'))
    .map(el => el.textContent).sort()).toEqual(['Item 2', 'Item 3']);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(get('.cs-seasonal')).toBeNull();
  expect(get('dialog[open]')).toBeNull();
  expect(get('.cs-featured-deal')).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();
});

it('does not promote references outside their sections, stale windows or malformed data', () => {
  const now = Date.now();
  const data = featured(now);
  data.featuredDealId = key(bestseller);
  const build = () => buildCatalogue(data, url => url, [], now);
  expect(build().featuredDeal).toBeFalsy();
  for (const override of [{ coverId: key(bestseller) }, { items: [key(latest[1]), key(latest[1])] },
    { endsAt: new Date(now).toISOString() }, { startsAt: new Date(now + 1).toISOString() },
    { name: 'https://invalid.test' }, { startsAt: 'bad' }]) {
    data.sections[data.sections.length - 1] = { ...featured(now).sections.at(-1), ...override };
    expect(build().seasonalCollection).toBeFalsy();
    expect(build().dealItems).toHaveLength(1);
  }
});

it('requests only bounded collections and one category auction, even on strict remount', async () => {
  await mount();
  expect(api.get.mock.calls.map(([path, { params }]) => [path, params])).toEqual([
    ['/marketplace/catalogue/sections', undefined],
  ]);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/api\/sponsored\/category$/),
    expect.objectContaining({ credentials: 'omit', body: '{"value":"Kitchen"}' }));
  expect(get('#csh-trending').textContent).toContain('Ocean mug');
  expect(get('#csh-best-sellers .csh-card-title').textContent).toBe('Item 6');
  expect(get('#csh-sponsored')).toBeNull();
  expect(host.textContent).not.toMatch(/Sample catalogue|Audio picks|illustrative/i);
});

it('keeps price, MRP, photo, and exact variant together when opening a deal', async () => {
  await mount();
  await click('.csh-deal-card');
  expect(get('.ce-detail-price').textContent).toBe('₹153.21');
  expect(get('.ce-detail-mrp').textContent).toContain('₹235.50');
  expect(get('.ce-detail-img').getAttribute('src')).toBe('/ocean.png');
  expect(get('.cs-dialog-cta').getAttribute('href')).toBe('/marketplace/item-1?variant=Blue%20%26%20white');
  await click('.ce-detail-save-btn');
  await click('dialog [aria-label="Saved products (1)"]');
  expect(get('dialog .ce-card-title').textContent).toBe('Ocean mug');
  await click('.ce-card-remove');
  expect(get('dialog').textContent).toContain('No saved products yet');
  await act(async () => navigate(-1));
  expect(get('.ce-detail-save-btn').getAttribute('aria-pressed')).toBe('false');
  expect(api.post).not.toHaveBeenCalled();
});

it('restores focus after a preview cancel and ignores a late response', async () => {
  await mount();
  const trigger = get('.csh-deal-card');
  trigger.focus();
  let resolve;
  api.get.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await click('.csh-deal-card');
  expect(document.activeElement).toBe(get('dialog [aria-label="Close"]'));
  expect(get('.cs-dialog-cta')).toBeNull();
  await act(async () => get('dialog').dispatchEvent(new Event('cancel', { cancelable: true })));
  await act(async () => resolve(preview(offer)));
  await vi.waitFor(() => expect(document.activeElement === trigger).toBe(true));
  expect(get('dialog[open]')).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
});

it('opens real collections, filters by department, and restores sorting after preview', async () => {
  await mount();
  await click('.cs-poster');
  const category = all('.ce-chip').find(b => b.textContent === 'Kitchen');
  await act(async () => category.click());
  const sort = get('dialog select');
  await act(async () => {
    sort.value = 'price-asc';
    sort.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const titles = () => all('dialog .ce-card-title').map(e => e.textContent);
  expect(titles()).toEqual(['Item 1', 'Item 2', 'Item 5']);
  api.get.mockResolvedValueOnce(preview(latest[0]));
  await click('.ce-card-media-btn');
  await click('.ce-detail-media-btn');
  expect(get('.ce-detail-media-btn').getAttribute('aria-pressed')).toBe('true');
  await act(async () => navigate(-1));
  expect(titles()).toEqual(['Item 1', 'Item 2', 'Item 5']);
  expect(get('dialog select').value).toBe('price-asc');
  api.get.mockResolvedValueOnce(preview(latest[0]));
  await act(async () => navigate(1));
  expect(get('.ce-detail-name').textContent).toBe('Item 1');
});

it('rechecks the exact option, minimum quantity and price before adding a catalogue pick', async () => {
  api.post.mockResolvedValue({ data: { success: true } });
  await mount(latest, { _id: 'buyer' });
  const current = preview(offer, [
    option(offer, { price: 175, available: false, maximumQuantity: 1 }),
    option(offer, { variantId: 'red + gold', title: 'Red mug', price: 119.25, images: ['/red.png'], compareAtPrice: null }),
  ]);
  api.get.mockResolvedValueOnce(current);
  await click('.csh-deal-card');
  expect(api.get).toHaveBeenCalledTimes(2);
  expect(get('.ce-detail-price').textContent).toBe('₹175');
  expect(get('.ce-add-cart-btn')).toBeNull();
  await switchOption('red + gold');
  expect(get('.ce-detail-price').textContent).toBe('₹119.25');
  expect(get('.ce-detail-mrp')).toBeNull();
  expect(get('.ce-detail-img').getAttribute('src')).toBe('/red.png');
  expect(get('.cs-dialog-cta').getAttribute('href')).toBe('/marketplace/item-1?variant=red%20%2B%20gold');
  api.post.mockRejectedValueOnce({ response: { status: 409, data: { code: 'QUOTE_CHANGED' } } });
  await click('.ce-add-cart-btn');
  expect(get('.ce-add-cart-btn').disabled).toBe(true);
  api.get.mockResolvedValueOnce(current);
  await click('.ce-inline-btn');
  expect(get('.ce-variant-select').value).toBe('red + gold');
  const button = get('.ce-add-cart-btn');
  await act(async () => { button.click(); button.click(); });
  const adds = api.post.mock.calls.filter(([url]) => url === '/marketplace/cart/selection');
  expect(adds).toHaveLength(2);
  expect(adds[1][1]).toEqual({ items: [{ productId: offer._id, variantId: 'red + gold', qty: 2, expectedUnitPricePaise: 11925 }] });
});

it('never substitutes another option after removal or a failed read', async () => {
  await mount();
  api.get.mockRejectedValueOnce({ response: { status: 404 } });
  await click('.csh-deal-card');
  expect(get('.ce-detail-price, .cs-dialog-cta, .ce-add-cart-btn')).toBeNull();
  api.get.mockResolvedValueOnce(preview(offer, [option(offer, { variantId: 'new' })]));
  await click('.ce-inline-btn');
  expect(get('.ce-detail-price, .cs-dialog-cta, .ce-add-cart-btn')).toBeNull();
  await switchOption('new');
  expect(get('.cs-dialog-cta').getAttribute('href')).toBe('/marketplace/item-1?variant=new');
  expect(get('.ce-add-cart-btn')).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
});

it('preserves the advertised price boundary, rejects invalid rows and counts only positive sales', () => {
  const invalid = [{ price: -1 }, { price: 0.001 }, { price: Infinity }, { currency: 'USD' },
    { slug: '../admin' }, { status: 'paused' }, { _id: 'bad' }, { isFree: true },
    { selectedVariantId: ' bad' }, { selectedVariantId: 'blue', dealVariantId: 'green' },
    { variantListings: [{ id: 'missing-selection' }] }];
  const payload = plan();
  const bad = invalid.map((x, i) => row(i+10, x));
  payload.products.push(...bad);
  payload.sections[0].items.push(...bad.map(key));
  payload.sections[1].items.push(key(offer), key(row(1)));
  payload.sections[2].items.push(key(row(2)));
  payload.sections[3].items.push(key(latest[3]));
  const data = buildCatalogue(payload);
  expect(data.latestItems).toHaveLength(4);
  expect(data.dealItems).toHaveLength(1);
  expect(data.bestSellerItems).toHaveLength(1);
  expect(data.collectionsById.get('under-500').items.every(p => p.price < 500)).toBe(true);
  expect(formatInr(1062.21)).toBe('₹1,062.21');
});

it('honours server order, ignores conflicting duplicate rows and rejects out-of-section tiles', () => {
  const payload = plan();
  payload.products.push({ ...offer, price: 101 }, row(75));
  payload.decks[0].items.push(key(bestseller));
  const data = buildCatalogue(payload);
  expect(data.dealItems.map(p => p.price)).toEqual([offer.price]);
  expect(data.categories[0].items.map(p => p.id)).toEqual([key(bestseller), key(latest[0])]);
  expect(data.posters[0].coverItem.id).toBe(key(latest[2]));
  expect(data.deckGroups[0].items.map(p => p.id)).toEqual([key(latest[1]), key(latest[0])]);
  expect(data.itemsById.has(key(row(75)))).toBe(false);
});

it('never fills an empty snapshot with old listings or passes it to ads', async () => {
  api.get.mockResolvedValue({ data: { ...plan(), products: [], sections: [] } });
  await mount();
  expect(get('.cs-root')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  expect(buildCatalogue({ ...plan(), version: 999 }, undefined, latest).dealItems).toEqual([]);
});

it('does not revive placeholders or advertise when optional reads fail', async () => {
  api.get.mockRejectedValue(Error('unavailable'));
  await mount([row(1, { category: ['Other'], thumbnail: 'javascript:bad' })]);
  expect(get('.cs-poster')).toBeTruthy();
  expect(get('.cs-poster img, #csh-sponsored, #csh-trending, #csh-best-sellers')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  await mount([]);
  expect(get('.cs-root')).toBeNull();
});

it('switches ad context with category, never treats a paying response as a preview', async () => {
  fetch.mockResolvedValueOnce(adResponse([sponsored])).mockResolvedValueOnce(adResponse([sponsored], { billingEnabled: true }));
  await mount();
  expect(get('#csh-sponsored a[rel=sponsored]').getAttribute('href')).toBe('/marketplace/eligible?variant=M');
  expect(get('#csh-trending').textContent).not.toContain(sponsored.title);
  const tab = all('.csh-segment').find(el => el.textContent === 'Technology');
  await act(async () => tab.click());
  expect(JSON.parse(fetch.mock.calls.at(-1)[1].body)).toEqual({ value: 'Technology' });
  expect(get('#csh-sponsored, a[href="#csh-sponsored"]')).toBeNull();
});

it('caps distinct sponsors in rank order and drops a malformed variant on category change', async () => {
  fetch.mockResolvedValueOnce(adResponse([sponsored, sponsored,
    ...['two', 'three', 'four'].map(slug => ({ ...sponsored, slug }))]))
    .mockResolvedValueOnce(adResponse([{ ...sponsored, variantId: ' M' }]));
  await mount();
  expect(all('#csh-sponsored a[rel=sponsored]').map(el => el.getAttribute('href')))
    .toEqual(['eligible', 'two', 'three'].map(slug => '/marketplace/' + slug + '?variant=M'));
  await act(async () => all('.csh-segment').find(el => el.textContent === 'Technology').click());
  expect(get('#csh-sponsored')).toBeNull();
});

it('uses only the authenticated test preview and records no click during browsing', async () => {
  api.post.mockResolvedValue({ data: await adResponse([sponsored]).json() });
  await mount(latest, { _id: 'buyer' });
  expect(api.post.mock.calls).toEqual([['/lekhorin/preview/category', { value: 'Kitchen' },
    { signal: expect.any(AbortSignal) }]]);
  expect(fetch).not.toHaveBeenCalled();
  expect(get('#csh-sponsored').textContent).toContain('₹105.55');
});
