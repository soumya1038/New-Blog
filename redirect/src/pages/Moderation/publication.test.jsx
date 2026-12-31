// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Actions } from './Review';
import api from '../../services/api';
import SellerListingsSection from '../../components/seller/SellerListingsSection';

vi.mock('../../services/api', () => ({ default: { request: vi.fn() } }));
let root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('requires a separate acknowledgement and reason to revoke a published revision', async () => {
  const data = { tier: 'senior', seller: { ready: true }, blocks: [], published: true,
    flag: { status: 'resolved', outcome: 'approve', _id: 'review' } };
  const reload = vi.fn();
  await act(async () => root.render(<Actions data={data} reload={reload} />));
  const open = document.querySelector('button');
  open.focus();
  expect(document.activeElement).toBe(open);
  await act(async () => open.click());
  const form = document.querySelector('form');
  const submit = form.querySelector('.primary');
  expect(submit.disabled).toBe(true);
  await act(async () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(api.request).not.toHaveBeenCalled();
  await act(async () => form.querySelector('input[type=checkbox]').click());
  expect(submit.disabled).toBe(true);
  const note = form.querySelector('textarea');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(note, 'Incorrect label');
    note.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(submit.disabled).toBe(false);
  await act(async () => submit.click());
  expect(api.request).toHaveBeenCalledWith(expect.objectContaining({
    url: '/moderation/cases/review/revoke', data: { confirmRevoke: true, message: 'Incorrect label' },
  }));
  expect(reload).toHaveBeenCalledOnce();
});

it('uses native seller controls for a voluntary pause and links a hold to revision instead', async () => {
  const change = vi.fn();
  const item = { _id: 'p1', type: 'physical', title: 'Mouse', price: 1499, physical: { stock: 5 },
    status: 'paused', qcApproval: 'case', qcManaged: true, qcBlocked: false, qcValidUntil: '2099-01-01' };
  const render = props => act(async () => root.render(<MemoryRouter>
    <SellerListingsSection products={[{ ...item, ...props }]} onChangeStatus={change} />
  </MemoryRouter>));
  await render({ qcSellerPaused: true });
  const activate = document.querySelector('button[aria-label="Activate Mouse"]');
  activate.focus();
  expect(document.activeElement).toBe(activate);
  await act(async () => activate.click());
  expect(change).toHaveBeenCalledWith('p1', 'active');
  await render({ qcBlocked: true });
  expect(document.querySelector('button[aria-label="Activate Mouse"]')).toBeNull();
  expect(document.querySelector('a[aria-label="Revise for QC Mouse"]').getAttribute('href'))
    .toBe('/seller/edit-product/p1');
});
