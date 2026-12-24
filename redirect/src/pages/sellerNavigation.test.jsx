// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import AddProduct from './AddProduct';
import { loadProductWorkingCopy, getProductWorkingCopyId } from './AddProduct/useProductWorkingCopy';
import SellerDashboard from './SellerDashboard';
import { simulationSite } from '../utils/simulationSite';
import StorePage from './StorePage';
import SellerStoreNavbar from '../components/SellerStoreNavbar';
import MobileAppNav from '../components/MobileAppNav';

vi.mock('../context/AuthContext', async () => ({ AuthContext: (await import('react')).createContext(null) }));
vi.mock('../context/ThemeContext', () => ({ useTheme: () => ({ isDark: false, toggleTheme: vi.fn() }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: text => text, i18n: { language: 'en' } }) }));
vi.mock('../services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), request: vi.fn() } }));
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
    { path: add, element: <AddProduct /> },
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

it('opens seller advertising, keeps Performance upcoming and Add listing on Listings', async () => {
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
    if (label === 'Performance') expect(document.body.textContent).toContain('Coming soon');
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
  expect(Boolean(button('Add banner'))).toBe(user === shop);
  const link = user?.isSeller ? '/seller/dashboard' : '/checkout';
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
