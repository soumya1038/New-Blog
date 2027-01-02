// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import Checkout from './Checkout';
import HomeNavbar from '../components/HomeNavbar';
import MobileAppNav from '../components/MobileAppNav';
import { getCheckoutAddressStorageKey, writeCheckoutAddresses } from '../utils/checkoutAddressStorage';

vi.mock('../context/AuthContext', async () => ({
  AuthContext: (await import('react')).createContext(null),
}));
vi.mock('../context/ThemeContext', () => ({
  useTheme: () => ({ isDark: true, toggleTheme: vi.fn() }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (text) => text,
    i18n: { language: 'en', changeLanguage: vi.fn() },
  }),
}));
vi.mock('../services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('../components/seller/LivingDotfield', () => ({
  default: ({ isDark }) => <div data-testid="living-dotfield" data-dark={String(isDark)} />,
}));

const buyerUser = {
  _id: 'buyer-theme-1',
  username: 'ananya',
  isSeller: false,
  role: 'user',
};

const physicalCart = {
  cart: {
    items: [
      {
        productId: {
          _id: 'prod-1',
          slug: 'power-bank-module',
          title: '22.5W Fast Charging Power Bank Module Circuit Board DIY Lithium Iron Phosphate Mainboard',
          price: 1062.21,
          type: 'physical',
          physical: { stock: 4, shippingFee: 75, minimumOrderQuantity: 1 },
        },
        qty: 1,
      },
    ],
  },
};

const physicalDetail = {
  product: {
    _id: 'prod-1',
    slug: 'power-bank-module',
    compareAtPrice: 1310,
    averageRating: 4.6,
    reviewCount: 18,
    physical: { stock: 4, shippingFee: 75, estimatedDeliveryDays: 5 },
    returnPolicy: { windowDays: 7 },
    sellerId: {
      _id: 'seller-1',
      username: 'rdapower',
      storeName: 'RDA Power Tech',
      isVerified: true,
    },
  },
};

Object.assign(physicalCart.cart.items[0].productId, physicalDetail.product);

const digitalCart = {
  cart: {
    items: [
      {
        productId: {
          _id: 'prod-2',
          slug: 'editorial-kit',
          title: 'Editorial Layout Kit',
          price: 1200,
          type: 'digital',
          digital: { fileFormat: 'pdf', fileSize: 2048 * 1024, maxDownloads: 5 },
        },
        qty: 1,
      },
    ],
  },
};

let root;
let router;
const find = (sel) => document.querySelector(sel);
const findAll = (sel) => [...document.querySelectorAll(sel)];
const until = async (predicate) => {
  for (let i = 0; i < 60 && !predicate(); i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  expect(Boolean(predicate())).toBe(true);
};

const mountCheckout = async ({ user = buyerUser, homeShell = true } = {}) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  router = createMemoryRouter(
    [
      {
        path: '/checkout',
        element: (
          <AuthContext.Provider value={{ user, logout: vi.fn() }}>
            <HomeNavbar user={user} />
            <Checkout />
            <MobileAppNav homeShell={homeShell} />
          </AuthContext.Provider>
        ),
      },
      { path: '/marketplace', element: <div>Marketplace</div> },
      { path: '/marketplace/:slug', element: <div>Product</div> },
      { path: '/store/:username', element: <div>Store</div> },
      { path: '/login', element: <div>Login</div> },
      { path: '/help/article/checkout-and-payment', element: <div>Help</div> },
    ],
    { initialEntries: ['/checkout'] }
  );

  await act(async () => {
    root.render(<RouterProvider router={router} />);
  });
};

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.documentElement.classList.add('dark');
  localStorage.clear();
  if (!window.matchMedia) {
    window.matchMedia = () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  }
  Element.prototype.scrollIntoView = vi.fn();
  api.get.mockImplementation(async (url) => {
    if (url === '/marketplace/cart') return { data: physicalCart };
    return { data: {} };
  });
  api.post.mockResolvedValue({
    data: {
      couponQuote: 'quote-hash',
      lines: [],
      breakdown: { subtotal: 1062.21, total: 1062.21, platformFee: 0, shippingFee: 0, eventDiscount: 0 },
    },
  });
});

afterEach(async () => {
  if (root) {
    await act(async () => root.unmount());
    root = null;
  }
  router?.dispose();
  router = null;
  document.body.innerHTML = '';
  document.documentElement.classList.remove('dark');
  vi.resetAllMocks();
});

