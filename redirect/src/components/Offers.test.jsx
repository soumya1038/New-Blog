// @vitest-environment jsdom
import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, afterEach, expect, test, vi } from 'vitest';
import CheckoutCoupons, { CouponClock } from './CheckoutCoupons';
import OfferCampaigns from './OfferCampaigns';
import FinanceReview from './FinanceReview';
import RazorpayButton from './RazorpayButton';
import api from '../services/api';
import { MemoryRouter } from 'react-router-dom';
import Checkout from '../pages/Checkout';
import { consumeRedirectAfterLogin } from '../utils/authRedirects';
import { AuthContext } from '../context/AuthContext';
import { getCheckoutAddressStorageKey, writeCheckoutAddresses } from '../utils/checkoutAddressStorage';

vi.mock('../services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn(), patch: vi.fn() } }));
vi.mock('../context/AuthContext', async () => ({ AuthContext: (await import('react')).createContext(null) }));

let root, host;
const render = async ui => act(async () => { root.render(ui); });
const find = selector => host.querySelector(selector);
const click = async label => act(async () => {
  [...host.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent) === label).click();
});
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  vi.useFakeTimers();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete window.Razorpay;
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  vi.useRealTimers();
  vi.resetAllMocks();
});

test('review uses the fresh case revision and repeats the same request after verification', async () => {
  const finding = { id: 'token', reference: 'sample', scope: 'payout', issues: ['payout_amount'], state: 'open', revision: 2 };
  const page = { open: 1, cases: [finding], scans: [{ scope: 'order' }] };
  api.get.mockResolvedValueOnce({ data: page })
    .mockResolvedValueOnce({ data: { finding: { ...finding, revision: 3 }, events: [],
      amounts: [{ issue: 'payout_amount', recordedPaise: 17566, comparedPaise: 17565 }] } })
    .mockResolvedValueOnce({ data: { ...page, open: 0, cases: [] } });
  const run = async ({ request }) => {
    await request({}).catch(() => request({ sensitiveActionToken: 'verified' }));
  };
  api.post.mockRejectedValueOnce(new Error('verify')).mockResolvedValueOnce({ data: { finding: { state: 'resolved' } } });
  await render(<FinanceReview runAdminProtectedAction={run} adminStepUpConfig={tokens => tokens} />);
  expect(host.textContent).toContain('comparisons are disabled');
  const button = find('button[aria-expanded]');
  button.focus();
  expect(document.activeElement).toBe(button);
  await act(async () => button.click());
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(host.textContent).toContain('No reviews yet');
  expect(host.textContent).toContain('Recorded 17,566 paise');
  expect(host.textContent).toContain('Recalculated 17,565 paise');
  expect(host.textContent).not.toContain('Mark resolved');
  await click('Recheck');
  const [first, retry] = api.post.mock.calls;
  expect(first[1]).toEqual({ action: 'recheck', revision: 3, requestId: expect.any(String) });
  expect(retry).toEqual(['/finance/token', first[1], { sensitiveActionToken: 'verified' }]);
  expect(find('[role=status]').textContent).toContain('Resolved');
  expect(document.activeElement).toBe(find('h2'));
});

test('payment recovery shows the retry schedule without a manual recheck', async () => {
  const finding = { id: 'token', reference: 'sample', scope: 'event', issues: ['unmatched_payment'], state: 'open', revision: 1 };
  api.get.mockResolvedValueOnce({ data: { open: 1, cases: [finding], scans: [] } })
    .mockResolvedValueOnce({ data: { finding, events: [], recovery: { attempts: 3, dueAt: new Date().toISOString() } } });
  await render(<FinanceReview adminStepUpConfig={() => ({})} />);
  await act(async () => find('button[aria-expanded]').click());
  expect(host.textContent).toContain('Payment has no unique order match');
  expect(host.textContent).toContain('Attempts 3');
  expect(host.textContent).toContain('Next check due');
  expect(host.textContent).not.toContain('Recheck');
});

