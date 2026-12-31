// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import CartDrawer from './CartDrawer';
import { getGuestCart, saveGuestCart } from '../utils/guestCart';

vi.mock('../services/api', () => ({ default: { get: vi.fn(), patch: vi.fn(), post: vi.fn() } }));
vi.mock('../context/AuthContext', async () => ({ AuthContext: (await import('react')).createContext(null) }));
const response = (qty = 1, unavailable = false) => ({ data: { cart: { items: [
  { productId: { _id: 'mouse', title: 'Mouse', price: 100, type: 'physical', physical: { stock: 3 } }, qty, unavailable },
] } } });
const close = vi.fn();
let root;
const draw = (open = true, user = { _id: 'buyer' }) => act(async () => root.render(
  <MemoryRouter><AuthContext.Provider value={{ user }}><CartDrawer open={open} onClose={close} /></AuthContext.Provider></MemoryRouter>
));
const button = label => [...document.querySelectorAll('button')].find(b => b.textContent.includes(label));
const click = el => act(async () => el.click());
const escape = () => act(async () => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '<main></main>';
  root = createRoot(document.querySelector('main'));
});
afterEach(() => { act(() => root.unmount()); vi.resetAllMocks(); sessionStorage.clear(); localStorage.clear(); });

it('keeps closed carts out of navigation and distinguishes slow, failed and empty reads', async () => {
  await draw(false);
  expect(api.get).not.toHaveBeenCalled();
  let fail;
  api.get.mockReturnValueOnce(new Promise((resolve, reject) => { fail = reject; }));
  await draw();
  expect(document.body.textContent).toContain('Loading cart');
  expect(document.body.textContent).not.toContain('empty');
  await act(async () => fail(new Error('timeout')));
  expect(button('Checkout')).toBeUndefined();
  api.get.mockResolvedValueOnce({ data: { cart: { items: [] } } });
  await click(button('Retry'));
  expect(document.body.textContent).toContain('cart is empty');
  await escape();
  expect(close).toHaveBeenCalledOnce();
});

it('waits for confirmed quantities and blocks unavailable stock', async () => {
  api.get.mockResolvedValueOnce(response());
  await draw();
  let finish;
  api.patch.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await click(document.querySelector('[aria-label^="Increase"]'));
  expect(button('Checkout').disabled).toBe(true);
  await act(async () => finish(response(2, true)));
  expect(document.body.textContent).toContain('Rs. 200');
  expect(button('Checkout').disabled).toBe(true);
  expect(document.querySelector('[aria-label^="Remove"]').disabled).toBe(false);
});

it('keeps visitor data local and returns keyboard focus after closing the login prompt', async () => {
  saveGuestCart(response().data.cart);
  await draw(true, null);
  await click(button('Checkout'));
  expect(api.get).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(button('Continue shopping'));
  await escape();
  expect(document.activeElement).toBe(button('Checkout'));
});

it('imports only confirmed device rows and preserves a local edit made while waiting', async () => {
  const original = response().data.cart;
  original.couponCode = 'PRIVATE';
  saveGuestCart(original);
  api.get.mockResolvedValue({ data: { cart: { items: [] } } });
  await draw();
  expect(api.post).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toContain('Mouse');
  await click(button('Review items'));
  const select = document.querySelector('input[type="checkbox"]');
  select.focus();
  expect(document.activeElement).toBe(select);
  expect(button('Add selected').disabled).toBe(true);
  await click(select);
  let finish;
  api.post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await click(button('Add selected'));
  expect(api.post.mock.calls[0].slice(0, 2)).toEqual(['/marketplace/cart/guest-items',
    { accountId: 'buyer', items: [{ productId: 'mouse', qty: 1, type: 'physical' }] }]);
  expect(button('Add selected').disabled).toBe(true);
  saveGuestCart({ ...response(2).data.cart, couponCode: 'PRIVATE' });
  await act(async () => finish(response()));
  expect(getGuestCart().items[0].qty).toBe(2);
  await click(button('Review items'));
  await click(document.querySelector('input[type="checkbox"]'));
  api.post.mockRejectedValueOnce(Error('timeout'));
  await click(button('Add selected'));
  expect(getGuestCart().items.length).toBe(1);
  expect(document.querySelector('[role="alert"]').textContent).toContain('still saved');
  api.post.mockResolvedValueOnce(response(2));
  await click(button('Add selected'));
  expect(getGuestCart()).toEqual({ items: [], couponCode: 'PRIVATE' });
  expect(document.body.textContent).toContain('Items merged');
});
