// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import api from '../services/api';
import OrderSupport, { StaffReply } from './OrderSupport';
import SellerOrdersSection from './seller/SellerOrdersSection';

vi.mock('../services/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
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
const render = element => act(async () => root.render(<MemoryRouter>{element}</MemoryRouter>));
const button = label => [...document.querySelectorAll('button')].find(node => node.textContent.includes(label));
const click = label => act(async () => button(label).click());
const input = text => act(() => {
  const field = document.querySelector('textarea');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
});
const description = 'Where is my second parcel?';
const thread = { role: 'buyer', status: 'waiting_for_user', description, revision: 1,
  referenceNumber: 'ORD-test', messages: [{ from: 'support', text: 'Which item?', at: '2026-10-01' }] };

it('loads only on demand and keeps an unconfirmed reply for refresh and retry', async () => {
  api.get.mockResolvedValue({ data: { thread } });
  api.post.mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce({ data: { thread: { ...thread, status: 'open' } } });
  await render(<OrderSupport orderId="current" />);
  expect(api.get).not.toHaveBeenCalled();
  await click('Order support');
  expect(document.body.textContent).toContain('Which item?');
  input('The pencil');
  await click('Send reply');
  expect(document.querySelector('[role=alert]').textContent).toContain('not confirmed');
  await click('Refresh conversation');
  expect(document.querySelector('textarea').value).toBe('The pencil');
  await click('Send reply');
  expect(api.post).toHaveBeenLastCalledWith('/support/orders/current', { revision: 1, message: 'The pencil' }, expect.anything());
  expect(document.querySelector('textarea').value).toBe('');
});

it('keeps the staff response separate from internal notes', async () => {
  const submit = vi.fn();
  await render(<StaffReply thread={thread} onSend={submit} />);
  expect(button('Verify').disabled).toBe(true);
  input('Can you check the tracking number?');
  await click('Verify');
  expect(submit).toHaveBeenCalledWith({ reply: 'Can you check the tracking number?', status: 'waiting_for_user' });
});

it('pages seller work at the server and links a replacement to the correct order', async () => {
  const list = key => ({ data: { total: 21, orders: [{ _id: key, orderNumber: key, createdAt: '2026-10-01',
    status: 'paid', total: 100, items: [{ type: 'physical', title: 'Paper', qty: 1 }] }] } });
  api.get.mockResolvedValueOnce(list('first')).mockResolvedValueOnce(list('second'))
    .mockResolvedValueOnce({ data: { returns: [{ id: 'case', title: 'Paper', orderId: 'original', quantity: 1,
      status: 'replacement_order_created', resolution: 'replacement', replacementId: 'linked', createdAt: '2026-10-01' }] } });
  const ship = vi.fn();
  await render(<SellerOrdersSection initialFilter="to_dispatch" onRefresh={vi.fn()} onOpenShipModal={ship} />);
  await click('Next');
  expect(api.get).toHaveBeenLastCalledWith('/orders/seller/orders', expect.objectContaining({
    params: { page: 2, limit: 20, queue: 'to_dispatch' },
  }));
  await click('Ship');
  expect(ship).toHaveBeenCalledWith('second', expect.objectContaining({ orderNumber: 'second' }));
  button('Returns').focus();
  await click('Returns');
  expect(document.activeElement).toBe(button('Returns'));
  expect([...document.links].map(a => a.getAttribute('href'))).toEqual(['/order/original', '/order/linked']);
  expect(button('Ship')).toBeUndefined();
});
