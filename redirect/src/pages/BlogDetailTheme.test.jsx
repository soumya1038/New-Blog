// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import BlogDetail from './BlogDetail';
import HomeNavbar from '../components/HomeNavbar';
import MobileAppNav from '../components/MobileAppNav';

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
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock('../services/socket', () => ({
  default: {
    getSocket: vi.fn(() => null),
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
  },
}));
vi.mock('../components/seller/LivingDotfield', () => ({
  default: ({ isDark }) => <div data-testid="living-dotfield" data-dark={String(isDark)} />,
}));
vi.mock('../components/AudioControls', () => ({
  default: () => <div data-testid="audio-controls" />,
}));
vi.mock('../components/SEOHead', () => ({
  default: () => null,
}));
vi.mock('react-hot-toast', () => {
  const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { default: toast, Toaster: () => null };
});

const authorUser = { _id: 'author-1', username: 'soum', isSeller: true, role: 'user' };
const sampleBlog = {
  _id: 'blog-123',
  slug: 'calm-editorial-design',
  title: 'Calm Editorial Design on Lekhon',
  metaDescription: 'Why subtle olive-gold borders age better than heavy drop shadows.',
  content: '## Section One\nWriting with clarity and contrast.',
  category: 'Design',
  tags: ['design', 'ui'],
  readingTime: 4,
  likeCount: 5,
  commentCount: 0,
  likes: [],
  createdAt: '2026-12-28T10:00:00.000Z',
  author: { _id: 'author-1', username: 'soum', isVerified: true, followerCount: 12, blogCount: 3 },
};

let root;
const find = (sel) => document.querySelector(sel);
const findAll = (sel) => [...document.querySelectorAll(sel)];
const until = async (fn) => {
  for (let i = 0; i < 60 && !fn(); i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  expect(Boolean(fn())).toBe(true);
};

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.documentElement.classList.add('dark');
  const store = new Map();
  if (typeof localStorage?.getItem !== 'function') {
    vi.stubGlobal('localStorage', {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(String(k), String(v)),
      removeItem: (k) => store.delete(String(k)),
      clear: () => store.clear(),
    });
  } else {
    localStorage.clear();
  }
  api.get.mockImplementation(async (url) => {
    if (String(url).startsWith('/blogs/')) return { data: { success: true, blog: sampleBlog } };
    if (String(url).includes('/comments')) return { data: { success: true, comments: [] } };
    return { data: { success: true, blogs: [], articles: [], shorts: [], items: [] } };
  });
});

