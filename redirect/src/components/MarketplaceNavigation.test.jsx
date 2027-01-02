// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext';
import HomeNavbar from './HomeNavbar';
import MobileAppNav from './MobileAppNav';
import Marketplace from '../pages/Marketplace';
import api from '../services/api';

vi.mock('../services/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('./CatalogPilotLink', () => ({ useCatalogPilotAvailability: () => 'unavailable' }));
vi.mock('./CartDrawer', () => ({ default: () => null }));
vi.mock('./SponsoredProducts', () => ({ BrowseSponsored: () => null }));
vi.mock('./ProductCard', () => ({ default: () => null }));
vi.mock('./CatalogueShowcase', () => ({ default: () => null }));
vi.mock('./MarketplaceState', () => ({ default: () => null }));
vi.mock('../context/AuthContext', async () => ({ AuthContext: (await import('react')).createContext({}) }));
vi.mock('../context/ThemeContext', () => ({ useTheme: () => ({ isDark: false }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: value => value, i18n: { language: 'en' } }) }));
vi.mock('./AnimatedLogo', () => ({ default: () => null }));
vi.mock('./HomeNotificationsPopup', () => ({ default: () => null }));
vi.mock('./LanguageSelector', () => ({ default: () => null }));
vi.mock('./Avatar', () => ({ default: () => null }));

