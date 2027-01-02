// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, afterEach, it, vi, expect } from 'vitest';
import api from '../../services/api';
import SellerAdvertising from './SellerAdvertising';
import { draft, money, paise, terms } from './advertising';

vi.mock('../../services/api', () => ({ default: { request: vi.fn() } }));
let root, account, rows, config;
const offer = { productId: 'product', listingId: 'listing', offerId: 'offer', title: 'Mug', variant: 'default' };
const asOf = '2026-12-19T20:00:00.000Z';
const ok = result => ({ data: { simulation: true, billingEnabled: false, servingEnabled: false, result } });
const text = () => document.body.textContent;
const mount = () => act(async () => root.render(<SellerAdvertising sellerId="shop"/>));
const button = name => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === name);
async function click(name) {
  const node = typeof name === 'string' ? button(name) : document.querySelector(name.selector);
  expect(node).toBeTruthy();
  await act(async () => node.click());
}
async function type(label, value) {
  const input = [...document.querySelectorAll('label')].find(el => el.textContent.startsWith(label)).querySelector('input');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.innerHTML = '<div></div>';
  root = createRoot(document.querySelector('div'));
  rows = [];
  account = { asOf, checks: { application: true, kyc: true, gst: true, trust: true, eligible: true },
    availablePaise: 10000 };
  api.request.mockReset().mockImplementation(async req => {
    const { url, method, data } = req;
    if (url.endsWith('/account')) return ok(account);
    if (url.endsWith('/offers')) return ok({ items: [offer] });
    if (url.endsWith('/analytics')) return ok({ impressions: 20, clicks: { charged: 2, duplicate: 1 },
      paidOrders: 1, netSpendPaise: 225, chargedClickRateBps: 1000 });
    if (method === 'get') return ok({ items: rows });
    config = req;
    return ok({ id: 'c1', revision: 1, status: 'paused', phase: 'paused', remainingPaise: 3000, ...data.terms,
      ...(method === 'put' && { ...rows[0], status: data.status, phase: data.status, revision: data.revision + 1 }) });
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it('converts rupees exactly and retains the original timestamp when editing in IST', () => {
  expect(paise('250.05')).toBe(25005);
  expect(money(25005)).toBe('250.05 Lekhorin');
  for (const invalid of ['1.001', '-10', '1e5', '0.99', '9007199254740999']) expect(() => paise(invalid)).toThrow();
  const row = { startsAt: '2026-12-19T20:00:32.070Z', endsAt: '2026-12-20T20:00:10.001Z',
    name: 'New', dailyBudgetPaise: 1500, defaultBidPaise: 123, scope: [offer] };
  const form = draft(row);
  expect(form.start).toBe('2026-12-20T01:30');
  expect(terms(form, row)).toMatchObject(row);
  expect(() => terms({ ...form, bid: '15.01' }, row)).toThrow(/exceed/);
});

it('blocks pending verification and refuses a response that enables billing', async () => {
  account.checks.eligible = false;
  account.checks.gst = false;
  await mount();
  expect(button('New campaign').disabled).toBe(true);
  expect(text()).toContain('Verification required');
  api.request.mockResolvedValueOnce({ data: { ...ok(account).data, billingEnabled: true } });
  await click('Refresh');
  expect(text()).toContain('Unable to confirm');
  expect(button('New campaign')).toBeUndefined();
});

it('creates a paused manual campaign from exact offers and reads server metrics', async () => {
  await mount();
  await click('New campaign');
  expect(document.activeElement).toBe(document.querySelector('form input'));
  await type('Campaign name', 'Mugs');
  await click({ selector: 'input[type=checkbox]' });
  await click({ selector: 'input[type=radio]:last-of-type:not(:checked)' });
  await type('Keyword 1', 'coffee mug');
  await type('Bid 1', '1.25');
  await type('Daily budget', '30');
  await click('Save paused campaign');
  expect(config.method).toBe('post');
  expect(config.data.terms).toMatchObject({ campaignType: 'manual', placement: 'search',
    keywords: [{ term: 'coffee mug', bidPaise: 125 }], dailyBudgetPaise: 3000 });
  expect(config.data.terms.scope).toEqual([{ productId: 'product', offerId: 'offer', listingId: 'listing' }]);
  expect(config.data.requestId).toBeTruthy();
  expect(text()).toContain('Campaign saved as paused');
  await click('Analytics');
  expect(text()).toContain('2.25 Lekhorin');
  expect(text()).toContain('10.00%');
  await click('Campaigns');
  expect(document.activeElement.tagName).toBe('H1');
});

it('explains an active simulation that cannot bid and still allows a pause', async () => {
  account.availablePaise = 0;
  rows = [{ id: 'c1', status: 'active', phase: 'active', revision: 1, scope: [offer], lowestBidPaise: 125,
    startsAt: asOf, endsAt: asOf, dailyBudgetPaise: 1000, remainingPaise: 50 }];
  await mount();
  expect(text()).toContain('lowest bid of 1.25 Lekhorin');
  expect(text()).toContain('Manage discounts in Pricing & Offers');
  expect(text()).toContain('Bidding needs a simulated balance');
  expect(text()).toContain('too little left');
  await click('Pause');
  expect(config.data).toEqual({ revision: 1, status: 'paused' });
});

it('sends revisions and offers a separate irreversible end confirmation', async () => {
  rows = [{ id: 'c1', name: 'Test', status: 'paused', phase: 'paused', revision: 5, scope: [offer],
    startsAt: asOf, endsAt: asOf, dailyBudgetPaise: 1000, remainingPaise: 1000 }];
  await mount();
  await click('Activate');
  expect(config.data).toEqual({ revision: 5, status: 'active' });
  await click('End');
  await click('Cancel');
  expect(button('Pause')).toBeTruthy();
  await click('End');
  await click('Confirm end');
  expect(config.data).toEqual({ revision: 6, status: 'ended' });
  expect(button('Edit')).toBeUndefined();
});

it('keeps the edited bid after the server rejects a stale revision', async () => {
  rows = [{ id: 'c1', name: 'Mugs', status: 'paused', phase: 'paused', revision: 4, scope: [offer],
    campaignType: 'automatic', placement: 'search', startsAt: asOf, endsAt: '2026-12-22T11:00:00.000Z',
    defaultBidPaise: 150, dailyBudgetPaise: 1000, remainingPaise: 1000 }];
  await mount();
  await click('Edit');
  await type('Maximum bid per click', '2.05');
  api.request.mockRejectedValueOnce({ response: { status: 409, data: { error: 'revision_conflict' } } });
  await click('Save changes');
  const req = api.request.mock.calls.at(-1)[0];
  expect(req.method).toBe('put');
  expect(req.data).toMatchObject({ revision: 4, terms: { defaultBidPaise: 205 } });
  expect(document.querySelector('[role=alert]').textContent).toContain('campaign changed');
  expect(document.activeElement.getAttribute('role')).toBe('alert');
  expect(document.querySelector('.ads-amount input').value).toBe('2.05');
});

it('reuses the request ID after a lost creation response', async () => {
  await mount();
  await click('New campaign');
  await type('Campaign name', 'Mugs');
  await click({ selector: 'input[type=checkbox]' });
  await type('Maximum bid per click', '1.10');
  await type('Daily budget', '25');
  api.request.mockRejectedValueOnce(new Error('timeout'));
  await click('Save paused campaign');
  const original = api.request.mock.calls.at(-1)[0].data;
  await click('Save paused campaign');
  expect(config.data).toEqual(original);
  expect(text()).toContain('Campaign saved as paused');
});