it('renders enriched product showcase with discount, MRP, seller link, stock, delivery, returns, and integrated promo code', async () => {
  await mountCheckout();
  await until(() => find('.co-item__seller-link'));
  expect(api.get.mock.calls.map(([url]) => url).filter(url => url.startsWith('/marketplace/'))).toEqual(['/marketplace/cart']);

  expect(find('.sd-theme.lekhon-checkout-page.lekhon-checkout-workspace')).toBeTruthy();
  expect(find('[data-testid="living-dotfield"]')?.getAttribute('data-dark')).toBe('true');
  expect(find('.co-item__title')?.textContent).toContain('22.5W Fast Charging Power Bank Module');
  expect(find('.co-item__discount')?.textContent).toBe('-19%');
  expect(find('.co-item__price')?.textContent).toBe('₹1,06221');
  expect(find('.co-item__price')?.getAttribute('aria-label')).toBe('₹1,062.21');
  expect(findAll('.co-qty__divider')).toHaveLength(2);
  expect(find('.co-item__mrp')?.textContent).toContain('1,310');
  expect(find('.co-item__seller-link')?.textContent).toBe('RDA Power Tech');
  expect(find('.co-item__seller-link')?.getAttribute('href')).toBe('/store/rdapower');
  expect(find('.co-item__rating')?.textContent).toContain('4.6 (18)');
  expect(find('.co-item__stock--low')?.textContent).toContain('Only 4 left in stock');
  expect(find('.co-item__meta-list')?.textContent).toContain('Est. 5 days');
  expect(find('.co-item__meta-list')?.textContent).toContain('7-day returns');
  // Integrated promo code sits inside the summary card — no filler trust strip, no step banner
  expect(find('.co-summary .co-promo')).toBeTruthy();
  expect(find('.sd-trust-strip')).toBeNull();
  expect(find('.sd-ledger-rail-steps')).toBeNull();
  expect(find('.co-summary__total')?.textContent).toBe('Item subtotalRs. 1,062.21');
  expect([...find('.sd-home-bar__center').children].map((el) => el.getAttribute('href'))).toEqual([
    '/home',
    '/marketplace',
    '/checkout',
    '/my-orders',
  ]);
  expect(find('.sd-home-bar__center a[href="/checkout"]')?.getAttribute('aria-current')).toBe('page');
  expect(find('.sd-home-bar__center a[href="/checkout"] path[d="M6.29977 5H21L19 12H7.37671"]')).toBeTruthy();
  expect(find('.mobile-app-bottom-nav a[href="/checkout"] path[d="M6.29977 5H21L19 12H7.37671"]')).toBeTruthy();
  expect(find('.mobile-app-bottom-nav a[href="/checkout"] circle[cx="8"][cy="20"]')).toBeTruthy();
  expect(find('.mobile-app-bottom-nav a[href="/checkout"] circle[cx="19"][cy="20"]')).toBeTruthy();

  // Missing-field inline link focuses the exact input
  const pinBtn = findAll('.co-blocker__btn').find((b) => b.textContent.includes('PIN code'));
  expect(pinBtn).toBeTruthy();
  await act(async () => {
    pinBtn.click();
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
  expect(document.activeElement?.id).toBe('delivery-pin');
});

it('quotes the displayed unit price and refreshes the cart on a stale-price conflict', async () => {
  writeCheckoutAddresses(getCheckoutAddressStorageKey(buyerUser._id), [{
    id: 'saved', label: 'Home', name: 'Test Buyer', phone: '9999900000',
    addressLine1: 'Test lane', city: 'Kolkata', district: 'Kolkata', state: 'West Bengal', pin: '700016', country: 'India',
  }]);
  const cart = structuredClone(physicalCart);
  Object.assign(cart.cart.items[0], { priceSnapshot: 1000, variantId: 'blue' });
  api.get.mockImplementation(async url => ({ data: url === '/marketplace/cart' ? cart : {} }));
  api.post.mockRejectedValueOnce({ response: { status: 409, data: { code: 'QUOTE_CHANGED', message: 'Price changed' } } });
  await mountCheckout();
  await until(() => find('.co-item__price'));
  expect(document.body.textContent).toContain('Price updated from');
  expect(find('.co-item__title').getAttribute('href')).toBe('/marketplace/power-bank-module?variant=blue');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 470)); });
  const request = api.post.mock.calls.find(([url]) => url === '/coupons/quote');
  expect(request[1].cartItems[0]).toMatchObject({ expectedUnitPricePaise: 106221, variantId: 'blue' });
  const retry = findAll('button').find(button => button.textContent === 'Review updated prices');
  await act(async () => retry.click());
  expect(api.get.mock.calls.filter(([url]) => url === '/marketplace/cart')).toHaveLength(2);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 470)); });
  expect(find('.co-summary__total')?.textContent).toBe('TotalRs. 1,062.21');
  expect(api.post.mock.calls.some(([url]) => url === '/payments/create-order')).toBe(false);
});