let host, root;
const seller = { username: 'test-shop', isSeller: true };
const mount = (user, path = '/marketplace/?q=lamp') => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(
    <MemoryRouter initialEntries={[path]}>
      <AuthContext.Provider value={{ user }}>
        <HomeNavbar user={user} />
        <MobileAppNav />
      </AuthContext.Provider>
    </MemoryRouter>
  ));
};
afterEach(() => {
  act(() => root.unmount());
  if (HTMLDialogElement.prototype.showModal === openDialog) delete HTMLDialogElement.prototype.showModal;
  if (HTMLDialogElement.prototype.close === closeDialog) delete HTMLDialogElement.prototype.close;
  host.remove();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const select = selector => document.querySelector(selector);
it('refreshes private picks on save without repeating the wallet request or leaking old results on account change', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  const renderBuyer = id => act(async () => {
    root.render(<MemoryRouter initialEntries={['/marketplace']}>
      <AuthContext.Provider value={{ user: { _id: id } }}><Marketplace /></AuthContext.Provider>
    </MemoryRouter>);
  });
  const picks = { data: { personalization: { recommendedProducts: [{ _id: 'pick' }] } } };
  let finish;
  let reads = 0;
  api.post.mockReset().mockResolvedValue({ data: {} });
  api.get.mockReset().mockImplementation(async url => {
    if (url === '/marketplace') return { data: { total: 1, products: [{ _id: 'visible', title: 'Lamp' }] } };
    if (url === '/marketplace/personalization') {
      reads++;
      if (reads === 1) return picks;
      if (reads === 2) return new Promise(resolve => { finish = resolve; });
    }
    return { data: {} };
  });
  await renderBuyer('first');
  expect(host.textContent).toContain('For you');
  await act(async () => {
    window.dispatchEvent(new CustomEvent('lekhon:saved-items-updated', {
      detail: { type: 'product', id: 'pick', saved: true },
    }));
  });
  expect(reads).toBe(2);
  expect(host.textContent).not.toContain('For you');
  expect(api.post.mock.calls.filter(([path]) => path === '/lekhorin/wallet')).toHaveLength(1);
  await renderBuyer('second');
  await act(async () => finish(picks));
  expect(reads).toBe(3);
  expect(host.textContent).not.toContain('For you');
});

const press = selector => act(async () => select(selector).click());
const pick = text => act(async () => [...document.querySelectorAll('.marketplace-filter-chip')]
  .find(button => button.textContent.trim() === text).click());
const enter = (selector, value) => act(async () => {
  const input = select(selector);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const filterButton = '[aria-label="Open marketplace filters"]';
const minimum = '[aria-label="Min Price Rs."]';
const apply = '.marketplace-filter-apply';
const reads = () => api.get.mock.calls.filter(([path]) => path === '/marketplace').map(([, config]) => config.params);
function openDialog() { this.open = true; }
function closeDialog() { this.open = false; }
const browse = async (path, handler) => {
  HTMLDialogElement.prototype.showModal ??= openDialog;
  HTMLDialogElement.prototype.close ??= closeDialog;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  api.get.mockReset().mockImplementation(async (url, { params } = {}) => {
    if (url !== '/marketplace') return { data: {} };
    if (handler) return handler(params);
    const trail = params.category ? ['Tech', 'Audio'].slice(0, params.category === 'Tech' ? 1 : 2) : [];
    const label = ['Tech', 'Audio'][trail.length];
    return { data: { total: 1, products: [{ _id: 'fixture', title: 'Headphones', category: ['Page only'] }],
      navigation: { trail, categories: label ? [{ label, count: 1 }] : [] } } };
  });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  const history = {};
  function Results() {
    history.go = useNavigate();
    history.params = new URLSearchParams(useLocation().search);
    return <><HomeNavbar user={null} /><Marketplace /></>;
  }
  await act(async () => root.render(
    <MemoryRouter initialEntries={[path]}>
      <AuthContext.Provider value={{ user: null }}><Results /></AuthContext.Provider>
    </MemoryRouter>
  ));
  return history;
};

it('uses server categories, preserves search and restores filters through history', async () => {
  const history = await browse('/marketplace?q=audio&source=store');
  expect(reads()[0]).toMatchObject({ search: 'audio', sort: 'relevance', includeCategories: 'true' });
  expect(select('.marketplace-category-chip').textContent).toContain('Tech');
  await press('.marketplace-category-chip');
  await press('.marketplace-category-chip');
  expect(reads().at(-1)).toMatchObject({ category: 'Audio', search: 'audio' });
  expect(select('[aria-label="Category breadcrumb"]').textContent).toContain('Tech');
  await press(filterButton);
  await pick('4+');
  await pick('Price: Low to High');
  await enter(minimum, '42.50');
  expect(reads()).toHaveLength(3);
  await press(apply);
  expect(reads()).toHaveLength(4);
  expect(reads().at(-1)).toMatchObject({ sort: 'price', order: 'asc', rating: '4', minPrice: '42.50', category: 'Audio' });
  expect(history.params.get('source')).toBe('store');
  await act(async () => history.go(-1));
  expect(reads().at(-1).minPrice).toBeUndefined();
  await act(async () => history.go(-1));
  expect(reads().at(-1).category).toBe('Tech');
  await act(async () => history.go(2));
  expect(reads().at(-1)).toMatchObject({ category: 'Audio', rating: '4', minPrice: '42.50' });
  await press('.marketplace-results-bar__clear');
  expect(history.params.toString()).toBe('source=store');
  expect(reads().at(-1).sort).toBe('newest');
});

it('rejects reversed prices locally, discards drafts and sorts within a collection', async () => {
  await browse('/marketplace?collection=bestsellers&category=Tech');
  expect(reads()[0]).toMatchObject({ sort: 'popular', collection: 'bestsellers', category: 'Tech' });
  await press(filterButton);
  await enter(minimum, '60');
  await enter('[aria-label="Max Price Rs."]', '50');
  await press(apply);
  expect(document.activeElement).toBe(select(minimum));
  expect(select(minimum).getAttribute('aria-invalid')).toBe('true');
  await press('[aria-label="Close filters"]');
  await press(filterButton);
  expect(select(minimum).value).toBe('');
  await pick('Newest');
  expect(reads()).toHaveLength(1);
  await press(apply);
  expect(reads().at(-1)).toMatchObject({ collection: 'bestsellers', sort: 'newest', category: 'Tech' });
});

it('keeps a pending suggestion alive across its own URL update and cancels it on Back', async () => {
  const history = await browse('/marketplace');
  await press('.marketplace-category-chip');
  vi.useFakeTimers();
  let signal;
  const original = api.get.getMockImplementation();
  api.get.mockImplementation((path, config) => {
    if (path !== '/marketplace/suggestions') return original(path, config);
    signal = config.signal;
    return new Promise(() => {});
  });
  await enter('.marketplace-search__input', 'speaker');
  await act(async () => vi.advanceTimersByTimeAsync(1600));
  expect(reads().at(-1)).toMatchObject({ category: 'Tech', search: 'speaker', sort: 'relevance' });
  expect(signal?.aborted).toBe(false);
  await act(async () => history.go(-1));
  expect(signal.aborted).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(1600));
  expect(history.params.toString()).toBe('');
  expect(select('.marketplace-search__input').value).toBe('');
});

it('discards a late first page after changing category', async () => {
  let resolve;
  const history = await browse('/marketplace?category=Tech', params => {
    if (params.category) return new Promise(done => { resolve = done; });
    return { data: { products: [], total: 0 } };
  });
  await act(async () => history.go('/marketplace'));
  await act(async () => resolve({ data: { total: 9, products: [], navigation: {
    categories: [{ label: 'Stale', count: 9 }], trail: ['Tech'],
  } } }));
  expect(select('.marketplace-category-chip')).toBeNull();
  expect(select('.marketplace-results-bar__count').textContent).toContain('0 products');
});

it.each([true, false])('keeps one working search in the catalogue navbar (navbar loaded first: %s)', async navbarFirst => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  api.get.mockResolvedValue({ data: { products: [], total: 0 } });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  const render = async ready => act(async () => root.render(
    <MemoryRouter initialEntries={['/marketplace?q=lamp']}>
      <AuthContext.Provider value={{ user: null }}>
        {(ready || navbarFirst) && <HomeNavbar user={null} />}
        {(ready || !navbarFirst) && <Marketplace />}
      </AuthContext.Provider>
    </MemoryRouter>
  ));
  await render(false);
  await render(true);
  expect(host.querySelector('.lekhon-marketplace-header')).toBeNull();
  const nav = host.querySelector('.sd-home-bar');
  const search = nav.querySelector('input');
  expect(search?.value).toBe('lamp');
  expect(host.querySelectorAll('input')).toHaveLength(1);
  expect(host.querySelector('[aria-label="Open marketplace filters"]')?.closest('nav')).toBe(nav);
  await act(async () => nav.querySelector('[aria-label="Clear search"]').click());
  expect(search.value).toBe('');
  const requests = api.get.mock.calls.filter(([url]) => url === '/marketplace');
  expect(requests.at(-1)[1].params.search).toBeUndefined();

  vi.useFakeTimers();
  const setInput = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  act(() => {
    search.focus();
    setInput.call(search, 'mouse');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(nav.textContent).toContain('Related searches');
  await act(async () => search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(nav.textContent).not.toContain('Related searches');
  await act(async () => vi.advanceTimersByTimeAsync(2000));
  expect(nav.textContent).not.toContain('Related searches');
  expect(search.value).toBe('mouse');
});

it.each([seller, { username: 'buyer' }])('shows role-specific destinations in both catalogue bars for $username', user => {
  mount(user);
  const destinations = user === seller
    ? ['/marketplace', '/store/test-shop', '/checkout', '/my-orders']
    : ['/home', '/marketplace', '/checkout', '/my-orders'];
  for (const [selector, paths] of [['.sd-home-bar__center', destinations],
    ['.sd-home-bottom-tabs', [...destinations, '/profile']]]) {
    const bar = host.querySelector(selector);
    expect([...bar.querySelectorAll('a')].map(a => a.pathname)).toEqual(paths);
    expect([...bar.querySelectorAll('[aria-current="page"]')].map(a => a.pathname)).toEqual(['/marketplace']);
  }
});

it('keeps the seller dashboard accessible through the account dropdown', () => {
  mount(seller);
  act(() => host.querySelector('.sd-home-bar__avatar-btn').click());
  expect(host.querySelector('[role="menu"] a[href="/seller/dashboard"]')).toBeTruthy();
});

it('opens marketplace tools from the seller menu without a second account toolbar', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('HTMLDialogElement', window.HTMLDialogElement);
  const proto = window.HTMLDialogElement.prototype;
  const originals = ['showModal', 'close'].map(key => Object.getOwnPropertyDescriptor(proto, key));
  proto.showModal = function () { this.setAttribute('open', ''); };
  proto.close = function () { this.removeAttribute('open'); };
  api.get.mockResolvedValue({ data: { products: [], total: 0 } });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  try {
    await act(async () => root.render(
      <MemoryRouter initialEntries={['/marketplace']}>
        <AuthContext.Provider value={{ user: seller }}>
          <HomeNavbar user={seller} />
          <Marketplace />
        </AuthContext.Provider>
      </MemoryRouter>
    ));
    act(() => host.querySelector('.sd-home-bar__avatar-btn').click());
    const item = [...host.querySelectorAll('[role="menuitem"]')].find(el => el.textContent === 'Marketplace Profile');
    await act(async () => item.click());
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(host.querySelector('dialog[open]').textContent).toContain('Delivery Addresses');
    act(() => host.querySelector('[aria-label="Close marketplace profile"]').click());
    expect(host.querySelector('dialog[open]')).toBeNull();
  } finally {
    ['showModal', 'close'].forEach((key, index) => {
      if (originals[index]) Object.defineProperty(proto, key, originals[index]);
      else delete proto[key];
    });
  }
});

it('prompts signed-out shoppers before opening orders or profile', () => {
  mount(null);
  const redirects = [];
  const capture = event => redirects.push(event.detail.redirectTo);
  window.addEventListener('lekhon:auth-required', capture);
  try {
    for (const label of ['Open my orders', 'Open profile']) {
      act(() => host.querySelector(`.sd-home-bottom-tabs [aria-label="${label}"]`).click());
    }
    expect(redirects).toEqual(['/my-orders', '/profile']);
  } finally {
    window.removeEventListener('lekhon:auth-required', capture);
  }
});

it('keeps seller shortcuts on the separate store page', () => {
  mount(seller, '/store/test-shop');
  expect(host.querySelector('.mobile-app-bottom-nav a[href="/seller/dashboard"]')).toBeTruthy();
});
