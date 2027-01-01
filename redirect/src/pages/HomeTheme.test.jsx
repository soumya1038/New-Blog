// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import { apiCache } from '../utils/apiCache';
import Home from './Home';
import HomeNavbar from '../components/HomeNavbar';
import MobileAppNav from '../components/MobileAppNav';
import ModernChatbotLauncher from '../components/ModernChatbotLauncher';
import UnauthorizedModal from '../components/UnauthorizedModal';
import GuestExpiredModal from '../components/GuestExpiredModal';
import IncomingCallModal from '../components/IncomingCallModal';
import StatusViewer from '../components/StatusViewer';
import ProductTagOverlay from '../components/ProductTagOverlay';

const toggleThemeMock = vi.fn();
let mockIsDark = true;

vi.mock('../context/AuthContext', async () => ({
  AuthContext: (await import('react')).createContext(null),
}));
vi.mock('../context/ThemeContext', () => ({
  useTheme: () => ({ isDark: mockIsDark, toggleTheme: toggleThemeMock }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (text) => text,
    i18n: { language: 'en', changeLanguage: vi.fn() },
  }),
}));
vi.mock('../services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock('../components/seller/LivingDotfield', () => ({
  default: ({ isDark }) => <div data-testid="living-dotfield" data-dark={String(isDark)} />,
}));

const sampleUser = {
  _id: 'user-1',
  username: 'ananya',
  isSeller: true,
  role: 'admin',
  profileImage: '',
};

const sampleArticles = [
  {
    _id: 'art-1',
    slug: 'olive-design',
    title: 'Editorial Design Systems',
    excerpt: 'Hairline borders and calm typography.',
    tags: ['design', 'ui'],
    readingTime: 6,
    createdAt: '2026-12-20T10:00:00.000Z',
    author: { _id: 'author-1', username: 'ravi', hasActiveStatus: false },
    likes: ['u1', 'u2'],
  },
];

const sampleBlogs = [
  {
    _id: 'blog-1',
    slug: 'morning-notes',
    title: 'Notes on Quiet Writing',
    excerpt: 'Building calmer reading spaces.',
    tags: ['writing'],
    createdAt: '2026-12-22T10:00:00.000Z',
    author: { _id: 'author-2', username: 'meera', hasActiveStatus: true },
    likes: ['u1'],
  },
];

const sampleShorts = [
  {
    _id: 'short-1',
    content: 'Short thoughts on olive-gold palettes.',
    createdAt: '2026-12-23T10:00:00.000Z',
    author: { _id: 'author-2', username: 'meera', hasActiveStatus: true },
    likes: [],
    views: 42,
  },
];

let root;
let router;

