// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import ProductReport from './ProductReport';
import BackInStockAlert from './BackInStockAlert';
import ReviewForm from './ReviewForm';
import ProductCard from './ProductCard';

vi.mock('../context/AuthContext', async () => ({ AuthContext: (await import('react')).createContext(null) }));
vi.mock('../services/api', () => ({ default: { get: vi.fn(), put: vi.fn(), delete: vi.fn(), post: vi.fn() } }));
let root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('main')));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
const render = ui => act(async () => root.render(ui));
const button = text => [...document.querySelectorAll('button')].find(b => b.textContent.includes(text));
const click = node => act(async () => node.click());

it('preserves the ticket key after a lost response, shows status and keeps private fields off the request', async () => {
  api.get.mockResolvedValue({ data: { reports: [{ category: 'Unsafe', referenceNumber: 'PRD-older', status: 'reviewing' }] } });
  api.post.mockRejectedValueOnce(new Error('interrupted')).mockResolvedValue({ data: { referenceNumber: 'PRD-case' } });
  await render(<ProductReport productId="p1" variantId="blue" label="Blue mug" signedIn />);
  await click(button('Report an issue'));
  expect(document.body.textContent).toContain('PRD-older');
  document.querySelector('select').value = 'misleading';
  const description = document.querySelector('textarea');
  description.value = 'short';
  await click(button('Submit report'));
  expect(document.activeElement).toBe(description);
  expect(api.post).not.toHaveBeenCalled();
  description.value = 'The blue mug has a different photo.';
  await click(button('Submit report'));
  expect(document.querySelector('[role=alert]').textContent).toContain('Retry');
  await click(button('Submit report'));
  const [url, issue] = api.post.mock.calls[0];
  expect(url).toBe('/support/products/p1/report');
  expect(issue).toEqual({ requestId: expect.any(String), variantId: 'blue', reason: 'misleading', description: description.value });
  expect(api.post.mock.calls[1][1]).toEqual(issue);
  expect(document.body.textContent).toContain('PRD-case');
});

it('shares a membership read, updates duplicate cards and avoids cart actions for a sold-out listing', async () => {
  const product = { _id: 'm1', slug: 'mug', title: 'Mug', soldOut: true, type: 'physical' };
  api.get.mockResolvedValue({ data: { ids: [] } });
  api.put.mockResolvedValue({ data: { added: true } });
  api.delete.mockResolvedValue({ data: { added: false } });
  await render(<MemoryRouter><AuthContext.Provider value={{ user: { _id: 'buyer' } }}>
    <ProductCard product={product}/><ProductCard product={product}/>
  </AuthContext.Provider></MemoryRouter>);
  expect(api.get).toHaveBeenCalledTimes(1);
  expect(button('Cart')).toBeUndefined();
  const hearts = () => [...document.querySelectorAll('button[aria-pressed]')];
  await click(hearts()[0]);
  expect(api.put).toHaveBeenCalledWith('/marketplace/wishlist/m1');
  expect(hearts().map(b => b.getAttribute('aria-pressed'))).toEqual(['true', 'true']);
  await click(hearts()[1]);
  expect(api.delete).toHaveBeenCalledWith('/marketplace/wishlist/m1');
  expect(hearts().map(b => b.getAttribute('aria-pressed'))).toEqual(['false', 'false']);
});

it('reads alert state again before retrying a timed out subscription', async () => {
  api.get.mockResolvedValueOnce({ data: { subscribed: false } }).mockResolvedValue({ data: { subscribed: true } });
  api.put.mockRejectedValueOnce(new Error('timeout'));
  api.delete.mockResolvedValue({ data: { subscribed: false } });
  await render(<BackInStockAlert productId="p" variantId="blue" signedIn />);
  await click(button('Notify me'));
  await click(button('Check alert again'));
  expect(api.put).toHaveBeenCalledTimes(1);
  await click(button('Cancel stock alert'));
  expect(api.delete).toHaveBeenCalledWith('/marketplace/p/stock-alert', { params: { variantId: 'blue' } });
  expect(button('Notify me')).toBeTruthy();
});

it('binds star feedback to the purchased variant and recovers an already submitted review', async () => {
  api.post.mockRejectedValueOnce({ response: { data: { code: 'ALREADY_REVIEWED' } } });
  const done = vi.fn();
  await render(<ReviewForm productId="p" orderId="order" purchasedVariants={[{ id: 'blue' }]} onSubmitted={done} />);
  const star = document.querySelector('[aria-label="Rate 4 stars"]');
  star.focus();
  expect(document.activeElement).toBe(star);
  await click(star);
  expect(star.getAttribute('aria-pressed')).toBe('true');
  await click(button('Submit Review'));
  expect(Object.fromEntries(api.post.mock.calls[0][1])).toMatchObject({ variantId: 'blue', orderId: 'order', rating: '4' });
  expect(done).toHaveBeenCalledOnce();
});
