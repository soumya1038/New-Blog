// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import api from '../services/api';
import { AuthContext } from '../context/AuthContext';
import MyOrders from './MyOrders';
import Detail from './OrderDetail';

vi.mock('../context/AuthContext', async () => ({ AuthContext: (await import('react')).createContext(null) }));
vi.mock('../services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('../components/OrderReturns', () => ({ default: () => null, statusLabels: { approved: 'Request approved' } }));
vi.mock('../components/ReviewForm', () => ({ default: () => null }));
const order = (status, key = status) => ({
  _id: key, buyerId: 'buyer', orderNumber: 'Order-' + key, status, total: 100, createdAt: '2026-05-01',
  items: ['first', 'second'].map(name => ({ productId: name, title: name, type: 'physical',
    sellerId: { _id: name, username: name }, qty: 1, subtotal: 50, price: 50 })),
});
let root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('main')));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
const render = path => act(async () => root.render(
  <MemoryRouter initialEntries={[path]}><AuthContext.Provider value={{ user: { _id: 'buyer' } }}>
    <Routes>
      <Route path="/my-orders" element={<MyOrders />} />
      <Route path="/order/:id" element={<Detail />} />
      <Route path="/checkout" element={<p>Checkout reached</p>} />
    </Routes>
  </AuthContext.Provider></MemoryRouter>
));
const click = name => act(async () => [...document.querySelectorAll('button,a')].find(b => b.textContent.includes(name)).click());

it('keeps a pending cancellation visible through a network failure and refreshes provider status', async () => {
  vi.stubGlobal('confirm', () => true);
  const cancelled = status => ({ data: { order: { ...order('cancelled', 'paid'), payment: { cancellationRefundStatus: status } } } });
  api.get.mockResolvedValueOnce({ data: { order: order('paid') } })
    .mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce(cancelled('confirmed'));
  api.patch.mockResolvedValueOnce(cancelled('pending'));
  await render('/order/paid');
  await click('Payment Summary');
  await click('Cancel this order');
  expect(document.body.textContent).toContain('Awaiting payment provider confirmation');
  expect(document.body.textContent).not.toContain('Hide order');
  await click('Check order status');
  expect(document.body.textContent).toContain('Could not refresh');
  await click('Check order status');
  expect(document.body.textContent).toContain('confirmed your refund');
  expect(document.body.textContent).toContain('Hide order');
  expect(api.patch).toHaveBeenCalledTimes(1);
});

const parcel = sellerId => ({ sellerId, courier: 'Carrier', trackingNumber: 'TRACK-' + sellerId });
it('shows partial dispatch without offering whole-order cancellation or delivery', async () => {
  api.get.mockResolvedValue({ data: { order: { ...order('processing'), shipping: { parcels: [parcel('first')] } } } });
  await render('/order/processing');
  expect(document.body.textContent).toContain('TRACK-first');
  expect(document.body.textContent).toContain('Part of your order has shipped');
  await click('Payment Summary');
  expect([...document.querySelectorAll('button')].map(b => b.textContent).join(' ')).not.toMatch(/Cancel this order|Confirm Delivery|Confirm all parcels received/i);
});

it('identifies each parcel and allows a failed receipt confirmation to be retried', async () => {
  const shipping = { parcels: [parcel('first'), parcel('second')] };
  api.get.mockResolvedValueOnce({ data: { order: { ...order('shipped'), shipping } } })
    .mockResolvedValueOnce({ data: { order: { ...order('delivered'), shipping } } });
  api.patch.mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce({ data: { order: { status: 'completed', shipping } } });
  await render('/order/shipped');
  const labels = [...document.querySelectorAll('section')].filter(s => s.querySelector('h3')?.textContent.startsWith('Parcel'));
  expect(labels.map(s => s.querySelector('p').textContent)).toEqual(['first', 'second']);
  await click('Confirm all parcels received');
  expect(document.querySelector('[role=alert]').textContent).toContain('Could not confirm delivery');
  await click('Confirm all parcels received');
  expect(api.patch).toHaveBeenLastCalledWith('/orders/shipped/complete');
  expect(document.body.textContent).not.toContain('Confirm all parcels received');
});

