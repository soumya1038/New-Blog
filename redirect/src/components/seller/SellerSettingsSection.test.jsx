// @vitest-environment jsdom
import React, { act, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import api from '../../services/api';
import SellerSettingsSection from './SellerSettingsSection';

vi.mock('../../services/api', () => ({ default: { get: vi.fn() } }));
let root, host;
function Fixture() {
  const [settings, setSettings] = useState({ storeName: 'Local shop' });
  return <SellerSettingsSection settings={settings} setSettings={setSettings} />;
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(() => root.render(<MemoryRouter><Fixture /></MemoryRouter>));
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  api.get.mockReset();
});
const click = async label => {
  const button = [...host.querySelectorAll('button')].find(b => b.textContent.trim() === label);
  button.focus();
  expect(document.activeElement).toBe(button);
  await act(async () => button.click());
};

test('separates private evidence from public edits and preserves unsaved text between sections', async () => {
  expect(api.get).not.toHaveBeenCalled();
  expect(host.querySelector('form')).toBeNull();
  await click('Edit profile');
  expect(document.activeElement.id).toBe('sd-store-name');
  expect(host.querySelector('#sd-public-location')).toBeTruthy();
  const input = host.querySelector('#sd-story');
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'New story');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  api.get.mockResolvedValue({ data: { details: { status: 'approved', evidence: 'unlinked' } } });
  await click('Verification');
  expect(host.textContent).toContain('no linked document review');
  expect(host.querySelector('.ss-help a')?.getAttribute('href')).toBe('/seller/dashboard?section=settings&panel=verification&review=1');
  expect(host.querySelector('textarea')).toBeNull();
  await click('Store profile');
  expect(host.querySelector('#sd-story').value).toBe('New story');
  expect(host.textContent).not.toContain('document review');
});

test('all six destinations keep accessible names and support keyboard navigation without accidental requests', async () => {
  const tabs = host.querySelectorAll('nav[aria-label="Seller settings"] button');
  expect(tabs).toHaveLength(6);
  for (const tab of tabs) expect(tab.getAttribute('aria-label')).toEqual(tab.textContent);
  tabs[0].focus();
  for (const [key, index] of [['ArrowLeft', 5], ['ArrowRight', 0], ['End', 5], ['Home', 0]]) {
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    expect(document.activeElement).toBe(tabs[index]);
  }
  expect(api.get).not.toHaveBeenCalled();
  api.get.mockResolvedValue({ data: { details: { status: 'approved', businessName: 'Books', payout: { method: 'bank', destination: '••••123' } } } });
  await click('Seller details');
  expect(tabs[1].getAttribute('aria-current')).toBe('page');
  expect(host.querySelector('h1').textContent).toBe('Books');
  await click('Payout details');
  expect(host.textContent).toContain('••••123');
  expect(host.querySelector('input')).toBeNull();
});

test('shows the backend QC blocker before opening any submission fields', async () => {
  api.get.mockResolvedValueOnce({ data: { inventory: { items: [{ id: 'one', title: 'Item', reason: 'legacy' }] } } })
    .mockResolvedValueOnce({ data: { blockers: ['category_outside_rollout'] } });
  await click('Inventory checks');
  await click('Check for QC');
  expect(host.textContent).toContain('outside the current review');
  expect(document.activeElement.textContent).toBe('Item');
  expect(host.querySelector('form')).toBeNull();
  await click('Back to inventory');
  expect(host.textContent).toContain('Check for QC');
});

test('asks for explicit reclassification and only the missing legacy fields', async () => {
  api.get.mockResolvedValueOnce({ data: { inventory: { items: [{ id: 'board', title: 'Board', reason: 'legacy' }] } } })
    .mockResolvedValueOnce({ data: { category: 'Electronics', reclassify: true,
      blockers: ['search_keywords_required', 'return_window_required'], corrections: ['searchKeywords', 'returnWindowDays'],
      product: { title: 'Board', countryOfOrigin: 'India', price: 500, stock: 2, images: [], variants: [] } } })
    .mockResolvedValueOnce({ data: { states: [], categoryRules: { Electronics: { fields: {
      model: 'Manufacturer and model', power: 'Power markings' } } } } });
  await click('Inventory checks');
  await click('Check for QC');
  const form = host.querySelector('form');
  expect(form.textContent).toContain('Replace its current categories');
  expect(form.textContent).toContain('Power markings');
  expect(form.textContent).toContain('Search tags');
  expect(form.textContent).toContain('Return window in days');
  expect(form.textContent).not.toContain('Product title');
  expect(form.querySelector('input[type=checkbox]').checked).toBe(false);
  expect([...form.querySelectorAll('input')].find(input => input.value === 'India').readOnly).toBe(true);
  expect(form.checkValidity()).toBe(false);
});

test('keeps the existing product origin fixed and requires QC declarations before submission', async () => {
  api.get.mockResolvedValueOnce({ data: { inventory: { items: [{ id: 'two', title: 'Book', reason: 'legacy' }] } } })
    .mockResolvedValueOnce({ data: { revision: 0, version: 'current', blockers: [], product: {
      title: 'Book', countryOfOrigin: 'India', images: ['https://example.invalid/cover.jpg', 'https://example.invalid/pages.jpg'],
      price: 120, stock: 3, returnWindowDays: 7, variants: [] } } })
    .mockResolvedValueOnce({ data: { states: ['Delhi'] } });
  await click('Inventory checks');
  await click('Check for QC');
  expect([...host.querySelectorAll('input')].find(input => input.value === 'India').readOnly).toBe(true);
  expect(host.textContent).toContain('3 in stock');
  expect(host.querySelector('form').checkValidity()).toBe(false);
  await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(host.querySelector('[role=alert]').textContent).toContain('Complete origin');
});

test('handles failed requests, retry, pagination and cancellation when leaving a section', async () => {
  api.get.mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ data: { inventory: { items: [{ id: '1', title: 'Book', reason: 'legacy' }], after: 'next' } } })
    .mockImplementationOnce(() => new Promise(() => {}));
  await click('Inventory checks');
  expect(host.querySelector('[role=alert]').textContent).toContain('unavailable');
  await click('Try again');
  expect(host.textContent).toContain('needs quality review');
  await click('Next products');
  const options = api.get.mock.calls.at(-1)[1];
  expect(options.params.after).toBe('next');
  await click('Account preferences');
  expect(options.signal.aborted).toBe(true);
  expect(host.querySelector('a[href*="notifications"]')).toBeTruthy();
});