const find = (selector) => document.querySelector(selector);
const findAll = (selector) => [...document.querySelectorAll(selector)];
const until = async (condition) => {
  for (let i = 0; i < 60 && !condition(); i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  expect(Boolean(condition())).toBe(true);
};

beforeEach(() => {
  mockIsDark = true;
  toggleThemeMock.mockReset();
  sessionStorage.clear();
  if (typeof localStorage?.clear === 'function') {
    localStorage.clear();
  } else {
    const store = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(String(k), String(v)),
      removeItem: (k) => store.delete(String(k)),
      clear: () => store.clear(),
    });
  }
  apiCache.clear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', vi.fn((query) => ({
    matches: query.includes('reduced-motion'),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  api.get.mockImplementation(async (url) => {
    if (url === '/blogs') return { data: { blogs: sampleBlogs } };
    if (url === '/articles') return { data: { articles: sampleArticles } };
    if (url === '/shorts') return { data: { shorts: sampleShorts } };
    if (url === '/users/statuses/preferences') return { data: { mutedStoryUsers: [], hiddenStoryUsers: [] } };
    if (url === '/users/statuses') return { data: { statuses: [] } };
    return { data: {} };
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = null;
  router?.dispose();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

async function mountHome({ initialEntry = '/home', user = sampleUser, homeShell = true } = {}) {
  const onOpenLogout = vi.fn();
  const onCancelLogout = vi.fn();
  const onConfirmLogout = vi.fn();

  router = createMemoryRouter([
    {
      path: '/home',
      element: (
        <>
          <HomeNavbar
            user={user}
            reviewer={false}
            unreadCount={3}
            onOpenLogoutModal={onOpenLogout}
            onCancelLogoutModal={onCancelLogout}
            onConfirmLogout={onConfirmLogout}
          />
          <Home />
          <MobileAppNav homeShell={homeShell} />
        </>
      ),
    },
    { path: '*', element: <div>Other route</div> },
  ], { initialEntries: [initialEntry] });

  await act(async () => {
    root.render(
      <AuthContext.Provider value={{ user, loading: false, logout: vi.fn() }}>
        <RouterProvider router={router} />
      </AuthContext.Provider>
    );
  });

  return { onOpenLogout };
}

it('renders /home with seller console theme, dotfield, previous cards, filters, and search pill', async () => {
  await mountHome();
  await until(() => find('a[href="/article/olive-design"]') && find('a[href="/blog/morning-notes"]') && find('a[href="/shorts/short-1"]'));

  expect(find('.sd-theme.lekhon-home-workspace')).toBeTruthy();
  expect(find('[data-testid="living-dotfield"]')).toBeTruthy();
  expect(find('.sd-home-title')?.textContent).toBe('Ideas worth reading.');
  // Old AnimatedLogo used in topbar brand link
  expect(find('.sd-home-bar__logo-wrap')).toBeTruthy();
  // No Create Post button inside /home header
  expect(find('.sd-home-header a[href="/create"]')).toBeNull();
  // Previous cards used (not notched cards)
  expect(find('.sd-notched-wrap')).toBeNull();
  expect(findAll('.sd-connected-btn').length).toBe(4);
  expect(find('.sd-search-pill input')).toBeTruthy();
  expect(find('.sd-home-bar__badge')?.textContent).toBe('3');

  // Filter to articles only via connected radio group
  const articlesRadio = find('input[name="home-content-filter"][value="articles"]');
  await act(async () => articlesRadio.click());
  expect(find('a[href="/article/olive-design"]')).toBeTruthy();
  expect(find('a[href="/blog/morning-notes"]')).toBeNull();
  expect(find('a[href="/shorts/short-1"]')).toBeNull();

  // Back to all and filter via search pill (activates curve, deselects filter pill, single clear button)
  const allRadio = find('input[name="home-content-filter"][value="all"]');
  await act(async () => allRadio.click());
  const searchInput = find('.sd-search-pill input');
  expect(searchInput.getAttribute('type')).toBe('text');
  expect(searchInput.getAttribute('role')).toBe('searchbox');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(searchInput, 'Quiet');
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    searchInput.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(find('.sd-search-pill')?.getAttribute('data-active')).toBe('true');
  expect(findAll('input[name="home-content-filter"]:checked')).toHaveLength(0);
  expect(findAll('.sd-search-pill button[aria-label="Clear search"]')).toHaveLength(1);
  await new Promise((resolve) => setTimeout(resolve, 600));
  await act(async () => {});
  expect(find('a[href="/blog/morning-notes"]')).toBeTruthy();
  expect(find('a[href="/article/olive-design"]')).toBeNull();

  // Clearing search restores the previously selected filter pill and deactivates search pill
  await act(async () => find('.sd-search-pill button[aria-label="Clear search"]').click());
  expect(find('.sd-search-pill')?.getAttribute('data-active')).toBe('false');
  expect(find('input[name="home-content-filter"][value="all"]')?.checked).toBe(true);
});

it('shows removable active tag chip when a card tag is clicked', async () => {
  await mountHome();
  await until(() => find('article span'));

  const firstTag = [...document.querySelectorAll('article span')].find((el) => el.textContent.trim() === 'design');
  expect(firstTag).toBeTruthy();
  await act(async () => firstTag.click());

  expect(find('.sd-home-active-tags .sd-chip--active')?.textContent).toContain('#design');
  await act(async () => find('button[aria-label="Remove tag design"]').click());
  expect(find('.sd-home-active-tags')).toBeNull();
});

it('applies seller bottom-nav styling, animated PlusIcon, and user avatar when homeShell is enabled', async () => {
  const userWithAvatar = { ...sampleUser, profileImage: 'https://example.com/avatar.jpg' };
  await mountHome({ homeShell: true, user: userWithAvatar });
  await until(() => find('.mobile-app-bottom-nav'));

  const nav = find('.mobile-app-bottom-nav');
  expect(nav.classList.contains('sd-home-bottom-tabs')).toBe(true);
  expect(find('.mobile-app-bottom-nav__item[aria-current="page"]')?.textContent).toContain('Home');
  expect(findAll('.mobile-app-bottom-nav__item').length).toBe(5);
  // Custom animated SquarePenIcon SVG on Create tab, HomeIcon on Home tab, MessageSquareIcon on Chat tab
  expect(find('.mobile-app-bottom-nav a[href="/create"] path[d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"]')).toBeTruthy();
  expect(find('.sd-home-bar__center a[href="/create"] path[d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"]')).toBeTruthy();
  expect(find('a[href="/home"] path[d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"]')).toBeTruthy();
  expect(find('.mobile-app-bottom-nav a[href="/marketplace"] path[d="M4 12.006A1 1 0 0 1 4.994 11H19a1 1 0 0 1 1 1v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"]')).toBeTruthy();
  expect(find('.sd-home-bar__center a[href="/marketplace"] path[d="M4 12.006A1 1 0 0 1 4.994 11H19a1 1 0 0 1 1 1v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"]')).toBeTruthy();
  expect(find('a[href="/chat"] path[d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"]')).toBeTruthy();
  // Custom animated BellIcon SVG on desktop and mobile navbar notification buttons
  expect(findAll('button[aria-label^="Notifications"] path[d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"]')).toHaveLength(2);
  // User profile image replaces icon on Profile tab when available
  expect(find('a[href="/profile"] .sd-home-bottom-avatar')?.getAttribute('src')).toBe('https://example.com/avatar.jpg');

  // Guest / no profile photo falls back to icon and compact navbar still shows Marketplace + Notifications
  await act(async () => root.unmount());
  router.dispose();
  document.body.replaceChildren();
  root = createRoot(document.body.appendChild(document.createElement('div')));

  await mountHome({ homeShell: true, user: null });
  await until(() => find('.mobile-app-bottom-nav'));
  expect(find('button[aria-label="Open profile"] .sd-home-bottom-avatar')).toBeNull();
  // Non-seller mobile navbar hides Marketplace/Store icon (already in bottom nav)
  expect(find('.sd-home-bar .md\\:hidden a[href="/marketplace"]')).toBeNull();
  expect(find('.sd-home-bar .md\\:hidden a[href="/seller/dashboard"]')).toBeNull();
  const compactBell = find('.sd-home-bar .md\\:hidden button[aria-label="Notifications"]');
  expect(compactBell).toBeTruthy();

  // Clicking Bell opens glassmorphism popup WITHOUT redirecting or navigating
  await act(async () => compactBell.click());
  expect(find('.sd-home-notif-popup')).toBeTruthy();
  expect(find('.sd-home-notif-popup')?.textContent).toContain('Stay in the loop');
  expect(router.state.location.pathname).toBe('/home');
  await act(async () => find('.sd-home-notif-popup button[aria-label="Close"]').click());
  expect(find('.sd-home-notif-popup')).toBeNull();

  // Hamburger menu excludes Marketplace, Notifications, Theme, Create Post, My Profile, Chat, My Store
  await act(async () => find('button[aria-label="Open menu"]').click());
  const menu = find('dialog[aria-label="Menu"]');
  expect(menu.querySelector('a[href="/marketplace"]')).toBeNull();
  expect(menu.querySelector('a[href="/notifications"]')).toBeNull();
  expect(menu.querySelector('a[href="/create"]')).toBeNull();
  expect(menu.querySelector('a[href="/profile"]')).toBeNull();
  expect(menu.querySelector('a[href="/chat"]')).toBeNull();
  expect(menu.querySelector('a[href="/seller/dashboard"]')).toBeNull();
  expect(menu.textContent).not.toContain('Theme');
  await act(async () => find('dialog[aria-label="Menu"] button[aria-label="Close menu"]').click());

  // Seller mobile navbar shows Notifications before My Store icon shortcut
  await act(async () => root.unmount());
  router.dispose();
  document.body.replaceChildren();
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await mountHome({ homeShell: true, user: sampleUser });
  await until(() => find('.sd-home-bar .md\\:hidden a[href="/seller/dashboard"]'));
  expect(find('.sd-home-bar .md\\:hidden a[href="/marketplace"]')).toBeNull();
  const sellerMobileLabels = [...find('.sd-home-bar .md\\:hidden').children].map((el) => el.getAttribute('aria-label'));
  expect(sellerMobileLabels[0]).toContain('Notifications');
  expect(sellerMobileLabels[1]).toBe('My Store');

  await act(async () => root.unmount());
  router.dispose();
  document.body.replaceChildren();
  root = createRoot(document.body.appendChild(document.createElement('div')));

  await mountHome({ homeShell: false });
  await until(() => find('.mobile-app-bottom-nav'));
  expect(find('.mobile-app-bottom-nav').classList.contains('sd-home-bottom-tabs')).toBe(false);
});

it('opens HomeNavbar user dropdown and triggers theme toggle and logout handler', async () => {
  const { onOpenLogout } = await mountHome();
  await until(() => find('.sd-home-bar__avatar-btn'));

  const themeBtn = find('button[aria-label="Switch to light mode"]');
  await act(async () => themeBtn.click());
  expect(toggleThemeMock).toHaveBeenCalledTimes(1);

  await act(async () => find('.sd-home-bar__avatar-btn').click());
  const profileMenu = find('.sd-home-profile-menu');
  expect(profileMenu).toBeTruthy();
  expect(profileMenu.querySelector('a[href="/admin"]')).toBeTruthy();
  expect(profileMenu.querySelector('a[href="/profile"]')).toBeTruthy();
  expect(profileMenu.querySelector('a[href="/news"]')).toBeTruthy();
  expect(profileMenu.querySelector('a[href="/drafts"]')).toBeTruthy();
  expect(profileMenu.querySelector('a[href="/seller/dashboard"]')).toBeTruthy();
  expect(profileMenu.querySelector('a[href="/chat"]')).toBeTruthy();
  expect(profileMenu.querySelector('.sd-dropdown-item--danger')?.textContent).toContain('Logout');

  // Verify centered 3-zone navbar matches /home bottom nav tabs: Home, Market, Create, Chat
  const centerLinks = [...find('.sd-home-bar__center').children].map((el) => el.getAttribute('href'));
  expect(centerLinks).toEqual(['/home', '/marketplace', '/create', '/chat']);

  await act(async () => profileMenu.querySelector('.sd-dropdown-item--danger').click());
  expect(onOpenLogout).toHaveBeenCalledTimes(1);
});

it('loads notifications inside the glassmorphism popup when signed in without navigating', async () => {
  api.get.mockImplementation(async (url) => {
    if (url === '/blogs') return { data: { blogs: sampleBlogs } };
    if (url === '/articles') return { data: { articles: sampleArticles } };
    if (url === '/shorts') return { data: { shorts: sampleShorts } };
    if (url === '/social/notifications') {
      return {
        data: {
          notifications: [
            {
              _id: 'notif-1',
              type: 'like',
              message: 'meera liked your post "Notes on Quiet Writing"',
              isRead: false,
              createdAt: '2026-12-27T18:00:00.000Z',
              sender: { _id: 'author-2', username: 'meera' },
            },
          ],
        },
      };
    }
    if (url === '/users/statuses/preferences') return { data: { mutedStoryUsers: [], hiddenStoryUsers: [] } };
    if (url === '/users/statuses') return { data: { statuses: [] } };
    return { data: {} };
  });
  api.put.mockResolvedValue({ data: { success: true } });
  api.delete.mockResolvedValue({ data: { success: true } });

  await mountHome({ homeShell: true, user: sampleUser });
  await until(() => find('.sd-home-bar .hidden.md\\:flex button[aria-haspopup="dialog"]'));

  await act(async () => find('.sd-home-bar .hidden.md\\:flex button[aria-haspopup="dialog"]').click());
  await until(() => find('.sd-notif-grouped .sd-notif-group-row'));
  expect(find('.sd-notif-group-row')?.textContent).toContain('meera');
  expect(find('.sd-home-notif-clear-all-btn')).toBeTruthy();
  expect(router.state.location.pathname).toBe('/home');

  await act(async () => find('.sd-notif-group-row').click());
  expect(api.put).toHaveBeenCalledWith('/social/notifications/notif-1/read');
  expect(router.state.location.pathname).toBe('/home');

  // Clearing notification removes immediately and displays Undo bar at bottom; clicking Undo restores it without DELETE
  await act(async () => find('button[aria-label="Clear notification"]').click());
  await until(() => !find('.sd-notif-group-row'));
  expect(find('.sd-notif-group-row')).toBeNull();
  expect(find('.sd-home-notif-undo')?.textContent).toContain('Undo');
  await act(async () => find('.sd-home-notif-undo button').click());
  expect(find('.sd-notif-group-row')).toBeTruthy();
  expect(api.delete).not.toHaveBeenCalled();

  // Dismissing and closing popup flushes DELETE immediately
  await act(async () => find('button[aria-label="Clear notification"]').click());
  await act(async () => find('.sd-home-notif-popup button[aria-label="Close"]').click());
  expect(api.delete).toHaveBeenCalledWith('/social/notifications/notif-1');
});

it('renders compact seller assistant launcher with animated BotMessageSquareIcon', async () => {
  await act(async () => {
    root.render(<ModernChatbotLauncher variant="seller" />);
  });
  const btn = find('.sd-home-assistant-btn');
  expect(btn).toBeTruthy();
  expect(btn.querySelector('path[d="M12 6V2H8"]')).toBeTruthy();
});

it('renders /home popups and modals with uniform seller-theme classes and no dots', async () => {
  router = createMemoryRouter([
    {
      path: '/home',
      element: (
        <div className="sd-theme lekhon-home-workspace">
          <UnauthorizedModal variant="seller" isOpen onClose={vi.fn()} message="Login to continue." />
          <GuestExpiredModal variant="seller" onClose={vi.fn()} />
          <IncomingCallModal variant="seller" caller={{ username: 'ravi' }} callType="video" onAccept={vi.fn()} onReject={vi.fn()} />
          <StatusViewer
            variant="seller"
            userName="meera"
            onClose={vi.fn()}
            statuses={[{ _id: 's1', text: 'Hello!', createdAt: '2026-12-27T12:00:00.000Z', durationSec: 10 }]}
          />
          <ProductTagOverlay
            products={[{ _id: 'p1', slug: 'pack', title: 'Travel Pack', price: 999, currency: 'INR' }]}
          />
        </div>
      ),
    },
  ], { initialEntries: ['/home'] });

  await act(async () => {
    root.render(
      <AuthContext.Provider value={{ user: null, loading: false }}>
        <RouterProvider router={router} />
      </AuthContext.Provider>
    );
  });

  expect(findAll('.sd-home-modal-card').length).toBe(3);
  expect(find('button[aria-label="Decline call"]')).toBeTruthy();
  expect(find('button[aria-label="Accept call"]')).toBeTruthy();
  expect(find('.sd-home-status-frame')).toBeTruthy();
  expect(find('.sd-home-status-frame')?.textContent).toContain('meera');
  expect(find('.sd-product-tag-btn')).toBeTruthy();
  await act(async () => find('.sd-product-tag-btn').click());
  expect(find('.sd-product-tag-popup')?.textContent).toContain('Travel Pack');
});

it('renders compact logout confirmation dialog using unified .sd-home-btn-* buttons', async () => {
  router = createMemoryRouter([
    {
      path: '/home',
      element: (
        <HomeNavbar
          user={sampleUser}
          showLogoutModal
          onOpenLogoutModal={vi.fn()}
          onCancelLogoutModal={vi.fn()}
          onConfirmLogout={vi.fn()}
        />
      ),
    },
  ], { initialEntries: ['/home'] });

  await act(async () => {
    root.render(
      <AuthContext.Provider value={{ user: sampleUser, loading: false }}>
        <RouterProvider router={router} />
      </AuthContext.Provider>
    );
  });

  const dialog = find('dialog.sd-home-logout-dialog');
  expect(dialog).toBeTruthy();
  expect(dialog.querySelector('.sd-home-btn-secondary')?.textContent).toContain('Cancel');
  expect(dialog.querySelector('.sd-home-btn-danger')?.textContent).toContain('Logout');
  expect(dialog.classList.contains('sd-glass-dialog')).toBe(false);
});

it('opens a notification target by keyboard without deleting the alert', async () => {
  const previous = api.get.getMockImplementation();
  api.get.mockImplementation(url => url === '/social/notifications' ? Promise.resolve({
    data: { notifications: [{ _id:'n-1', type:'comment', blog:'b-1', isRead:false, message:'A new comment',
      sender:{_id:'author-2',username:'reader'}, createdAt:new Date().toISOString() }] }
  }) : previous(url));
  api.put.mockResolvedValue({data:{success:true}});
  await mountHome({ homeShell:true, user:sampleUser });
  await act(async () => find('.sd-home-bar button[aria-haspopup="dialog"]').click());
  await until(() => find('.sd-notif-grouped .sd-notif-group-row'));
  await act(async () => find('.sd-notif-group-row').dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true})));
  expect(router.state.location.pathname).toBe('/blog/b-1');
  expect(api.put).toHaveBeenCalledWith('/social/notifications/n-1/read');
  expect(api.delete).not.toHaveBeenCalled();
});