it('shows original per-code savings with the receipt and refund status', async () => {
  api.get.mockResolvedValueOnce({ data: { items: [{ _id: 'receipt', orderNumber: 'LEK-07', status: 'refunded',
    coupons: [{ code: 'A100', amountPaise: 10000 }, { code: 'SHIP', amountPaise: 599 }] }], more: true } })
    .mockResolvedValueOnce({ data: { items: [] } });
  await render('/my-orders?view=coupons');
  expect(api.get).toHaveBeenCalledWith('/orders/buyer/activity/coupons', expect.objectContaining({ params: { page: 1 } }));
  const link = document.querySelector('[aria-label="View order LEK-07"]');
  link.focus();
  expect(document.activeElement).toBe(link);
  expect(link.getAttribute('href')).toBe('/order/receipt');
  expect(document.body.textContent).toContain('refunded');
  expect(document.body.textContent).toContain('SHIP₹5.99');
  expect(document.body.textContent).toContain('A100₹100.00');
  await click('Next');
  expect(document.body.textContent).toContain('No recorded coupon uses');
  expect(document.body.textContent).not.toContain('A100');
});

it('preserves a direct link until the saved account has finished loading', async () => {
  const session = value => act(async () => root.render(
    <MemoryRouter initialEntries={['/my-orders?view=returns']}><AuthContext.Provider value={value}>
      <Routes><Route path="/my-orders" element={<MyOrders />} /></Routes>
    </AuthContext.Provider></MemoryRouter>
  ));
  await session({ loading: true });
  expect(api.get).not.toHaveBeenCalled();
  api.get.mockResolvedValue({ data: { items: [] } });
  await session({ user: { _id: 'buyer' }, loading: false });
  expect(document.body.textContent).toContain('No return requests');
});

it('distinguishes errors, history pages and delivered orders', async () => {
  api.get.mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce({ data: { orders: [order('pending_payment'), order('delivered')], total: 3 } })
    .mockResolvedValueOnce({ data: { orders: [order('completed')], total: 3 } });
  await render('/my-orders');
  expect(document.body.textContent).toContain('Unable to load');
  await click('Retry');
  await click('Load more');
  await click('Delivered');
  expect(document.body.textContent).toContain('Order-delivered');
  expect(document.body.textContent).toContain('Order-completed');
  expect(document.body.textContent).not.toContain('Order-pending_payment');
  await click('Active');
  expect(document.body.textContent).toContain('Review payment');
  expect(document.body.textContent).not.toContain('Order-delivered');
});

it('does not clear a cart, remove history or offer duplicate checkout while payment is pending', async () => {
  api.get.mockResolvedValue({ data: { order: order('pending_payment') } });
  await render('/order/one');
  expect(document.body.textContent).not.toContain('Buy it again');
  await click('View payment');
  expect(document.body.textContent).toContain('Cancel this order');
  expect(api.delete).not.toHaveBeenCalled();
  expect(api.post).not.toHaveBeenCalled();
});

it('keeps the buyer on the order after a failed merge and only sends the order reference', async () => {
  api.get.mockResolvedValue({ data: { order: order('cancelled') } });
  api.post.mockRejectedValueOnce(Error('timeout')).mockResolvedValueOnce({ data: { success: true, cart: { items: [{}] } } });
  await render('/order/one');
  await click('Buy it again');
  expect(document.querySelector('[role=alert]').textContent).toContain('Unable to confirm');
  await click('Buy it again');
  expect(api.post).toHaveBeenCalledWith('/marketplace/cart/from-order/one', {}, expect.anything());
  expect(api.delete).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('Checkout reached');
});

it('allows feedback for the remaining store even if the first seller has already been rated', async () => {
  api.get.mockResolvedValue({ data: { order: { ...order('completed'), sellerFeedbacks: [{ sellerId: 'first' }] } } });
  await render('/order/one');
  await click('Leave seller feedback');
  expect(document.body.textContent).toContain('second second');
});

it('shows the return status and opens the matching order', async () => {
  api.get.mockResolvedValue({ data: { items: [{ _id: 'r', orderId: 'original', status: 'approved', title: 'Mug' }] } });
  await render('/my-orders?view=returns');
  expect(document.body.textContent).toContain('Request approved');
  expect(document.querySelector('a[href="/order/original"]')).toBeTruthy();
});

it('removes only the selected variant alert and refreshes its status', async () => {
  api.get.mockResolvedValueOnce({ data: { items: [{ _id: 'a', productId: 'p', slug: 'mug', title: 'Mug', variantId: 'blue' }] } })
    .mockResolvedValueOnce({ data: { items: [] } });
  api.delete.mockResolvedValue({ data: { subscribed: false } });
  await render('/my-orders?view=alerts');
  expect(document.querySelector('a[href="/marketplace/mug?variant=blue"]')).toBeTruthy();
  await click('Remove alert');
  expect(api.delete).toHaveBeenCalledWith('/marketplace/p/stock-alert', expect.objectContaining({ params: { variantId: 'blue' } }));
  expect(document.body.textContent).toContain('No active stock alerts');
});
