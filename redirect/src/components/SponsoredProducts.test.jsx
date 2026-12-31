// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BrowseSponsored, SponsoredProducts, useSponsored } from './SponsoredProducts';
import Marketplace from '../pages/Marketplace';
import ProductDetail from '../pages/ProductDetail';
import api from '../services/api';

vi.mock('../context/AuthContext', async () => ({ AuthContext: (await import('react')).createContext({ user: null }) }));
vi.mock('../services/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../utils/apiCache', () => ({ apiCache: { isFresh: () => false, getStale: () => null,
  fetch: (_key, load) => load() } }));
vi.mock('./ProductCard', () => ({ default: ({ product }) => <span data-organic={product.slug}>{product.title}</span> }));
vi.mock('./CartDrawer', () => ({ default: () => null }));
vi.mock('./FrequentlyBoughtTogether', () => ({ default: () => null }));
vi.mock('./ProductPriceHistory', () => ({ default: () => null }));
vi.mock('./CatalogPilotLink', () => ({ useCatalogPilotAvailability: () => 'unavailable' }));

const slot = { slug: 'item-2', label: 'Sponsored', title: 'Blue mug', pricePaise: 10125,
  variantId: 'Blue & white', thumbnail: '', placement: 'search' };
const product = { _id: 'a'.repeat(24), type: 'physical', title: 'Mug', category: ['Kitchen'], slug: 'mug',
  price: 90, currency: 'INR', images: [], physical: { stock: 10 }, sellerId: { _id: 'seller', username: 'shop' } };
const organic = [product, { ...product, _id: 'b'.repeat(24), title: 'Second', slug: 'second' }];
const response = (sponsored, extra) => ({ ok: true, json: async () =>
  ({ simulation: true, billingEnabled: false, sponsored, ...extra }) });
const links = () => [...document.querySelectorAll('a[rel=sponsored]')];
let root, router;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', vi.fn(async () => response([slot])));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  window.scrollTo = vi.fn();
  api.get.mockImplementation(async path => ({ data: path === '/marketplace/mug'
    ? { product, related: [organic[1]], reviews: [] } : { products: organic, total: 2 } }));
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  router?.dispose();
  router = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
const mount = async entry => {
  router = createMemoryRouter([
    { path: '/marketplace', element: <Marketplace/> },
    { path: '/marketplace/:slug', element: <ProductDetail/> },
  ], { initialEntries: [entry] });
  await act(async () => root.render(<RouterProvider router={router}/>));
};
const browse = async (search, filters = {}, ready = true) => {
  await act(async () => root.render(<MemoryRouter><BrowseSponsored
    filters={{ search, ...filters }} input={search} ready={ready}/></MemoryRouter>));
};

it('keeps paid links outside the organic grid and navigates to the exact approved variant', async () => {
  await mount('/marketplace?q=mug');
  expect(links()).toHaveLength(1);
  const [link] = links();
  expect(link.textContent).toContain('Sponsored');
  expect(link.textContent).toContain('₹101.25');
  expect(link.getAttribute('href')).toBe('/marketplace/item-2?variant=Blue+%26+white');
  expect(link.closest('.lekhon-market-grid')).toBeNull();
  expect([...document.querySelectorAll('[data-organic]')].map(n => n.dataset.organic)).toEqual(['mug', 'second']);
  expect(document.body.textContent).toContain('2 products found');
  link.focus();
  expect(document.activeElement).toBe(link);
  expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/api\/sponsored\/search$/),
    expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer', body: '{"value":"mug"}' }));
});

it('loads a category through the organic category filter and clears the shelf with the filter', async () => {
  fetch.mockResolvedValue(response([{ ...slot, placement: 'category_browse' }]));
  await mount('/marketplace?category=Kitchen');
  expect(api.get).toHaveBeenCalledWith('/marketplace', expect.objectContaining({
    params: expect.objectContaining({ category: 'Kitchen' }),
  }));
  expect(links()).toHaveLength(1);
  await act(async () => document.querySelector('.sp-category button').click());
  expect(links()).toHaveLength(0);
  expect(router.state.location.search).toBe('');
});

it('uses one product request for the top banner and separate sponsored related products', async () => {
  fetch.mockResolvedValue(response([{ ...slot, placement: 'pdp_banner' },
    { ...slot, placement: 'pdp_related', slug: 'third' }]));
  await mount('/marketplace/mug');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][1].body).toBe(JSON.stringify({ value: product._id }));
  expect(links()).toHaveLength(2);
  expect(document.querySelector('.sp-banner a').textContent).toContain('Sponsored');
  expect(document.body.textContent).toContain('More in this category');
  expect(document.querySelector('a[href="/marketplace?category=Kitchen"]')).toBeTruthy();
});

it('ignores late responses from the previous search and removes cards on failure', async () => {
  let finish;
  fetch.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await browse('old');
  await browse('mug');
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => finish(response([{ ...slot, title: 'Old result' }])));
  expect(links()[0].textContent).toContain('Blue mug');
  fetch.mockRejectedValueOnce(new Error('offline'));
  await browse('different');
  expect(links()).toHaveLength(0);
});

it('suppresses saved items, other product types, filtered prices, unrelated pages and empty results', async () => {
  for (const filters of [{ type: 'saved' }, { type: 'digital' }, { isFree: true }, { maxPrice: '200' },
    { minPrice: '10' }, { category: 'Kitchen' }]) await browse('mug', filters);
  await browse('');
  await browse('mug', {}, false);
  function InvalidPage() {
    return <SponsoredProducts cards={useSponsored('checkout', 'mug')} placement="search"/>;
  }
  await act(async () => root.render(<InvalidPage/>));
  expect(fetch).not.toHaveBeenCalled();
});

it('fails closed on wrong placements, billing, missing labels and unsafe product links', async () => {
  const invalid = [response([slot], { billingEnabled: true }), response([{ ...slot, placement: 'pdp_banner' }]),
    response([{ ...slot, label: '' }]), response([{ ...slot, slug: '../orders' }]), { ok: false }];
  for (const [i, res] of invalid.entries()) {
    fetch.mockResolvedValueOnce(res);
    await browse('mug' + i);
    expect(links()).toHaveLength(0);
  }
});

it('stops loading at the server search limit and preserves distinct listings', async () => {
  api.get.mockImplementation(async (_, { params }) => ({ data: {
    products: params.page === 1 ? [organic[0]] : organic,
    page: params.page, pages: 2, total: 50, truncated: true,
  } }));
  await mount('/marketplace?q=mug');
  const more = () => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Load more');
  more().focus();
  expect(document.activeElement).toBe(more());
  await act(async () => more().click());
  expect(more()).toBeUndefined();
  expect([...document.querySelectorAll('[data-organic]')].map(n => n.dataset.organic)).toEqual(['mug', 'second']);
  expect(document.body.textContent).toContain('Narrow your search');
  expect(api.get.mock.calls.filter(([path]) => path === '/marketplace')).toHaveLength(2);
});

it('does not append the last page again during a rolling backend update', async () => {
  api.get.mockResolvedValue({ data: { products: organic, page: 1, pages: 20, total: 40 } });
  await mount('/marketplace?q=mug');
  await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Load more').click());
  expect(document.querySelectorAll('[data-organic]')).toHaveLength(2);
  expect(document.body.textContent).not.toContain('Load more');
});