afterEach(async () => {
  if (root) {
    await act(async () => root.unmount());
    root = null;
  }
  document.body.innerHTML = '';
  document.documentElement.classList.remove('dark');
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('renders /blog/:id with Seller Console theme, default 5-tab bottom nav, inline actions, and dot-free modals', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  const router = createMemoryRouter(
    [
      {
        path: '/blog/:id',
        element: (
          <AuthContext.Provider value={{ user: authorUser, logout: vi.fn() }}>
            <HomeNavbar user={authorUser} />
            <BlogDetail />
            <MobileAppNav homeShell />
          </AuthContext.Provider>
        ),
      },
    ],
    { initialEntries: ['/blog/calm-editorial-design'] }
  );

  await act(async () => {
    root.render(<RouterProvider router={router} />);
  });
  await until(() => find('h1.blog-detail-title'));

  // Seller Console theme wrapper & LivingDotfield
  expect(find('.sd-theme.lekhon-blog-detail-workspace')).toBeTruthy();
  expect(find('[data-testid="living-dotfield"]')).toBeTruthy();

  // Default 5-tab bottom nav is rendered (NOT old Like/Save/Share/Repost/Comment bar)
  const bottomNav = find('nav.mobile-app-bottom-nav');
  expect(bottomNav?.classList.contains('sd-home-bottom-tabs')).toBe(true);
  expect(bottomNav?.classList.contains('mobile-app-bottom-nav--content-mode')).toBe(false);
  expect(findAll('.mobile-app-bottom-nav__item')).toHaveLength(5);
  expect(find('.mobile-app-bottom-nav__item[aria-current="page"]')?.textContent).toContain('Home');
  expect(find('.blog-detail-mobile-actions')).toBeNull();

  // Inline action strip remains available on page
  expect(find('.blog-detail-action-strip')).toBeTruthy();

  // Sticky icon-only animated ChevronLeftIcon Back button (no visible text)
  const backBtn = find('button.sd-blog-back-overlay-btn[aria-label="Back to all blogs"]');
  expect(backBtn).toBeTruthy();
  expect(backBtn?.textContent.trim()).toBe('');
  expect(backBtn?.querySelector('path[d="m15 18-6-6 6-6"]')).toBeTruthy();

  // Small-screen vertical semi-transparent overlay rail has exact order: Like, Comments, Save, Share, (Repost for non-authors), Author Avatar
  const overlayBtns = findAll('.sd-blog-mobile-overlay-rail .sd-blog-overlay-btn');
  expect(overlayBtns.map((b) => b.getAttribute('aria-label'))).toEqual([
    'Like this blog',
    'View comments',
    'Save blog',
    'Share',
  ]);
  expect(overlayBtns.every((b) => b.classList.contains('sd-blog-pop-item'))).toBe(true);
  expect(find('.sd-blog-more-trigger')?.classList.contains('sd-blog-pop-item')).toBe(true);
  expect(find('.sd-blog-mobile-overlay-rail .sd-blog-overlay-avatar-link')?.classList.contains('sd-blog-pop-item')).toBe(true);
  expect(find('.sd-blog-mobile-overlay-rail .sd-blog-overlay-avatar-link')?.getAttribute('href')).toBe('/user/author-1');

  // Top-right three-dot menu renders owner controls without self-report or self-hide
  await act(async () => {
    find('button[aria-label="More blog options"]')?.click();
  });
  const menuItems = findAll('.sd-blog-more-popover [role="menuitem"]').map((el) => el.textContent.trim());
  expect(menuItems).toEqual([
    'Description',
    'Hidden recommendations',
    'Send feedback',
    'Edit',
    'Delete',
  ]);

  // Description dialog opens dot-free card
  await act(async () => {
    findAll('.sd-blog-more-popover [role="menuitem"]').find((el) => el.textContent.includes('Description'))?.click();
  });
  const descDialog = find('[role="dialog"][aria-label="Description"]');
  expect(descDialog?.classList.contains('sd-home-modal-card')).toBe(true);
  expect(descDialog?.textContent).toContain('Calm Editorial Design on Lekhon');
  await act(async () => {
    descDialog?.querySelector('.sd-home-btn-secondary')?.click();
  });

  // Clicking Save triggers the identical fill + bump + sprinkle burst animation
  const saveOverlayBtn = find('.sd-blog-mobile-overlay-rail button[aria-label="Save blog"]');
  await act(async () => {
    saveOverlayBtn?.click();
  });
  expect(find('.sd-blog-mobile-overlay-rail button[aria-label="Remove saved blog"] .sd-action-fill-anim')).toBeTruthy();
  expect(find('.sd-blog-mobile-overlay-rail button[aria-label="Remove saved blog"] .sd-action-bump-anim')).toBeTruthy();
  expect(findAll('.sd-blog-mobile-overlay-rail button[aria-label="Remove saved blog"] .sd-action-spark')).toHaveLength(8);
  expect(find('.sd-blog-mobile-overlay-rail button[aria-label="Remove saved blog"] .sd-action-ring')).toBeNull();

  // Share modal uses dot-free Seller Console card
  await act(async () => {
    find('.sd-blog-mobile-overlay-rail button[aria-label="Share"]')?.click();
  });
  const shareDialog = find('[role="dialog"][aria-label="Share this post"]');
  expect(shareDialog?.classList.contains('sd-home-modal-card')).toBe(true);
  await act(async () => {
    shareDialog?.querySelector('button[aria-label="Close"]')?.click();
  });

  // Delete modal uses compact dot-free danger pill
  await act(async () => {
    find('.blog-detail-action-strip button.is-danger')?.click();
  });
  const deleteDialog = find('[role="dialog"][aria-label="Delete Blog"]');
  expect(deleteDialog?.classList.contains('sd-home-modal-card')).toBe(true);
  expect(deleteDialog?.querySelector('.sd-home-btn-danger')?.textContent).toContain('Yes, Delete');
});

it('shows Repost for non-authors and omits Edit/Delete from three-dot menu', async () => {
  const viewerUser = { _id: 'viewer-99', username: 'reader', isSeller: false, role: 'user' };
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  const router = createMemoryRouter(
    [
      {
        path: '/blog/:id',
        element: (
          <AuthContext.Provider value={{ user: viewerUser, logout: vi.fn() }}>
            <BlogDetail />
          </AuthContext.Provider>
        ),
      },
    ],
    { initialEntries: ['/blog/calm-editorial-design'] }
  );

  await act(async () => {
    root.render(<RouterProvider router={router} />);
  });
  await until(() => find('h1.blog-detail-title'));

  const overlayBtns = findAll('.sd-blog-mobile-overlay-rail .sd-blog-overlay-btn');
  expect(overlayBtns.map((b) => b.getAttribute('aria-label'))).toEqual([
    'Like this blog',
    'View comments',
    'Save blog',
    'Share',
    'Repost',
  ]);
  expect(find('.sd-blog-mobile-overlay-rail .sd-blog-overlay-avatar-link')).toBeTruthy();

  await act(async () => {
    find('button[aria-label="More blog options"]')?.click();
  });
  const menuItems = findAll('.sd-blog-more-popover [role="menuitem"]').map((el) => el.textContent.trim());
  expect(menuItems).toEqual([
    'Description',
    'Report',
    'Not interested',
    "Don't recommend this author",
    'Hidden recommendations',
    'Send feedback',
  ]);
});

it('keeps content-action bottom nav on /article/:id unchanged', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  const router = createMemoryRouter(
    [
      {
        path: '/article/:id',
        element: (
          <AuthContext.Provider value={{ user: authorUser, logout: vi.fn() }}>
            <MobileAppNav homeShell={false} />
          </AuthContext.Provider>
        ),
      },
    ],
    { initialEntries: ['/article/some-article'] }
  );

  await act(async () => {
    root.render(<RouterProvider router={router} />);
  });
  expect(find('nav.mobile-app-bottom-nav')?.classList.contains('mobile-app-bottom-nav--content-mode')).toBe(true);
});