test('review filters and provider checks only submit a local reference and show a failed check', async () => {
  const page = { open: 0, providerEnabled: true, cases: [], scans: [] };
  api.get.mockResolvedValue({ data: page });
  api.post.mockRejectedValue({ response: { data: { message: 'Check unavailable' } } });
  await render(<FinanceReview adminStepUpConfig={() => ({})}
    runAdminProtectedAction={({ request, onFailure }) => request({}).catch(onFailure)} />);
  const scope = host.querySelectorAll('select')[1];
  await act(async () => {
    scope.value = 'payment';
    scope.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(api.get.mock.calls.at(-1)[1].params.scope).toBe('payment');
  find('input').value = 'LEK-2026-0001';
  await click('Compare records');
  expect(api.post.mock.calls[0][1]).toEqual({ target: 'payment', reference: 'LEK-2026-0001', requestId: expect.any(String) });
  expect(find('[role=alert]').textContent).toBe('Check unavailable');
});

test('the countdown catches up when a background tab reopens, expires once and stops on unmount', async () => {
  const onExpire = vi.fn();
  await render(<CouponClock deadline={Date.now() + 300000} onExpire={onExpire} />);
  const clock = find('[role=timer]');
  expect(clock.textContent).toBe('05:00');
  act(() => vi.advanceTimersByTime(1000));
  expect(clock.textContent).toBe('04:59');
  vi.setSystemTime(Date.now() + 299000);
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  expect(clock.textContent).toBe('00:00');
  act(() => vi.advanceTimersByTime(2000));
  expect(onExpire).toHaveBeenCalledTimes(1);
  await render(null);
  expect(vi.getTimerCount()).toBe(0);
});

test('one form adds codes, preserves previous codes on rejection and releases the final hold', async () => {
  function Form() {
    const [coupon, onChange] = useState(null);
    const [busy, setBusy] = useState(false);
    return <CheckoutCoupons items={[]} initialCode="aaa" address={{}} coupon={coupon} onChange={onChange}
      busy={busy} setBusy={setBusy} />;
  }
  api.post.mockImplementation(async (_, { codes }) => ({ data: { holdId: codes.join('-'),
    coupons: codes.map(code => ({ code })), serverNow: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 300000).toISOString() } }));
  await render(<Form />);
  await click('Apply');
  const input = find('input');
  expect(document.activeElement).toBe(input);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'bbb');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  api.post.mockRejectedValueOnce({ response: { data: { message: 'Unavailable' } } });
  await click('Apply');
  expect(find('[role=alert]').textContent).toBe('Unavailable');
  expect(find('[aria-label="Remove coupon AAA"]')).toBeTruthy();
  await click('Apply');
  expect(api.post.mock.lastCall[1]).toMatchObject({ codes: ['AAA', 'BBB'], holdId: 'AAA' });
  await click('Remove coupon AAA');
  expect(api.post.mock.lastCall[1]).toMatchObject({ codes: ['BBB'], holdId: 'AAA-BBB' });
  await click('Remove coupon BBB');
  expect(api.delete.mock.lastCall[0]).toBe('/coupons/hold/BBB');
});

