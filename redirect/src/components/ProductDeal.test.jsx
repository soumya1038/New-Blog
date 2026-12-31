// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext';
import { marketplaceProductPath, needsProductSelection, selectableVariants, selectVariant } from '../utils/marketplaceProductPath';
import ProductCard from './ProductCard';
import ProductDetail from '../pages/ProductDetail';
import api from '../services/api';

vi.mock('../context/AuthContext', async () => ({ AuthContext: (await import('react')).createContext(null) }));
vi.mock('../services/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('./SponsoredProducts', () => ({ SponsoredProducts: () => null, useSponsored: () => [] }));
vi.mock('./FrequentlyBoughtTogether', () => ({ default: () => null }));
vi.mock('./CartDrawer', () => ({ default: () => null }));
vi.mock('./CouponInput', () => ({ CouponInput: () => null }));

it('keeps both deal entry points on the exact advertised variant', async () => {
  const root = createRoot(document.body.appendChild(document.createElement('main')));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const product = { _id: 'p', slug: 'mug', title: 'Ocean mug', price: 125, compareAtPrice: 169,
    type: 'physical', dealVariantId: 'ocean blue&lime', variantListings: [{ id: 'ocean blue&lime' }] };
  function Destination() {
    const location = useLocation();
    return <output>{new URLSearchParams(location.search).get('variant')}</output>;
  }
  try {
    await act(async () => root.render(<MemoryRouter>
      <AuthContext.Provider value={{ user: null }}><ProductCard product={product}/></AuthContext.Provider>
      <Destination/>
    </MemoryRouter>));
    const link = document.querySelector('a');
    expect(link.getAttribute('href')).toBe('/marketplace/mug?variant=ocean%20blue%26lime');
    expect(marketplaceProductPath({ slug: 'mug' })).toBe('/marketplace/mug');
    const cart = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Cart');
    await act(async () => cart.click());
    expect(document.querySelector('output').textContent).toBe(product.dealVariantId);
  } finally {
    act(() => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  }
});

it('keeps filtered options, quantity minimums and stock alerts separate', () => {
  const rows = selectableVariants([
    { id: 'off', price: 1, active: false, stock: 20 },
    { id: 'short', price: 2, stock: 1 },
    { id: 'repeat', price: 3, stock: 22 },
    { id: 'repeat', price: 3, stock: 23, active: false },
    { id: 'large & blue', price: 98, stock: 3 },
    { id: 'small', price: 45, stock: 2 },
  ]);
  expect(selectVariant(rows, null, 2).id).toBe('small');
  expect(selectVariant(rows, 'short', 2).stock).toBe(1);
  for (const id of ['off', 'repeat', 'removed']) expect(selectVariant(rows, id, 2)).toBeNull();
  const product = { type: 'physical', slug: 'mug', selectedVariantId: 'large & blue' };
  const url = new URL(marketplaceProductPath(product), 'https://example.invalid');
  expect(selectVariant(rows, url.searchParams.get('variant'), 2).price).toBe(98);
  expect(needsProductSelection(product)).toBe(true);
  expect(needsProductSelection({ type: 'physical', physical: { minimumOrderQuantity: 2 } })).toBe(true);
  expect(needsProductSelection({ type: 'physical', minimumOrderQuantity: 2 })).toBe(true);
  expect(needsProductSelection({ type: 'physical' })).toBe(false);
});

it('requires an explicit choice on stale links and keeps the order minimum after switching', async () => {
  const product = { _id: 'mug', slug: 'mug', type: 'physical', title: 'Ocean mug', price: 999,
    physical: { minimumOrderQuantity: 2, stock: 8 },
    variantListings: [{ id: 'blue', title: 'Blue', price: 88, stock: 3 },
      { id: 'green', title: 'Green', price: 44, stock: 2 }] };
  api.get.mockImplementation(async path => ({ data: path === '/marketplace/mug' ? { product } : {} }));
  api.post.mockResolvedValue({ data: {} });
  const root = createRoot(document.body.appendChild(document.createElement('main')));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('scrollTo', vi.fn());
  function Location() {
    return <output id="path">{useLocation().search}</output>;
  }
  try {
    await act(async () => root.render(<MemoryRouter initialEntries={['/marketplace/mug?ref=deals&variant=old']}>
      <AuthContext.Provider value={{ user: null }}>
        <Routes><Route path="/marketplace/:slug" element={<ProductDetail />} /></Routes>
        <Location/>
      </AuthContext.Provider>
    </MemoryRouter>));
    const find = text => [...document.querySelectorAll('button')].find(b => b.textContent.includes(text));
    expect(find('Buy Now')).toBeUndefined();
    await act(async () => find('View current options').click());
    expect(find('Green').getAttribute('aria-pressed')).toBe('true');
    const down = () => document.querySelector('[aria-label="Decrease quantity"]');
    const up = () => document.querySelector('[aria-label="Increase quantity"]');
    expect(down().disabled && up().disabled).toBe(true);
    const blue = find('Blue');
    blue.focus();
    expect(document.activeElement).toBe(blue);
    await act(async () => blue.click());
    expect(document.querySelector('#path').textContent).toBe('?ref=deals&variant=blue');
    expect(up().disabled).toBe(false);
    await act(async () => up().click());
    expect(up().disabled).toBe(true);
    expect(down().disabled).toBe(false);
    expect(api.get.mock.calls.filter(([path]) => path === '/marketplace/mug')).toHaveLength(1);
  } finally {
    act(() => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  }
});
