// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import AddProduct from './AddProduct';
import EditProduct from './EditProduct';
import LegacyProductReview from '../components/seller/LegacyProductReview';
import { loadProductWorkingCopy, getProductWorkingCopyId } from './AddProduct/useProductWorkingCopy';
import SellerEarnings from './SellerEarnings';
import SellerEntry from './BecomeASeller';
import SellerDashboard from './SellerDashboard';
import { simulationSite } from '../utils/simulationSite';
import StorePage from './StorePage';
import SellerStoreNavbar from '../components/SellerStoreNavbar';
import MobileAppNav from '../components/MobileAppNav';

vi.mock('../context/AuthContext', async () => ({ AuthContext: (await import('react')).createContext(null) }));
vi.mock('../context/ThemeContext', () => ({ useTheme: () => ({ isDark: false, toggleTheme: vi.fn() }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: text => text, i18n: { language: 'en' } }) }));
vi.mock('../services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), request: vi.fn() } }));
vi.mock('../components/seller/LivingDotfield', () => ({ default: () => null }));
vi.mock('./AddProduct/components/ListingPreviewStage', () => ({
  default: ({ activeType }) => <div data-type={activeType} />,
}));

const shop = { _id: 'owner', username: 'shop', isSeller: true };
const copyId = getProductWorkingCopyId(shop);
const add = '/seller/add-product';
const previous = '/seller/dashboard?section=listings&filter=draft';
let router, root;
const find = selector => document.querySelector(selector);
const button = label => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === label);
const click = async element => {
  expect(element).toBeTruthy();
  await act(async () => element.click());
};
const until = async condition => {
  for (let i = 0; i < 60 && !condition(); i++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  expect(Boolean(condition())).toBe(true);
};

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('matchMedia', vi.fn(query => ({
    matches: query.includes('reduced-motion'), addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })));
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  Element.prototype.scrollIntoView = vi.fn();
  api.get.mockImplementation(async url => {
    if (url === '/seller/dashboard/stats') return { data: { stats: { totalOrders: 1, pendingOrders: 0,
      totalProducts: 1, activeProducts: 1, totalRevenue: 99, revenueByDay: { '2026-10-03': 99 } } } };
    if (url === '/catalog-pilot/availability') throw new Error('Pilot disabled');
    if (url === '/coupons/regions') return { data: { regions: [] } };
    return { data: url === '/seller/store/shop'
      ? { seller: shop, products: [], settings: { storeName: 'My shop' } } : {} };
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  router?.dispose();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

async function mount(location = add, user = shop) {
  router = createMemoryRouter([
    { path: '/seller/earnings', element: <SellerEarnings /> },
    { path: '/become-seller', element: <SellerEntry /> },
    { path: add, element: <AddProduct /> },
    { path: '/seller/edit-product/:id', element: <EditProduct /> },
    { path: '/seller/dashboard', element: <SellerDashboard /> },
    { path: '/store/:username', element: <>
      <SellerStoreNavbar user={user} /><StorePage /><MobileAppNav />
    </> },
    { path: '*', element: <div>Destination</div> },
  ], { initialEntries: [previous, location] });
  await act(async () => root.render(
    <AuthContext.Provider value={{ user, loading: false }}>
      <RouterProvider router={router} />
    </AuthContext.Provider>
  ));
}

async function editListing(title = 'Design service') {
  await mount();
  await until(() => find('input[value="service"]'));
  await click(find('input[value="service"]'));
  await click(button('Continue'));
  const input = find('#product-title');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, title);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('limits hosted simulation to the exact development site and development API', () => {
  const site = 'https://lekhon-development.netlify.app';
  const api = 'https://blog-backend-06c5.onrender.com';
  expect(simulationSite('production', site, api)).toBe(true);
  expect(simulationSite('production', site, '')).toBe(false);
  expect(simulationSite('production', site + '.other.example', api)).toBe(false);
  expect(simulationSite('production', site, api + '.other.example')).toBe(false);
  expect(simulationSite('development', 'https://other.example', api)).toBe(false);
});

it('retries regions, pages coupons without duplicates and sends an explicit pause', async () => {
  const row = { _id: 'one', code: 'FIRST', isActive: true, validUntil: '2030-01-01', discountType: 'flat' };
  let regionAttempts = 0;
  api.get.mockImplementation(async url => {
    if (url === '/coupons/regions') {
      if (!regionAttempts++) throw Error();
      return { data: { regions: ['Kerala'] } };
    }
    if (!url.startsWith('/coupons/seller')) return { data: {} };
    const second = url.endsWith('&page=2');
    return { data: { coupons: second ? [row, { ...row, _id: 'two', code: 'SECOND' }] : [row],
      pagination: { page: second ? 2 : 1, hasMore: !second } } };
  });
  api.patch.mockResolvedValueOnce({ data: { coupon: { ...row, isActive: false } } });
  await mount('/seller/dashboard?section=coupons');
  expect(button('Create coupon').disabled).toBe(true);
  await click(button('Retry regions'));
  expect(button('Create coupon').disabled).toBe(false);
  await click(button('Load more coupons'));
  expect(document.querySelectorAll('[aria-label="Pause FIRST"]')).toHaveLength(1);
  expect(find('[aria-label="Pause SECOND"]')).toBeTruthy();
  await click(find('[aria-label="Pause FIRST"]'));
  expect(api.patch).toHaveBeenCalledWith('/coupons/one/toggle', { isActive: false });
  expect(find('[aria-label="Activate FIRST"]')).toBeTruthy();
});

it('pages invitations and retries the backend estimate before accepting planning terms', async () => {
  const event = { _id: 'event', revision: 3, billable: false, terms: { name: 'Sale', states: [],
    startsAt: '2098-01-01', endsAt: '2099-01-01', minimumBasisPoints: 100, commissionBasisPoints: 200, value: 100 } };
  api.get.mockImplementation(async url => ({ data: url.startsWith('/coupons/invitations') ? {
    events: [event], accepted: [], billingEnabled: false, moreProducts: !url.includes('productPage=2'),
    offers: url.includes('productPage=2') ? [{ offerId: 'offer', approval: 'qc', variantId: 'A',
      title: 'Second page', price: 15000, floor: 9000 }] : [],
  } : {} }));
  api.post.mockRejectedValueOnce(Error()).mockResolvedValueOnce({ data: { estimate: {
    eligible: true, merchandisePaise: 14900, commissionPaise: 2, netPaise: 13525,
  } } }).mockResolvedValueOnce({ data: {} });
  await mount('/seller/dashboard?section=pricing&filter=campaigns');
  await click(button('Next products'));
  const select = find('.offer-workspace select');
  await act(async () => {
    select.value = 'offer';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(button('Accept terms and join').disabled).toBe(true);
  await click(button('Retry estimate'));
  expect(document.body.textContent).toContain('₹135.25');
  await click(button('Accept terms and join'));
  expect(api.post).toHaveBeenLastCalledWith('/coupons/participation', {
    eventId: 'event', revision: 3, billable: false, approval: 'qc', offerId: 'offer', accept: true,
  });
});

it('keeps a production advertising deep link on the upcoming screen without calling the simulator', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  await mount('/seller/dashboard?section=advertising');
  expect(document.body.textContent).toContain('Coming soon');
  expect(document.body.textContent).not.toContain('Simulation only');
  expect(api.request).not.toHaveBeenCalled();
});

it('defaults to Performance and ignores another seller’s shortcut', async () => {
  sessionStorage.setItem('lekhon.seller.mobile-shortcut.someone-else', 'pricing');
  await mount('/seller/dashboard');
  expect(find('.sd-mobile-tabs a:nth-child(4)').textContent).toBe('Performance');
  await click(find('button[aria-label="More seller sections"]'));
  await click(find('dialog a[href*="section=settings"]'));
  expect(find('.sd-mobile-tabs a:nth-child(4)').textContent).toBe('Settings');
  expect(sessionStorage.getItem('lekhon.seller.mobile-shortcut.owner')).toBe('settings');
});

function settingsBackend(request = null) {
  const approved = { status: 'approved', revision: 4, maskedPan: 'ABC****34F', maskedGstin: '19AB********1Z9', state: 'West Bengal', evidence: 'unlinked', payout: { method: 'upi' }, payoutMethod: { type: 'upi', upiId: 'x•••@bank' } };
  api.get.mockImplementation(async url => ({ data: ({
    '/seller/earnings?limit=50': { earnings: [], summary: null, total: 0 },
    '/seller/application/status': { application: approved },
    '/seller/application/status?change=1': { application: request },
    '/seller/settings/details': { details: approved },
    '/seller/settings/inventory': { inventory: { items: [] } },
  })[url] || {} }));
}

it.each([
  ['Verification', '/seller/dashboard?section=advertising'],
  ['Payout details', '/seller/earnings'],
  ['Inventory checks', '/seller/dashboard?section=listings'],
])('navigates from %s with a single browser Back to the same panel', async (label, href) => {
  vi.stubEnv('NODE_ENV', 'production');
  settingsBackend();
  await mount('/seller/dashboard?section=settings');
  await click(button(label));
  const from = router.state.location.search;
  await click([...document.querySelectorAll('.ss-panel a')].find(a => a.getAttribute('href') === href));
  expect(router.state.location.pathname + router.state.location.search).toBe(href);
  await act(async () => router.navigate(-1));
  expect(router.state.location.search).toBe(from);
  expect(find('.ss-tab[aria-current]').textContent).toBe(label);
});

it.each([['Verification', 'PAN and proof'], ['Payout details', 'Payout destination']])('starts a private review inside %s', async (label, first) => {
  settingsBackend();
  await mount('/seller/dashboard?section=settings');
  await click(button(label));
  await click(find('.ss-help a'));
  expect(router.state.location.pathname).toBe('/seller/dashboard');
  expect(find('.ss-step-title h2').textContent).toBe(first);
  expect(find('.ss-fields input').value).toBe('');
  await act(async () => router.navigate(-1));
  expect(find('.ss-tab[aria-current]').textContent).toBe(label);
  expect(find('.ss-help a')).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();
});

const typeValue = (name, value) => act(async () => {
  const input = find('.ss-panel [name=' + name + ']');
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value);
  input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
});

it('shows the saved masked values, focuses bad input, and sends only the proposed phone and reason', async () => {
  settingsBackend();
  await mount('/seller/dashboard?section=settings&panel=details&review=1');
  const summary = find('.ss-approved').textContent;
  for (const value of ['ABC****34F', '19AB********1Z9', '@bank']) expect(summary).toContain(value);
  expect(find('.ss-panel input[type=file]')).toBeNull();
  await click(button('Submit for review'));
  const phone = find('.ss-panel [name=phone]');
  expect(document.activeElement).toBe(phone);
  expect(phone.getAttribute('aria-invalid')).toBe('true');
  await typeValue('phone', '9876543210');
  expect(phone.getAttribute('aria-invalid')).toBe('false');
  await typeValue('changeReason', 'Changed SIM');
  await click(find('.ss-consent input'));
  api.post.mockRejectedValueOnce({ response: { data: { field: 'phone', message: 'Check this number.' } } });
  await click(button('Submit for review'));
  expect(document.activeElement).toBe(phone);
  expect(find('.ss-panel [role=alert]').textContent).toContain('Check this number');
  await typeValue('phone', '9876543211');
  await click(find('.ss-consent input'));
  api.post.mockResolvedValueOnce({ data: { application: { attemptNumber: 1, status: 'submitted', changeScope: 'phone' } } });
  await click(button('Submit for review'));
  const [url, body] = api.post.mock.calls.at(-1);
  expect(url).toBe('/seller/application/changes');
  expect(Object.fromEntries(body)).toEqual({ changeScope: 'phone', phone: '9876543211', changeReason: 'Changed SIM',
    previousAttempt: '0', baseRevision: '4', agreedToTerms: 'true' });
  expect(find('.ss-panel h1').textContent).toBe('Request under review');
});

it('validates the state before sending GST, rejects large files and releases local previews', async () => {
  settingsBackend();
  const release = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:local'; }
    static revokeObjectURL = release;
  });
  await mount('/seller/dashboard?section=settings&panel=verification&review=1');
  await typeValue('changeScope', 'gst');
  await typeValue('state', 'Delhi');
  await typeValue('gstin', '19ABCPD1234F1Z9');
  await click(button('Submit for review'));
  expect(document.activeElement.name).toBe('gstin');
  expect(find('.ss-panel').textContent).toContain('start with 07');
  await typeValue('state', 'West Bengal');
  const input = find('.ss-upload input');
  const upload = size => act(async () => {
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([new Uint8Array(size)], 'proof.jpg', { type: 'image/jpeg' })] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await upload(3145729);
  expect(find('.ss-upload [role=alert]').textContent).toContain('3 MB');
  await upload(3145728);
  expect(find('.ss-upload img').src).toBe('blob:local');
  await click(find('.ss-file-line button'));
  expect(release).toHaveBeenCalledWith('blob:local');
  expect(find('.ss-upload img')).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
});

it('lets a seller leave a legacy full draft for a targeted request only after confirmation', async () => {
  settingsBackend({ status: 'draft', attemptNumber: 3, businessType: 'individual' });
  await mount('/seller/dashboard?section=settings&panel=details&review=1');
  expect(find('[name=changeScope]')).toBeNull();
  await click(button('Withdraw and start over'));
  await click(button('Keep request'));
  expect(api.patch).not.toHaveBeenCalled();
  await click(button('Withdraw and start over'));
  api.patch.mockResolvedValueOnce({ data: { application: { status: 'withdrawn', attemptNumber: 3 } } });
  await click(button('Confirm withdrawal'));
  expect(find('[name=changeScope]').value).toBe('phone');
  expect(find('input[name=panNumber]')).toBeNull();
});

it('sends just a replacement identity file and releases its PDF preview on submission', async () => {
  settingsBackend();
  const release = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:pdf'; }
    static revokeObjectURL = release;
  });
  await mount('/seller/dashboard?section=settings&panel=verification&review=1');
  await typeValue('changeScope', 'identity');
  expect(document.querySelectorAll('.ss-upload')).toHaveLength(1);
  const file = new File(['%PDF-1.4'], 'document.pdf', { type: 'application/pdf' });
  const input = find('input[name=id_proof]');
  await act(async () => {
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await until(() => find('.ss-upload object'));
  expect(api.post).not.toHaveBeenCalled();
  api.post.mockResolvedValueOnce({ data: { application: { attemptNumber: 1, status: 'submitted', changeScope: 'identity' } } });
  await click(find('.ss-consent input'));
  await click(button('Submit for review'));
  const body = api.post.mock.calls.at(-1)[1];
  expect(body.get('id_proof').name).toBe('document.pdf');
  expect(body.get('panNumber')).toBeNull();
  expect(body.get('bank_proof')).toBeNull();
  expect(release).toHaveBeenCalledWith('blob:pdf');
});

it('prevents sending malformed PAN and returns focus to the invalid field', async () => {
  settingsBackend();
  await mount('/seller/dashboard?section=settings&panel=verification&review=1');
  await typeValue('panNumber', 'ABCDE1234F');
  await click(button('Submit for review'));
  expect(api.post).not.toHaveBeenCalled();
  expect(document.activeElement.name).toBe('panNumber');
  expect(document.activeElement.getAttribute('aria-invalid')).toBe('true');
  await typeValue('panNumber', 'ABCPD1234F');
  expect(find('input[name=panNumber]').getAttribute('aria-invalid')).toBe('false');
});

it('keeps files private until confirmation, stops on failed upload and threads revisions on retry', async () => {
  settingsBackend({
    status: 'needs_info', attemptNumber: 2, legalName: 'Local owner', businessType: 'individual',
    phone: '9876543210', tier: 'small', tierDeclaredAt: '2026-01-01', city: 'Local',
    bio: 'Local shop', categories: ['books'], maskedPan: '••••A', payoutMethod: { type: 'upi' },
  });
  await mount('/seller/dashboard?section=settings&panel=payout&review=1');
  const enter = (name, value) => act(async () => {
    const input = find('input[name=' + name + ']');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await enter('upiId', 'example@bank');
  await click(button('Back to payout details'));
  await click(button('Keep editing'));
  expect(find('input[name=upiId]').value).toBe('example@bank');
  await click(button('Continue'));
  await enter('panNumber', 'ABCPD1234F');
  await click(button('Continue'));
  const uploads = document.querySelectorAll('.ss-proof input');
  expect(uploads).toHaveLength(4);
  for (const input of uploads) {
    await act(async () => {
      Object.defineProperty(input, 'files', { value: [new File(['test'], 'sample.jpg', { type: 'image/jpeg' })] });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  await click(button('Continue'));
  expect(find('.ss-step-title h2').textContent).toBe('Review your request');
  expect(find('.ss-panel').textContent).not.toMatch(/example@bank|ABCPD1234F/);
  await click(find('.ss-consent input'));
  expect(api.post).not.toHaveBeenCalled();
  let offline = true;
  api.post.mockImplementation(async (url, body) => {
    if (url === '/seller/apply?change=1') return { data: { application: { status: 'needs_info', revision: 7, attemptNumber: 2 } } };
    if (url === '/seller/application/documents?change=1') {
      if (offline) throw new Error('offline');
      return { data: { revision: Number(body.get('revision')) + 1 } };
    }
    return { data: { application: { status: 'pending', attemptNumber: 3 } } };
  });
  await click(button('Submit for review'));
  expect(api.post).toHaveBeenCalledTimes(2);
  expect(find('.ss-panel [role=alert]')).toBeTruthy();
  offline = false;
  await click(button('Submit for review'));
  expect(api.post.mock.calls.slice(-5, -1).map(([, body]) => body.get('revision'))).toEqual(['7', '8', '9', '10']);
  expect(api.post.mock.calls.at(-1).slice(0, 2)).toEqual(['/seller/application/submit?change=1', { attemptNumber: 3, revision: 11 }]);
  expect(find('.ss-panel h1').textContent).toBe('Request under review');
  expect(find('.ss-panel form')).toBeNull();
});

it('returns to the originating settings panel after discarding private edits', async () => {
  settingsBackend();
  await mount('/seller/dashboard?section=settings&panel=payout');
  await click(find('.ss-help a'));
  const input = find('input[name=upiId]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'test@bank');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => router.navigate(-1));
  await click(button('Discard and leave'));
  await until(() => find('.ss-help a'));
  expect(router.state.location.search).toBe('?section=settings&panel=payout');
  expect(api.post).not.toHaveBeenCalled();
});

it('publishes both storefront files together and leaves account metadata out', async () => {
  const settings = { storeName: 'Books', storeTitle: 'Local', __v: 4, sellerId: 'private', socialLinks: { website: 'https://example.invalid' } };
  api.get.mockImplementation(async url => ({ data: url === '/seller/store/settings' ? { settings } : {} }));
  api.put.mockResolvedValue({ data: { settings } });
  const release = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL(file) { return 'blob:' + file.name; }
    static revokeObjectURL = release;
  });
  await mount('/seller/dashboard?section=settings');
  await click(button('Edit profile'));
  for (const input of document.querySelectorAll('.ss-media input')) {
    await act(async () => {
      const file = new File(['test'], input.getAttribute('aria-label') + '.jpg', { type: 'image/jpeg' });
      Object.defineProperty(input, 'files', { value: [file] });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  expect(document.querySelectorAll('.ss-media img')).toHaveLength(2);
  expect(api.put).not.toHaveBeenCalled();
  await click(button('Save changes'));
  const body = api.put.mock.calls[0][1];
  expect(body.get('revision')).toBe('4');
  expect(body.get('banner').name).toBe('banner.jpg');
  expect(body.get('storeImage').name).toBe('store photo.jpg');
  expect(body.get('socialLinks[website]')).toBe('https://example.invalid');
  expect(body.has('sellerId')).toBe(false);
  expect(release).toHaveBeenCalledTimes(2);
});

it('replaces the legacy change URL and requires a second action to withdraw a pending request', async () => {
  settingsBackend({ status: 'pending', attemptNumber: 5 });
  await mount('/become-seller?change=1');
  expect(find('.ss-panel h1').textContent).toBe('Request under review');
  await click(button('Withdraw request'));
  await click(button('Keep request'));
  expect(api.patch).not.toHaveBeenCalled();
  await act(async () => router.navigate(-1));
  expect(router.state.location.pathname + router.state.location.search).toBe(previous);
});

function resizeSellerWindow(initialWidth) {
  let width = initialWidth;
  const media = new Map();
  vi.stubGlobal('matchMedia', query => {
    if (!media.has(query)) {
      const item = new EventTarget();
      Object.defineProperty(item, 'matches', { get: () => query.includes('reduced-motion') ||
        (query.includes('min-width') && width >= Number(query.match(/(\d+)px/)?.[1])) });
      media.set(query, item);
    }
    return media.get(query);
  });
  return next => act(async () => {
    width = next;
    media.forEach(item => item.dispatchEvent(new Event('change')));
  });
}

it('allows independent tablet and desktop toggles across breakpoints and navigation', async () => {
  const resize = resizeSellerWindow(768);
  settingsBackend();
  await mount('/seller/dashboard?section=settings');
  const toggle = () => find('.sd-rail-head button');
  const expectExpanded = expanded => {
    expect(toggle().getAttribute('aria-label')).toBe(expanded ? 'Collapse sidebar' : 'Expand sidebar');
    expect(toggle().getAttribute('aria-expanded')).toBe(String(expanded));
    expect(find('.seller-workspace').dataset.railCollapsed).toBe(String(!expanded));
  };
  expectExpanded(false);
  await click(toggle());
  expectExpanded(true);
  await resize(1023);
  expectExpanded(true);
  await resize(1024);
  expectExpanded(true);
  await click(toggle());
  expectExpanded(false);
  await resize(1440);
  expectExpanded(false);
  await resize(800);
  expectExpanded(true);
  await click(find('.sd-rail-link[href="/seller/earnings"]'));
  expectExpanded(true);
  await click(toggle());
  expectExpanded(false);
  await resize(767);
  expect(toggle()).toBeNull();
  await resize(768);
  expectExpanded(false);
});

it.each([0, 1, 10, 125])('shows %i pending orders in both rail states without changing counts', async pendingOrders => {
  resizeSellerWindow(900);
  api.get.mockImplementation(async url => ({ data: url === '/seller/dashboard/stats' ? { stats: { pendingOrders } }
    : url === '/social/notifications/unread-count' ? { unreadCount: 3, sellerSections: { listings: 1, settings: 2 } } : {} }));
  await mount('/seller/dashboard?section=settings');
  const orders = find('.sd-rail-link[href*="orders"]');
  const count = () => orders.querySelector('.sd-mobile-badge, .sd-rail-count');
  expect(count()?.textContent).toBe(!pendingOrders ? undefined : pendingOrders === 1 ? '' : String(pendingOrders));
  expect(find('.sd-rail-link[href*="listings"] .sd-mobile-badge').textContent).toBe('');
  expect(find('.sd-rail-link[href*="settings"] .sd-mobile-badge').textContent).toBe('2');
  expect(find('.ss-navigation .sd-mobile-badge')).toBeNull();
  await click(find('.sd-rail-head button'));
  expect(count()?.textContent).toBe(pendingOrders ? String(pendingOrders) : undefined);
  expect(orders.querySelector('.sd-mobile-badge')).toBeNull();
  expect(api.get.mock.calls.filter(([path]) => path === '/seller/dashboard/stats')).toHaveLength(1);
});

it.each([375, 820, 1366])('keeps the order badge on Earnings at %i px without a full revenue report', async width => {
  resizeSellerWindow(width);
  api.get.mockImplementation(async (url, options) => {
    if (url === '/seller/earnings?limit=50') return { data: { earnings: [], summary: null, total: 0 } };
    if (url === '/seller/dashboard/stats' && options?.params?.summary === 'pending') return { data: { stats: { pendingOrders: 10 } } };
    return { data: {} };
  });
  await mount('/seller/earnings');
  const selector = width < 768 ? '.sd-mobile-tab' : '.sd-rail-link';
  const link = find(selector + '[href*="orders"]');
  expect(link.querySelector('.sd-mobile-badge, .sd-rail-count').textContent).toBe('10');
  expect(link.getAttribute('aria-label')).toContain('10 awaiting action');
  expect(api.post).not.toHaveBeenCalled();
});

it.each([0, 1, 10])('matches pending orders in the mobile tabs for %i actions', async pendingOrders => {
  api.get.mockImplementation(async url => ({ data: url === '/seller/dashboard/stats' ? { stats: { pendingOrders } }
    : url === '/social/notifications/unread-count' ? { unreadCount: 16, sellerSections: { listings: 1, payouts: 3, settings: 2 } } : {} }));
  await mount('/seller/dashboard?section=settings');
  const badge = find('.sd-mobile-tab[href*="orders"] .sd-mobile-badge');
  if (!pendingOrders) expect(badge).toBeNull();
  else expect(badge.textContent).toBe(pendingOrders === 1 ? '' : '10');
  expect(find('.sd-mobile-tab[href*="listings"] .sd-mobile-badge').textContent).toBe('');
  expect(find('.sd-mobile-tab[href*="settings"] .sd-mobile-badge').textContent).toBe('2');
  expect(find('button.sd-mobile-tab .sd-mobile-badge').textContent).toBe('3');
  expect(find('.ss-navigation .sd-mobile-badge')).toBeNull();
});

it('puts six settings controls below the top bar, previews the store and saves only public fields', async () => {
  const profile = { storeName: 'My shop', __v: 3, stats: { totalSales: 2 }, sellerId: shop._id };
  api.get.mockImplementation(async url => ({ data: url === '/seller/store/settings' ? { settings: profile } : {} }));
  api.put.mockResolvedValue({ data: { settings: { ...profile, storeName: 'Updated shop', __v: 4 } } });
  await mount('/seller/dashboard?section=settings');
  const bar = find('.sd-topbar + nav[aria-label="Seller settings"]');
  expect(bar.querySelectorAll('button')).toHaveLength(6);
  expect(find('.ss-panel h1').textContent).toBe('My shop');
  expect(find('#sd-store-name')).toBeNull();
  await click(button('Edit profile'));
  const update = async value => act(() => {
    const name = find('#sd-store-name');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(name, value);
    name.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await update('Discard me');
  await click(button('Cancel'));
  expect(find('.ss-panel h1').textContent).toBe('My shop');
  expect(api.put).not.toHaveBeenCalled();
  await click(button('Edit profile'));
  await update('Updated shop');
  await click(button('Save changes'));
  expect(api.put.mock.calls[0][1]).toMatchObject({ storeName: 'Updated shop', revision: 3 });
  expect(api.put.mock.calls[0][1]).not.toHaveProperty('stats');
  expect(api.put.mock.calls[0][1]).not.toHaveProperty('sellerId');
  expect(find('.ss-panel h1').textContent).toBe('Updated shop');
  expect(find('#sd-store-name')).toBeNull();
});

it('keeps the last More destination beside Listings, including after Back and direct links', async () => {
  await mount('/seller/dashboard?section=coupons');
  const tabs = () => [...document.querySelectorAll('.sd-mobile-tab')].map(tab => tab.textContent);
  const choose = async id => {
    await click(find('button[aria-label="More seller sections"]'));
    await click(find('dialog a[href*="section=' + id + '"]'));
    expect(find('dialog[open]')).toBeNull();
    expect(find('.sd-mobile-tab[aria-current="page"]').href).toContain('section=' + id);
  };
  expect(tabs()).toEqual(['Home', 'Orders', 'Listings', 'Pricing & Offers', 'More']);
  await click(find('.sd-mobile-tab[href="/seller/dashboard"]'));
  expect(tabs()[3]).toBe('Pricing & Offers');
  await click(find('.sd-mobile-tab[href*="pricing"]'));
  await choose('settings');
  expect(tabs()[3]).toBe('Settings');
  await act(async () => router.navigate(-1));
  expect(tabs()[3]).toBe('Pricing & Offers');
  await choose('performance');
  expect(tabs()).toEqual(['Home', 'Orders', 'Listings', 'Performance', 'More']);
  await choose('pricing');
  await click(find('button[aria-label="More seller sections"]'));
  expect(find('dialog a[href="/seller/earnings"]')).toBeTruthy();
  await act(async () => find('dialog').dispatchEvent(new Event('cancel', { cancelable: true })));
  expect(tabs()[3]).toBe('Pricing & Offers');
});

it('opens seller advertising and performance and keeps Add listing on Listings', async () => {
  vi.stubEnv('NODE_ENV', 'development');
  api.request.mockImplementation(async ({ url }) => ({ data: {
    simulation: true, servingEnabled: false, billingEnabled: false,
    result: url.endsWith('/account') ? { checks: { eligible: false } } : { items: [] },
  } }));
  await mount('/seller/dashboard');
  expect(find('.sd-topbar-store')).toBeTruthy();
  expect(find('.sd-topbar-left').textContent).not.toContain('Home');
  expect(find('a[href="/seller/add-product"]')).toBeNull();
  for (const label of ['Advertising', 'Performance', 'Listings']) {
    await click(find('.sd-rail-link[aria-label="' + label + '"]'));
    if (label === 'Advertising') {
      expect(document.body.textContent).toContain('Simulation only');
      expect(document.body.textContent).toContain('Verification required');
      expect(button('New campaign').disabled).toBe(true);
      expect(document.body.textContent).not.toContain('Coming soon');
    }
    if (label === 'Performance') expect(document.body.textContent).toContain('Daily sales');
  }
  expect([...document.querySelectorAll('.sd-listing-actions a')].map(a => a.textContent.trim()))
    .toEqual(['Product verification', 'Add listing']);
});

it('previews all four types and uses Back to return to the previous history entry', async () => {
  await mount();
  await until(() => button('Back'));
  for (const type of ['physical', 'digital', 'service', 'external']) {
    await click(find('input[value="' + type + '"]'));
    expect(find('[data-type]').dataset.type).toBe(type);
  }
  window.history.replaceState({ idx: 1 }, '');
  await click(button('Back'));
  window.history.replaceState(null, '');
  expect(router.state.location.search).toBe('?section=listings&filter=draft');
});

it('keeps editing, saves locally before leaving, restores, then discards on browser Back', async () => {
  await editListing();
  await click(find('.sd-rail-link[aria-label="Home"]'));
  expect(find('dialog[open]')).toBeTruthy();
  await click(button('Keep editing'));
  expect(find('#product-title').value).toBe('Design service');
  await click(find('.sd-mobile-tabs a[href*="orders"]'));
  await click(button('Save on this device and leave'));
  await until(() => router.state.location.search === '?section=orders');
  expect(api.post).not.toHaveBeenCalled();
  expect((await loadProductWorkingCopy(copyId)).form.title).toBe('Design service');
  expect(await loadProductWorkingCopy(getProductWorkingCopyId({ id: 'other' }))).toBeNull();
  await act(async () => router.navigate(-1));
  await until(() => find('#product-title'));
  expect(find('#product-title').value).toBe('Design service');
  await act(async () => router.navigate(-1));
  await click(button('Discard and leave'));
  await until(() => router.state.location.search === '?section=listings&filter=draft');
  expect(await loadProductWorkingCopy(copyId)).toBeNull();
});

it('stays on failed saves and resumes the selected link only after a successful server draft', async () => {
  await editListing();
  await click(find('summary'));
  await click(find('details button'));
  await until(() => find('[aria-label="Saved on this device"]'));
  api.post.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({ data: { product: { _id: 'draft' } } });
  const tryDraft = async () => {
    await click(find('a[href="/help/article/add-and-save-product"]'));
    await click(button('Save as a draft and leave'));
  };
  await tryDraft();
  expect(router.state.location.pathname).toBe(add);
  expect(document.body.textContent).toContain('Failed to save');
  expect((await loadProductWorkingCopy(copyId)).form.type).toBe('service');
  await tryDraft();
  await until(() => router.state.location.pathname === '/help/article/add-and-save-product');
  expect(api.post).toHaveBeenCalledTimes(2);
  expect(api.post.mock.calls[1][1].get('status')).toBe('draft');
  expect(await loadProductWorkingCopy(copyId)).toBeNull();
});

it('preserves the form on invalid draft or unavailable device storage', async () => {
  await editListing('');
  await click(button('Cancel'));
  await click(button('Save as a draft and leave'));
  expect(document.body.textContent).toContain('Product title is required');
  vi.stubGlobal('indexedDB', undefined);
  await click(button('Cancel'));
  await click(button('Save on this device and leave'));
  expect(document.body.textContent).toContain('Local product save is not available');
  expect(router.state.location.pathname).toBe(add);
  expect(api.post).not.toHaveBeenCalled();
});

it.each([shop, { _id: 'buyer', username: 'shop' }, { _id: 'second', isSeller: true, username: 'other' }, null])('uses role-specific store navigation for %o', async user => {
  await mount({ pathname: '/store/shop', state: { fromSellerDashboard: true, returnTo: previous } }, user);
  expect(find('h1').textContent).toBe('My shop');
  expect(button('Add banner')).toBeUndefined();
  expect(find('input[type=file]')).toBeNull();
  expect(document.body.textContent).not.toContain('Store banner guide');
  const link = user === shop ? '/seller/dashboard' : '/checkout';
  expect(find('.sd-store-bar a[href="' + link + '"]')).toBeTruthy();
  expect(find('.sd-store-tabs a[href="' + link + '"]')).toBeTruthy();
  await click(find('[aria-label="Open store menu"]'));
  expect(Boolean(find('dialog a[href="/seller/dashboard?section=listings"]'))).toBe(Boolean(user?.isSeller));
  expect(Boolean(find('dialog a[href="/login"]'))).toBe(!user);
  await click(find('[aria-label="Close menu"]'));
  if (user === shop) {
    await click(button('Back to Seller Dashboard'));
    expect(router.state.location.search).toBe('?section=listings&filter=draft');
  }
});

it('keeps editing on native dialog cancel and preserves the original destination on a double click', async () => {
  await editListing();
  await click(button('Preview listing'));
  await click(find('[aria-label="Mobile preview"]'));
  expect(find('[aria-label="Mobile preview"]').getAttribute('aria-pressed')).toBe('true');
  await act(async () => find('dialog').dispatchEvent(new Event('cancel', { cancelable: true })));
  expect(find('dialog')).toBeNull();
  await click(button('Back'));
  await act(async () => find('dialog').dispatchEvent(new Event('cancel', { cancelable: true })));
  expect(router.state.location.pathname).toBe(add);
  await click(find('[aria-label="More seller sections"]'));
  await click(find('dialog a[href="/store/shop"]'));
  let finish;
  api.post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const draft = button('Save as a draft and leave');
  await act(async () => { draft.click(); draft.click(); });
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(router.state.location.pathname).toBe(add);
  await act(async () => finish({ data: { product: { _id: 'one' } } }));
  await until(() => router.state.location.pathname === '/store/shop');
  expect(button('Back to Seller Dashboard')).toBeUndefined();
});

it('keeps a successful direct draft save from triggering a second leave prompt', async () => {
  await editListing();
  api.post.mockResolvedValueOnce({ data: { product: { _id: 'draft' } } });
  await click(find('summary'));
  await click(find('details button:last-child'));
  await until(() => router.state.location.pathname === '/seller/dashboard');
  expect(find('dialog[open]')).toBeNull();
  expect(api.post).toHaveBeenCalledTimes(1);
});

it('allows retrying a temporary store error and keeps guest controls separate', async () => {
  api.get.mockRejectedValueOnce(new Error('Disconnected'));
  await mount('/store/shop', null);
  await click(button('Try again'));
  expect(find('h1').textContent).toBe('My shop');
  expect(button('Add banner')).toBeUndefined();
});

it('ignores touch hover and allows keyboard focus to follow the selected type', async () => {
  await mount();
  await until(() => find('input[value="digital"]'));
  const digital = find('input[value="digital"]');
  const hover = async pointerType => act(async () => {
    digital.dispatchEvent(Object.assign(new Event('pointerover', { bubbles: true }), { pointerType }));
  });
  await hover('touch');
  expect(find('[data-type]').dataset.type).toBe('physical');
  await hover('mouse');
  expect(find('[data-type]').dataset.type).toBe('digital');
  await act(async () => find('input[value="physical"]').focus());
  expect(find('[data-type]').dataset.type).toBe('physical');
});

it('draws the background without a continuous animation when reduced motion is enabled', async () => {
  const { default: Dotfield } = await vi.importActual('../components/seller/LivingDotfield');
  const context = Object.fromEntries(['fillRect', 'setTransform', 'beginPath', 'moveTo', 'lineTo', 'closePath', 'fill'].map(k => [k, vi.fn()]));
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 390, height: 844 });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const frame = vi.spyOn(window, 'requestAnimationFrame');
  await act(async () => root.render(<Dotfield />));
  expect(context.fillRect).toHaveBeenCalled();
  expect(frame).not.toHaveBeenCalled();
});

it('keeps a device copy if deletion fails and expires it after one hour', async () => {
  await editListing();
  await click(find('summary'));
  await click(find('details button'));
  await until(() => find('[aria-label="Saved on this device"]'));
  const storage = indexedDB;
  vi.stubGlobal('indexedDB', undefined);
  await click(button('Cancel'));
  await click(button('Discard and leave'));
  expect(document.body.textContent).toContain('Could not remove the saved copy');
  expect(router.state.location.pathname).toBe(add);
  vi.stubGlobal('indexedDB', storage);
  const copy = await loadProductWorkingCopy(copyId);
  expect(copy.form.title).toBe('Design service');
  vi.spyOn(Date, 'now').mockReturnValue(copy.savedAt + 3600001);
  expect(await loadProductWorkingCopy(copyId)).toBeNull();
});

it('waits for the backend workflow and reuses a physical draft key only on unchanged retries', async () => {
  let ready = false;
  api.get.mockImplementation(async url => ({ data: url.endsWith('product-templates') && ready
    ? { physicalWorkflow: 'review', templates: [] } : {} }));
  await mount();
  await until(() => find('input[value="physical"]'));
  await click(find('input[value="physical"]'));
  await click(button('Continue'));
  await act(async () => {
    const category = find('#primary-category');
    category.selectedIndex = 1;
    category.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click(button('Continue'));
  const title = async value => act(async () => {
    const field = find('#product-title');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await title('My notebook');
  const save = async () => {
    await click(find('summary.sd-btn-secondary'));
    await click([...document.querySelectorAll('details button')].find(b => b.textContent.includes('Save as a draft')));
  };
  await save();
  expect(api.post).not.toHaveBeenCalled();
  ready = true;
  await click(button('Retry'));
  api.post.mockRejectedValue(new Error('offline'));
  await save();
  await save();
  await title('Revised notebook');
  await save();
  const forms = api.post.mock.calls.map(([, body]) => body);
  expect(forms).toHaveLength(3);
  expect(forms[0].get('status')).toBe('draft');
  expect(JSON.parse(forms[0].get('declarations')).rows[0].id).toBe('default');
  expect(forms[0].get('requestKey')).toBeTruthy();
  expect(forms[1].get('requestKey')).toBe(forms[0].get('requestKey'));
  expect(forms[2].get('requestKey')).not.toBe(forms[0].get('requestKey'));
});

it('routes active legacy edits to inventory review and keeps the regular edit form untyped', async () => {
  api.get.mockImplementation(async url => ({ data: url.endsWith('/product-templates')
    ? { physicalWorkflow: 'review', templates: [{ key: 'gaming-mouse-v1', category: 'electronics' }] }
    : { product: { type: 'physical', title: 'Old mouse', category: ['Electronics'], status: 'active', physical: {} } } }));
  await mount('/seller/edit-product/old');
  const links = [...document.links].map(link => link.getAttribute('href'));
  expect(links, document.body.textContent.slice(0, 300)).toContain('/seller/dashboard?section=settings&panel=inventory');
  expect(find('#product-template')).toBeNull();
  expect(find('#primary-category').value).toBe('Electronics');
});

it('keeps legacy catalogue proposals separate when switching types and submits only the selected facts', async () => {
  const templates = [
    { key: 'gaming-mouse-v1', label: 'Gaming mouse', subcategory: 'Computer accessories',
      fields: [{ key: 'connection', label: 'Connection', type: 'enum', values: ['Wired', 'Wireless'], required: true }] },
    { key: 'rechargeable-torch-v1', label: 'Rechargeable torch', subcategory: 'Lighting',
      savedValues: { chargeMethod: 'USB' }, fields: [
        { key: 'chargeMethod', label: 'Charging method', type: 'enum', values: ['USB'], required: true },
        { key: 'replaceableBattery', label: 'Replaceable battery', type: 'boolean' }] },
  ].map(t => ({ ...t, department: 'Tech', primary: 'Electronics' }));
  api.get.mockResolvedValue({ data: { category: 'Electronics', version: 'snapshot', revision: 0,
    states: [], reclassify: true, templates, product: { title: 'Sample product', countryOfOrigin: 'India',
      images: [], variants: [] } } });
  api.post.mockResolvedValue({ data: { submitted: true } });
  await act(async () => root.render(<LegacyProductReview item={{ id: 'sample' }} close={() => {}} />));
  const select = async (index, value) => act(async () => {
    const control = document.querySelectorAll('select')[index];
    control.value = value;
    control.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(find('select').value).toBe('');
  await select(0, templates[0].key);
  await select(1, 'Wireless');
  await select(0, templates[1].key);
  expect(document.body.textContent).toContain('Tech / Electronics / Lighting / Rechargeable torch');
  expect(document.querySelectorAll('select')[1].value).toBe('USB');
  await select(2, 'No');
  await select(0, templates[0].key);
  expect(document.querySelectorAll('select')[1].value).toBe('Wireless');
  await select(0, templates[1].key);
  expect(document.querySelectorAll('select')[2].value).toBe('No');
  expect(api.post).not.toHaveBeenCalled();
  const fill = (control, value) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value').set.call(control, value);
    control.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await select(3, 'no');
  await select(4, 'single');
  await fill(find('input[placeholder="IN"]'), 'IN');
  await fill(find('input[maxlength="500"]'), 'One torch');
  await fill(find('input[maxlength="6"]'), '110001');
  await fill(find('textarea'), '110001');
  for (const dimension of document.querySelectorAll('input[type=number][min="1"]')) await fill(dimension, '30');
  for (const confirmation of document.querySelectorAll('input[type=checkbox]')) await click(confirmation);
  await click(button('Submit for QC'));
  expect(api.post).toHaveBeenCalledWith('/moderation/seller/legacy/sample', expect.objectContaining({
    declarations: expect.objectContaining({ templateKey: 'rechargeable-torch-v1', confirmElectronics: true }),
    catalogueAttributes: { chargeMethod: 'USB', replaceableBattery: 'No' },
  }));
});

it('restores the physical type after a template retry and saves edits to the same reviewed draft', async () => {
  let attempts = 0;
  api.get.mockImplementation(async url => {
    if (url === '/marketplace/seller/product-templates') {
      if (!attempts++) throw new Error('offline');
      return { data: { templates: [{ key: 'gaming-mouse-v1', label: 'Gaming mouse', category: 'electronics',
        department: 'Tech', subcategory: 'Computer accessories', singleCategory: true, fields: [
          { key: 'connection', label: 'Connection', type: 'enum', values: ['Wired', 'Wireless'], required: true },
        ] }] } };
    }
    return { data: {
      product: { type: 'physical', category: ['Electronics'], title: 'Local mouse', physical: {},
        specifications: [{ key: 'connection', value: 'Wired' }] },
      review: { revision: 2, baseStock: [], declarations: { templateKey: 'gaming-mouse-v1' } },
    } };
  });
  api.put.mockRejectedValueOnce(new Error('offline'));
  await mount('/seller/edit-product/draft');
  await until(() => button('Retry'));
  await click(button('Retry'));
  await until(() => find('#template-connection'));
  expect(find('#product-template').value).toBe('gaming-mouse-v1');
  const connection = find('#template-connection');
  expect(connection.value).toBe('Wired');
  await act(async () => {
    connection.value = 'Wireless';
    connection.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click(button('Save Draft'));
  const body = api.put.mock.calls[0][1];
  expect(body.get('templateKey')).toBe('gaming-mouse-v1');
  expect(JSON.parse(body.get('declarations')).templateKey).toBe(body.get('templateKey'));
  expect(JSON.parse(body.get('specifications'))).toEqual([{ key: 'Connection', value: 'Wireless' }]);
});

it('reopens the reviewed draft and keeps identity, revision and dimensions on an incomplete save', async () => {
  api.get.mockResolvedValue({ data: {
    product: { type: 'physical', title: 'Private draft', searchKeywords: ['খাতা'],
      listingIdentity: { brand: 'LumenPaper', modelNumber: 'INK11' }, physical: { dimensions: { l: 10 } } },
    review: { revision: 2, baseStock: [], declarations: { manufacturer: 'Paper mill' } },
  } });
  api.put.mockRejectedValueOnce(new Error('offline'));
  await mount('/seller/edit-product/draft');
  expect(find('#edit-product-brand').value).toBe('LumenPaper');
  expect(find('#edit-product-manufacturer').value).toBe('Paper mill');
  expect(button('Submit for QC')).toBeTruthy();
  await click(button('Save Draft'));
  const body = api.put.mock.calls[0][1];
  expect(body.get('modelNumber')).toBe('INK11');
  expect(body.get('revision')).toBe('2');
  expect(body.has('searchKeywords')).toBe(false);
  expect(JSON.parse(body.get('physical')).dimensions).toEqual({ l: 10 });
});

it('keeps category selection and the physical listing stepper inside the seller workspace', async () => {
  await mount();
  await until(() => find('input[value="physical"]'));
  await click(find('input[value="physical"]'));
  await click(button('Continue'));
  expect(router.state.location.pathname).toBe(add);
  expect(find('.seller-workspace #category-heading'), document.body.textContent).toBeTruthy();
  expect(find('[aria-label="Listing steps"] [aria-current="step"]')).toBeTruthy();
  await click(button('Change product type'));
  await click(button('Back'));
  expect(find('#category-heading')).toBeTruthy();
  await click(find('.sd-rail-link[aria-label="Advertising"]'));
  expect(document.activeElement.textContent.trim()).toBe('Keep editing');
});

async function mountListings(rows) {
  const products = rows.map((row, i) => ({
    _id: String(i), slug: 'item-' + i, title: 'Item ' + i, type: 'physical',
    status: 'active', physical: { stock: 20 }, price: 500, ...row,
  }));
  api.get.mockImplementation(async url => ({
    data: url.startsWith('/marketplace/seller/products') ? { products } : {},
  }));
  await mount('/seller/dashboard?section=listings');
  return [...document.querySelectorAll('.sd-notched-card')];
}

it('shows a single star and the rating count beside the type, including unrated products', async () => {
  const cards = await mountListings([
    {}, { type: 'digital', averageRating: 4.6, reviewCount: 128 },
    { status: 'draft', averageRating: 4, reviewCount: 0 },
  ]);
  const ratings = cards.map(card => card.querySelector('.sd-listing-meta .sd-listing-rating'));
  expect(ratings.map(row => row.textContent.trim())).toEqual(['0 (0)', '4.6 (128)', '0 (0)']);
  for (const row of ratings) expect(row.querySelectorAll('svg')).toHaveLength(1);
  expect(ratings[1].getAttribute('aria-label')).toBe('4.6 out of 5 stars, 128 reviews');
});

it('groups the available actions in order without placeholders for disabled actions', async () => {
  const cards = await mountListings([
    {}, { type: 'digital' }, { status: 'draft' }, { status: 'paused', type: 'service' },
    { status: 'draft', qcManaged: true }, { reviewOpen: true }, { reviewOpen: true, status: 'draft' },
  ]);
  const groups = cards.map(card => card.querySelector('.sd-card-action-group'));
  expect(groups.map(group => group.children.length)).toEqual([6, 5, 4, 3, 2, 1, 0]);
  expect([...groups[0].children].map(action => action.title)).toEqual([
    'View listing in Marketplace', 'Edit listing', 'Request price increase', 'Restock', 'Pause listing', 'Delete listing',
  ]);
  for (const group of groups) {
    for (const action of group.children) expect(action.getAttribute('aria-label')).toBeTruthy();
  }
  expect(groups[1].textContent).not.toContain('Restock');
  expect(groups[4].textContent).not.toContain('Restock');
  expect(groups[5].firstElementChild.title).toBe('View listing in Marketplace');
});

it('uses enabled variants for stock and price and opens the existing restock dialog', async () => {
  const cards = await mountListings([
    { variantListings: [
      { id: 's', price: 550, stock: 2 }, { id: 'm', price: 400, stock: 3 },
      { id: 'l', price: 700, stock: 12, active: false },
    ] },
    { physical: { stock: 0 } }, { physical: { stock: 6 } },
  ]);
  const stats = cards[0].querySelector('.sd-listing-metrics');
  expect(stats.querySelector('dd').textContent).toBe('₹400.00 – ₹550.00');
  expect(stats.querySelector('[data-stock="low"]').textContent).toBe('5');
  expect(cards[1].querySelector('[data-stock="empty"]').textContent).toBe('0');
  expect(cards[2].querySelector('[data-stock]')).toBeNull();
  expect(stats.querySelector('button')).toBeNull();
  const restock = cards[0].querySelector('.sd-card-action-group [title="Restock"]');
  await click(restock);
  expect(restock.dataset.active).toBe('true');
  const dialog = find('dialog[aria-label="Restock listing"]');
  expect(dialog.textContent).toContain('Item 0');
  expect([...dialog.querySelectorAll('option')].map(option => option.value)).toEqual(['', 's', 'm']);
  expect(button('Add stock').disabled).toBe(true);
  expect(api.post).not.toHaveBeenCalled();
});

it('keeps status filtering and search usable together', async () => {
  await mountListings([{}, { status: 'paused' }, { status: 'paused' }]);
  const paused = find('[name="seller-listing-filter"][value="paused"]');
  await act(async () => paused.focus());
  expect(document.activeElement).toBe(paused);
  await click(paused);
  expect(document.querySelectorAll('.sd-notched-card')).toHaveLength(2);
  const search = find('[aria-label="Search listings"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'Item 2');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.querySelectorAll('.sd-notched-card')).toHaveLength(1);
  expect(find('.sd-listing-title').textContent).toBe('Item 2');
  await click(find('[aria-label="Clear search"]'));
  expect(document.querySelectorAll('.sd-notched-card')).toHaveLength(2);
});

it('shows current price above seller limits and fills the thumbnail frame', async () => {
  const [card, empty] = await mountListings([
    { price: 400, compareAtPrice: 600, floorPricePaise: 35050, thumbnail: '/image/product.png' }, {},
  ]);
  expect(card.querySelector('.sd-listing-metrics dd').textContent).toBe('₹400.00');
  expect(card.querySelector('.sd-price-limits').textContent).toBe('MRP ₹600.00Floor ₹350.50');
  expect(empty.querySelector('.sd-price-limits').textContent).toBe('MRP —Floor —');
  expect(card.querySelector('.sd-listing-image img.object-cover')).toBeTruthy();
});