test('keyboard payment uses only the remaining hold time and carries the server quote', async () => {
  let options;
  window.Razorpay = class { constructor(value) { options = value; } open() {} on() {} };
  const coupon = { coupons: [{ code: 'AAA' }], holdId: 'hold', couponQuote: 'quote', deadline: Date.now() + 290000 };
  api.post.mockResolvedValue({ data: { keyId: 'test', serverNow: new Date().toISOString(),
    couponExpiresAt: new Date(Date.now() + 76000).toISOString() } });
  await render(<RazorpayButton items={[]} coupon={coupon} />);
  await act(async () => { find('[role=button]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  expect(options.timeout).toBe(76);
  expect(api.post.mock.lastCall[1]).toMatchObject({ couponCodes: ['AAA'], couponHoldId: 'hold', couponQuote: 'quote' });
});

test('seller sees fee before consenting to a specific product approval and revision', async () => {
  const terms = { name: 'Sale', startsAt: Date.now() + 10000, endsAt: Date.now() + 50000, states: [],
    kind: 'percent', value: 1000, minimumBasisPoints: 500, commissionBasisPoints: 1000 };
  api.get.mockResolvedValue({ data: { billingEnabled: true, events: [{ _id: 'e', revision: 2, terms, billable: true }], accepted: [],
    offers: [{ offerId: 'o', approval: 'a', price: 10000, floor: 5000, title: 'Notebook' }] } });
  api.post.mockResolvedValueOnce({ data: { estimate: { eligible: true, merchandisePaise: 9000,
    commissionPaise: 100, netPaise: 8688 } } });
  await render(<OfferCampaigns />);
  await act(async () => {
    find('select').value = 'o';
    find('select').dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(api.post.mock.calls[0][0]).toBe('/coupons/participation/quote');
  expect(host.textContent).toContain('₹1 per unit');
  expect(host.textContent).toContain('₹86.88');
  expect(host.textContent).toContain('Fees apply at checkout');
  await click('Accept terms and join');
  expect(api.post).toHaveBeenCalledWith('/coupons/participation',
    { eventId: 'e', offerId: 'o', approval: 'a', revision: 2, accept: true, billable: true });
});

test('campaign-only checkout binds the confirmed quote without creating a coupon timer', async () => {
  let options;
  window.Razorpay = class { constructor(value) { options = value; } open() {} on() {} };
  api.post.mockResolvedValue({ data: { keyId: 'test', amount: 18000 } });
  await render(<RazorpayButton items={[]} cartQuote="reviewed" />);
  await act(async () => { find('[role=button]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  expect(api.post.mock.lastCall[1].couponQuote).toBe('reviewed');
  expect(api.post.mock.lastCall[1].couponHoldId).toBeUndefined();
  expect(options.timeout).toBeUndefined();
});

test('checkout waits for the server quote, displays the event on its line and requests a fresh quote on conflict', async () => {
  const user = { _id: 'test-campaign-buyer' };
  writeCheckoutAddresses(getCheckoutAddressStorageKey(user._id), [{
    id: 'address', name: 'Buyer', addressLine1: 'Test street', phone: '9000000000', city: 'Delhi',
    state: 'Delhi', pin: '110001', country: 'India',
  }]);
  api.get.mockResolvedValue({ data: { cart: { items: [
    { productId: { _id: 'item', title: 'Notebook', price: 201, type: 'physical', physical: { stock: 2 } }, qty: 1 },
  ] } } });
  const quote = { couponQuote: 'hash', lines: [{ productId: 'item', eventName: 'Book sale', eventDiscountPaise: 2100 }],
    breakdown: { subtotal: 201, total: 180, platformFee: 0, shippingFee: 0, eventDiscount: 21 } };
  api.post.mockResolvedValueOnce({ data: quote })
    .mockRejectedValueOnce({ response: { status: 409, data: { code: 'QUOTE_CHANGED', message: 'Review the price' } } })
    .mockResolvedValueOnce({ data: { ...quote, lines: [], breakdown: { ...quote.breakdown, eventDiscount: 0, total: 201 } } });
  window.Razorpay = class {};
  await render(<MemoryRouter><AuthContext.Provider value={{ user }}><Checkout /></AuthContext.Provider></MemoryRouter>);
  const pay = () => find('[aria-label="Slide to pay securely with Razorpay"]');
  expect(pay().getAttribute('aria-disabled')).toBe('true');
  await act(async () => { await vi.advanceTimersByTimeAsync(450); });
  expect(host.textContent).toContain('Book sale');
  expect(host.textContent).toContain('TotalRs. 180');
  await act(async () => { pay().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  expect(host.textContent).toContain('Review the price');
  expect(pay().getAttribute('aria-disabled')).toBe('true');
  await act(async () => { await vi.advanceTimersByTimeAsync(450); });
  expect(host.textContent).not.toContain('Book sale');
  expect(host.textContent).toContain('TotalRs. 201');
  expect(pay().getAttribute('aria-disabled')).toBe('false');
});

test('direct checkout sign-in returns to explicit cart review without issuing any checkout requests', async () => {
  await render(<MemoryRouter><AuthContext.Provider value={{ user: null }}><Checkout /></AuthContext.Provider></MemoryRouter>);
  await click('Login');
  expect(consumeRedirectAfterLogin()).toBe('/marketplace?cart=review');
  expect(consumeRedirectAfterLogin()).toBe('');
  expect(api.get).not.toHaveBeenCalled();
  expect(api.post).not.toHaveBeenCalled();
});

const checkoutFor = _id => <MemoryRouter><AuthContext.Provider value={{ user: { _id } }}><Checkout /></AuthContext.Provider></MemoryRouter>;
const deliveryCart = (qty = 1) => ({ data: { cart: { items: [
  { productId: { _id: 'item', title: 'Notebook', price: 100, type: 'physical', physical: { stock: 3 } }, qty },
] } } });
const saveDelivery = _id => writeCheckoutAddresses(getCheckoutAddressStorageKey(_id), [{
  id: 'address', name: 'Buyer', addressLine1: 'Private test street', phone: '9000000000', city: 'Rampur',
  state: 'Uttar Pradesh', pin: '244923', country: 'India',
}]);
const validPrice = total => ({ data: { couponQuote: 'hash', lines: [], breakdown: { subtotal: total,
  shippingFee: 0, platformFee: 0, total } } });
const paymentDisabled = () => find('[aria-label="Slide to pay securely with Razorpay"]').getAttribute('aria-disabled');
const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(450); });

test('a saved address can be corrected by field and never follows the buyer into another account', async () => {
  saveDelivery('district-buyer');
  api.get.mockResolvedValue(deliveryCart());
  api.post.mockRejectedValueOnce({ response: { data: { code: 'INVALID_DELIVERY_ADDRESS',
    field: 'district', message: 'Confirm the delivery district.' } } }).mockResolvedValueOnce(validPrice(100));
  await render(checkoutFor('district-buyer'));
  await tick();
  expect(paymentDisabled()).toBe('true');
  await click('Fix delivery address');
  const input = find('#delivery-district');
  expect(document.activeElement).toBe(input);
  expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(find('#delivery-field-error').textContent).toContain('district');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Rampur');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(input.hasAttribute('aria-invalid')).toBe(false);
  await tick();
  expect(api.post.mock.lastCall[1].shippingAddress.district).toBe('Rampur');
  expect(paymentDisabled()).toBe('false');
  await render(checkoutFor('new-buyer'));
  await tick();
  expect(find('#delivery-addressLine1').value).toBe('');
  expect(host.textContent).not.toContain('Private test street');
  expect(api.post).toHaveBeenCalledTimes(2);
  expect(paymentDisabled()).toBe('true');
});

test('failed reads are recoverable and unconfirmed quantity changes cannot open payment', async () => {
  saveDelivery('quantity-buyer');
  api.get.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(deliveryCart())
    .mockRejectedValueOnce(new Error('lost response')).mockResolvedValueOnce(deliveryCart(2));
  api.post.mockResolvedValueOnce(validPrice(100)).mockResolvedValueOnce(validPrice(200));
  api.patch.mockResolvedValueOnce({});
  await render(checkoutFor('quantity-buyer'));
  expect(host.textContent).not.toContain('Your cart is empty');
  await click('Reload cart');
  await tick();
  expect(paymentDisabled()).toBe('false');
  await act(async () => find('[title="Increase quantity"]').click());
  expect(paymentDisabled()).toBe('true');
  await tick();
  expect(api.patch).toHaveBeenCalledTimes(1);
  expect(api.post).toHaveBeenCalledTimes(1);
  await click('Reload cart');
  await tick();
  expect(api.post.mock.lastCall[1].cartItems[0].qty).toBe(2);
  expect(paymentDisabled()).toBe('false');
});

test('admin can open and cancel the regional invitation editor without saving', async () => {
  api.get.mockResolvedValue({ data: { events: [], regions: ['Delhi'] } });
  await render(<OfferCampaigns admin />);
  await click('New campaign');
  act(() => find('input[type=checkbox]').click());
  expect(find('summary').textContent).toContain('1 selected');
  await click('Cancel');
  expect(find('form')).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
});

test('a cancelled touch slide and a slide completed past expiry never open payment', async () => {
  const open = vi.fn();
  window.Razorpay = class { open() { open(); } on() {} };
  const coupon = { coupons: [{ code: 'AAA' }], holdId: 'hold', couponQuote: 'quote', deadline: Date.now() + 500 };
  await render(<RazorpayButton items={[]} coupon={coupon} />);
  const slider = find('[role=button]');
  slider.getBoundingClientRect = () => ({ left: 0, width: 300 });
  const pointer = async (name, clientX) => act(async () => {
    const e = new MouseEvent(name, { clientX, bubbles: true });
    Object.defineProperties(e, { pointerType: { value: 'touch' }, pointerId: { value: 1 } });
    slider.dispatchEvent(e);
  });
  await pointer('pointerdown', 10);
  await pointer('pointermove', 285);
  expect(slider.textContent).toContain('Release to pay');
  await pointer('pointercancel', 285);
  expect(slider.textContent).toContain('Slide to pay');
  await pointer('pointerdown', 10);
  await pointer('pointermove', 285);
  vi.advanceTimersByTime(501);
  await pointer('pointerup', 285);
  expect(api.post).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});