it('shows compact Delivering-to row for saved address, supports removing it, and syncs dark class toggle', async () => {
  writeCheckoutAddresses(getCheckoutAddressStorageKey(buyerUser._id), [
    {
      id: 'addr-1',
      label: 'Ananya - Kolkata',
      name: 'Ananya Sen',
      phone: '9876543210',
      addressLine1: '12 Park Street',
      city: 'Kolkata',
      state: 'West Bengal',
      pin: '700016',
      country: 'India',
    },
  ]);

  await mountCheckout();
  await until(() => find('.co-addr-summary'));

  expect(find('.co-addr-summary__title')?.textContent).toContain('Delivering to Ananya Sen');
  expect(find('.co-addr-summary__line')?.textContent).toContain('12 Park Street');
  expect(find('.co-blocker')).toBeNull();

  await act(async () => {
    document.documentElement.classList.remove('dark');
    await Promise.resolve();
  });
  expect(find('[data-testid="living-dotfield"]')?.getAttribute('data-dark')).toBe('false');

  await act(async () => {
    find('.co-addr-summary .co-text-btn').click();
  });
  await act(async () => {
    find('button[aria-label="Remove saved address Ananya - Kolkata"]').click();
  });
  expect(find('.co-addr-summary')).toBeNull();
  expect(find('#delivery-addressLine1')).toBeTruthy();
});

it('renders digital note, empty cart card, and login prompt cleanly', async () => {
  api.get.mockImplementation(async (url) => {
    if (url === '/marketplace/cart') return { data: digitalCart };
    return { data: {} };
  });

  await mountCheckout();
  await until(() => find('.co-digital-note'));
  expect(find('.co-item__meta-list')?.textContent).toContain('PDF');
  expect(find('.co-item__meta-list')?.textContent).toContain('Up to 5 downloads');

  await act(async () => root.unmount());
  router?.dispose();
  document.body.innerHTML = '';

  api.get.mockImplementation(async (url) => {
    if (url === '/marketplace/cart') return { data: { cart: { items: [] } } };
    return { data: {} };
  });
  await mountCheckout();
  await until(() => find('.co-state-card'));
  expect(find('.co-state-card h1')?.textContent).toContain('Your cart is empty');

  await act(async () => root.unmount());
  router?.dispose();
  document.body.innerHTML = '';

  await mountCheckout({ user: null });
  await until(() => find('.co-state-card'));
  expect(find('.co-state-card h1')?.textContent).toContain('Login to proceed further');
});

it('applies seller console bottom-nav theme on /marketplace for buyers and sellers', async () => {
  const mountMarketNav = async (user) => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    router = createMemoryRouter(
      [{ path: '/marketplace', element: <AuthContext.Provider value={{ user }}><MobileAppNav homeShell /></AuthContext.Provider> }],
      { initialEntries: ['/marketplace'] }
    );
    await act(async () => root.render(<RouterProvider router={router} />));
  };

  await mountMarketNav(buyerUser);
  expect(find('.mobile-app-bottom-nav.sd-theme.sd-home-bottom-tabs')).toBeTruthy();
  expect(find('.mobile-app-bottom-nav a[href="/marketplace"]')?.getAttribute('aria-current')).toBe('page');
  expect(find('.mobile-app-bottom-nav a[href="/checkout"] path[d="M6.29977 5H21L19 12H7.37671"]')).toBeTruthy();

  await act(async () => root.unmount());
  router?.dispose();
  document.body.innerHTML = '';

  await mountMarketNav({ _id: 'seller-1', username: 'shop', isSeller: true });
  expect(find('.mobile-app-bottom-nav.sd-theme.sd-home-bottom-tabs')).toBeTruthy();
  expect(find('.mobile-app-bottom-nav a[href="/store/shop"] path[d="M4 10.95V19a2 2 0 0 0 2 2"]')).toBeTruthy();
});

it.each([
  ['/profile', 'a[href="/profile"]', 'a[href="/create"]'],
  ['/my-orders', 'a[href="/my-orders"]', 'a[href="/checkout"]'],
  ['/order/ord-1', 'a[href="/my-orders"]', 'a[href="/checkout"]'],
])('applies seller console bottom-nav theme on %s', async (path, activeSel, iconSel) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  router = createMemoryRouter(
    [{ path, element: <AuthContext.Provider value={{ user: buyerUser }}><MobileAppNav homeShell /></AuthContext.Provider> }],
    { initialEntries: [path] }
  );
  await act(async () => root.render(<RouterProvider router={router} />));
  expect(find('.mobile-app-bottom-nav.sd-theme.sd-home-bottom-tabs')).toBeTruthy();
  expect(find(`.mobile-app-bottom-nav ${activeSel}`)?.getAttribute('aria-current')).toBe('page');
  expect(find(`.mobile-app-bottom-nav ${iconSel}`)).toBeTruthy();
});
