// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext';
import MobileAppNav from './MobileAppNav';
import Navbar from './Navbar';
import CartDrawer from './CartDrawer';
import SellerDashboardLayout from './SellerDashboardLayout';
import SellerStoreNavbar from './SellerStoreNavbar';
import TwoFactorVerificationModal from './TwoFactorVerificationModal';
import SensitiveActionAuthModal from './SensitiveActionAuthModal';

vi.mock('../context/ThemeContext', () => ({
  useTheme: () => ({ isDark: false, toggleTheme: vi.fn() }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (text) => text, i18n: { language: 'en', changeLanguage: vi.fn() } }),
}));
vi.mock('./seller/LivingDotfield', () => ({ default: () => null }));

vi.mock('../services/api', () => ({
  default: { get: vi.fn().mockResolvedValue({ data: { cart: { items: [] } } }), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

let root;
let host;
const find = (sel) => document.querySelector(sel);

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  if (!window.matchMedia) {
    window.matchMedia = () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  }
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
    HTMLDialogElement.prototype.close = function close() { this.open = false; };
  }
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host.remove();
  vi.clearAllMocks();
});

it('applies seller console bottom-nav theme on /marketplace/:slug product detail routes', async () => {
  const router = createMemoryRouter(
    [{
      path: '/marketplace/:slug',
      element: (
        <AuthContext.Provider value={{ user: { _id: 'b-1', username: 'buyer', isSeller: false } }}>
          <MobileAppNav homeShell />
        </AuthContext.Provider>
      ),
    }],
    { initialEntries: ['/marketplace/refurbished-led-rechargeable-torch'] }
  );
  await act(async () => root.render(<RouterProvider router={router} />));
  expect(find('.mobile-app-bottom-nav.sd-theme.sd-home-bottom-tabs')).toBeTruthy();
  expect(find('.mobile-app-bottom-nav a[href="/marketplace"]')?.getAttribute('aria-current')).toBe('page');
  expect(find('.mobile-app-bottom-nav a[href="/marketplace"] path[d="M4 12.006A1 1 0 0 1 4.994 11H19a1 1 0 0 1 1 1v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"]')).toBeTruthy();
  expect(find('.mobile-app-bottom-nav a[href="/checkout"] path[d="M6.29977 5H21L19 12H7.37671"]')).toBeTruthy();
  router.dispose();
});

it('applies seller console bottom-nav theme on /store/:username storefront routes', async () => {
  const router = createMemoryRouter(
    [{
      path: '/store/:username',
      element: (
        <AuthContext.Provider value={{ user: { _id: 'b-1', username: 'buyer', isSeller: false } }}>
          <MobileAppNav homeShell />
        </AuthContext.Provider>
      ),
    }],
    { initialEntries: ['/store/soum'] }
  );
  await act(async () => root.render(<RouterProvider router={router} />));
  expect(find('.mobile-app-bottom-nav.sd-theme.sd-home-bottom-tabs.sd-store-tabs')).toBeTruthy();
  expect(find('.mobile-app-bottom-nav a[href="/checkout"] path[d="M6.29977 5H21L19 12H7.37671"]')).toBeTruthy();
  router.dispose();
});

it('renders CartDrawer with Seller Console theme and zero drop shadows', async () => {
  const router = createMemoryRouter(
    [{
      path: '/',
      element: (
        <AuthContext.Provider value={{ user: null }}>
          <CartDrawer open onClose={vi.fn()} />
        </AuthContext.Provider>
      ),
    }],
    { initialEntries: ['/'] }
  );
  await act(async () => root.render(<RouterProvider router={router} />));
  const drawer = find('[role="dialog"][aria-label="Shopping cart"]');
  expect(drawer?.classList.contains('sd-theme')).toBe(true);
  expect(drawer?.className).not.toContain('shadow-2xl');
  expect(drawer?.className).not.toContain('violet');
  router.dispose();
});

it('renders TwoFactorVerificationModal and SensitiveActionAuthModal with shared sd-home-modal-card styling', async () => {
  await act(async () => {
    root.render(
      <TwoFactorVerificationModal
        open
        action="delete_blog"
        actionLabel="delete this blog"
        twoFactor={{ methods: ['authenticator', 'sms'], preferredMethod: 'authenticator' }}
        requestChallenge={vi.fn().mockResolvedValue({ challengeId: 'c-1' })}
        verifyChallenge={vi.fn()}
        onVerified={vi.fn()}
        onClose={vi.fn()}
      />
    );
  });
  const twoFactorCard = find('.sd-theme.sd-home-modal-backdrop [role="dialog"][aria-label="Two-factor verification"]');
  expect(twoFactorCard?.classList.contains('sd-home-modal-card')).toBe(true);
  expect(twoFactorCard?.innerHTML).not.toContain('bg-blue-600');

  await act(async () => {
    root.render(
      <SensitiveActionAuthModal
        open
        action="delete_blog"
        actionLabel="delete this blog"
        title="Verify before deleting"
        onClose={vi.fn()}
        onVerified={vi.fn()}
      />
    );
  });
  const authCard = find('.sd-theme.sd-home-modal-backdrop [role="dialog"][aria-label="Verify before deleting"]');
  expect(authCard?.classList.contains('sd-home-modal-card')).toBe(true);
  expect(authCard?.innerHTML).not.toContain('bg-red-600');
});

it.each([
  ['/seller/dashboard', true],
  ['/seller/earnings', true],
  ['/seller/add-product', false],
])('applies curved top and bottom bars on %s (%s)', async (path, expectedCurved) => {
  const router = createMemoryRouter(
    [{
      path,
      element: (
        <AuthContext.Provider value={{ user: { _id: 's-1', username: 'soum', isSeller: true } }}>
          <SellerDashboardLayout section="home" user={{ _id: 's-1', username: 'soum', isSeller: true }}>
            <div>Body</div>
          </SellerDashboardLayout>
        </AuthContext.Provider>
      ),
    }],
    { initialEntries: [path] }
  );
  await act(async () => root.render(<RouterProvider router={router} />));
  expect(Boolean(find('.sd-topbar.sd-topbar--curved'))).toBe(expectedCurved);
  expect(Boolean(find('.sd-rail.sd-rail--curved'))).toBe(expectedCurved);
  expect(Boolean(find('.sd-topbar-corner-fillet'))).toBe(expectedCurved);
  expect(Boolean(find('.sd-mobile-tabs.sd-mobile-tabs--curved'))).toBe(expectedCurved);
  expect(Boolean(find('.sd-topbar button[aria-haspopup="dialog"] path[d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"]'))).toBe(expectedCurved);
  expect(find('.sd-topbar a[aria-label="Marketplace"] path[d="M4 12.006A1 1 0 0 1 4.994 11H19a1 1 0 0 1 1 1v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"]')).toBeTruthy();
  expect(find('.sd-rail-nav a[href="/seller/dashboard"] path[d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"]')).toBeTruthy();
  expect(find('.sd-mobile-tabs a[href="/seller/dashboard"] path[d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"]')).toBeTruthy();
  expect(find('.sd-mobile-tabs a[href="/seller/dashboard?section=orders"] path[d="M3.103 6.034h17.794"]')).toBeTruthy();
  expect(find('.sd-mobile-tabs a[href="/seller/dashboard?section=listings"] path[d="M13 5h8"]')).toBeTruthy();
  router.dispose();
});

it('switches seller tabs between browsing (/marketplace) and own store (/store/shop) with no duplicates in the hamburger menu', async () => {
  const seller = { _id: 's-1', username: 'shop', isSeller: true };
  const router = createMemoryRouter(
    [{
      path: '/store/:username',
      element: (
        <AuthContext.Provider value={{ user: seller, logout: vi.fn() }}>
          <SellerStoreNavbar user={seller} />
          <MobileAppNav homeShell />
        </AuthContext.Provider>
      ),
    }],
    { initialEntries: ['/store/shop'] }
  );
  await act(async () => root.render(<RouterProvider router={router} />));
  const ownStoreBottom = [...document.querySelectorAll('.mobile-app-bottom-nav__item')].map((el) => el.textContent.trim());
  expect(ownStoreBottom).toEqual(['Browse', 'My Store', 'Add', 'Dashboard', 'Earnings']);
  await act(async () => find('button[aria-label="Open store menu"]').click());
  const menuHrefs = [...document.querySelectorAll('dialog a')].map((el) => el.getAttribute('href'));
  expect(menuHrefs).not.toContain('/marketplace');
  expect(menuHrefs).not.toContain('/store/shop');
  expect(menuHrefs).not.toContain('/seller/add-product');
  expect(menuHrefs).not.toContain('/seller/dashboard');
  expect(menuHrefs).not.toContain('/seller/earnings');
  expect(menuHrefs).toContain('/seller/dashboard?section=listings');
  const sectionLabels = [...document.querySelectorAll('dialog .sd-menu-section-label')].map((el) => el.textContent.trim());
  expect(sectionLabels).toEqual(['Content', 'Seller', 'Shopping', 'Account', 'Preferences']);
  expect(document.querySelector('.mobile-app-bottom-nav a[href="/store/shop"] path[d="M4 10.95V19a2 2 0 0 0 2 2"]')).toBeTruthy();
  expect(document.querySelector('.mobile-app-bottom-nav a[href="/seller/add-product"] path[d="M16 17h6"]')).toBeTruthy();
  expect(document.querySelector('.mobile-app-bottom-nav a[href="/seller/dashboard"] rect[x="14"][y="12"]')).toBeTruthy();
  await act(async () => root.unmount());
  router.dispose();
  root = createRoot(host);

  const browseRouter = createMemoryRouter(
    [{
      path: '/marketplace',
      element: (
        <AuthContext.Provider value={{ user: seller, logout: vi.fn() }}>
          <MobileAppNav homeShell />
        </AuthContext.Provider>
      ),
    }],
    { initialEntries: ['/marketplace'] }
  );
  await act(async () => root.render(<RouterProvider router={browseRouter} />));
  const browseBottom = [...document.querySelectorAll('.mobile-app-bottom-nav__item')].map((el) => el.textContent.trim());
  expect(browseBottom).toEqual(['Browse', 'My Store', 'Cart', 'Orders', 'Profile']);
  expect(document.querySelector('.mobile-app-bottom-nav a[href="/marketplace"] path[d="M4 12.006A1 1 0 0 1 4.994 11H19a1 1 0 0 1 1 1v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"]')).toBeTruthy();
  expect(document.querySelector('.mobile-app-bottom-nav a[href="/my-orders"] path[d="M12 22V12"]')).toBeTruthy();
  browseRouter.dispose();
});

it('shows logo-to-expand toggle in medium-device rail head only on curved seller routes', async () => {
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = (query) => ({
    matches: query.includes('768px'),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  try {
    const router = createMemoryRouter(
      [{
        path: '/seller/earnings',
        element: (
          <AuthContext.Provider value={{ user: { _id: 's-1', username: 'soum', isSeller: true } }}>
            <SellerDashboardLayout section="payouts" user={{ _id: 's-1', username: 'soum', isSeller: true }}>
              <div>Earnings</div>
            </SellerDashboardLayout>
          </AuthContext.Provider>
        ),
      }],
      { initialEntries: ['/seller/earnings'] }
    );
    await act(async () => root.render(<RouterProvider router={router} />));
    const toggle = find('.sd-rail-head-toggle');
    expect(toggle).toBeTruthy();
    expect(toggle.querySelector('img.sd-rail-head-logo')?.getAttribute('src')).toBe('/image/lekhon_url.png');
    expect(toggle.querySelector('.sd-rail-head-expand-icon')).toBeTruthy();
    expect(find('.seller-workspace')?.getAttribute('data-rail-collapsed')).toBe('true');

    await act(async () => toggle.click());
    expect(find('.seller-workspace')?.getAttribute('data-rail-collapsed')).toBe('false');
    await act(async () => find('.sd-rail-head button[aria-label="Collapse sidebar"]').click());
    expect(find('.seller-workspace')?.getAttribute('data-rail-collapsed')).toBe('true');
    router.dispose();
  } finally {
    window.matchMedia = originalMatchMedia;
  }
});

it('applies seller console bottom-nav theme on /chat routes with Chat tab active', async () => {
  const router = createMemoryRouter(
    [{
      path: '/chat',
      element: (
        <AuthContext.Provider value={{ user: { _id: 'u-1', username: 'reader', isSeller: false } }}>
          <MobileAppNav homeShell />
        </AuthContext.Provider>
      ),
    }],
    { initialEntries: ['/chat'] }
  );
  await act(async () => root.render(<RouterProvider router={router} />));
  expect(find('.mobile-app-bottom-nav.sd-theme.sd-home-bottom-tabs')).toBeTruthy();
  expect(find('.mobile-app-bottom-nav a[href="/chat"]')?.getAttribute('aria-current')).toBe('page');
  router.dispose();
});

it('preserves the existing article action bar on /article/:id routes', async () => {
  const router = createMemoryRouter(
    [{
      path: '/article/:id',
      element: (
        <AuthContext.Provider value={{ user: { _id: 'u-1', username: 'reader', isSeller: false } }}>
          <MobileAppNav homeShell />
        </AuthContext.Provider>
      ),
    }],
    { initialEntries: ['/article/sample-article'] }
  );
  await act(async () => root.render(<RouterProvider router={router} />));
  const actions = find('.mobile-app-bottom-nav--content-mode');
  expect(actions).toBeTruthy();
  for (const action of ['Like', 'Save', 'Share']) expect(actions.textContent).toContain(action);
  router.dispose();
});

it.each(['/login', '/register'])('renders curved HomeNavbar (guest mode) on %s when homeShell is enabled', async (path) => {
  const router = createMemoryRouter(
    [{
      path,
      element: (
        <AuthContext.Provider value={{ user: null, logout: vi.fn() }}>
          <Navbar homeShell />
        </AuthContext.Provider>
      ),
    }],
    { initialEntries: [path] }
  );
  await act(async () => root.render(<RouterProvider router={router} />));
  const nav = await vi.waitFor(() => {
    const el = find('nav.sd-theme.sd-topbar.sd-home-bar');
    if (!el) throw new Error('HomeNavbar not rendered yet');
    return el;
  });
  expect(nav).toBeTruthy();
  expect(find('nav.sd-home-bar a[href="/login"]')).toBeTruthy();
  expect(find('nav.sd-home-bar a[href="/register"]')).toBeTruthy();
  router.dispose();
});
