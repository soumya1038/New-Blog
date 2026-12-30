// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import Drafts from './Drafts';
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
vi.mock('../components/seller/LivingDotfield', () => ({
  default: ({ isDark }) => <div data-testid="living-dotfield" data-dark={String(isDark)} />,
}));
vi.mock('react-hot-toast', () => {
  const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { default: toast, Toaster: () => null };
});

const authorUser = { _id: 'user-1', username: 'soum', isSeller: true, role: 'user' };
const sampleDrafts = [
  {
    _id: 'd-1',
    title: 'Nothing Phone Review',
    content: '# Draft heading\nDetailed smartphone impressions.',
    tags: ['tech', 'phones', 'review', 'india'],
    wordCount: 503,
    isScheduled: false,
    isArticle: false,
    isShortBlog: false,
    updatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
  },
  {
    _id: 'd-2',
    title: 'Scheduled Editorial',
    content: 'Planned release note.',
    tags: ['editorial'],
    wordCount: 120,
    isScheduled: true,
    scheduledPublishDate: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    isArticle: true,
    isShortBlog: false,
    updatedAt: new Date().toISOString(),
  },
];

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
  api.get.mockResolvedValue({ data: { success: true, drafts: sampleDrafts } });
});

afterEach(async () => {
  if (root) {
    await act(async () => root.unmount());
    root = null;
  }
  document.body.innerHTML = '';
  document.documentElement.classList.remove('dark');
  vi.clearAllMocks();
});

it('renders /drafts with Seller Console theme, active nav, summary, filters, search, and dot-free modals', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  const router = createMemoryRouter(
    [
      {
        path: '/drafts',
        element: (
          <AuthContext.Provider value={{ user: authorUser, logout: vi.fn() }}>
            <HomeNavbar user={authorUser} />
            <Drafts />
            <MobileAppNav homeShell />
          </AuthContext.Provider>
        ),
      },
    ],
    { initialEntries: ['/drafts'] }
  );

  await act(async () => {
    root.render(<RouterProvider router={router} />);
  });
  await until(() => find('h1.sd-drafts-title'));

  expect(find('.sd-theme.lekhon-drafts-workspace')).toBeTruthy();
  expect(find('.sd-home-bar__center a[href="/drafts"]')?.getAttribute('aria-current')).toBe('page');
  expect(find('.mobile-app-bottom-nav.sd-home-bottom-tabs a[href="/create"]')?.getAttribute('aria-current')).toBe('page');
  expect(findAll('.sd-draft-card')).toHaveLength(2);
  expect(findAll('.sd-drafts-summary__val').map((el) => el.textContent)).toEqual(['2', '1', '1', '623']);

  // Filter to Scheduled
  await act(async () => {
    find('input[name="drafts-filter"][value="scheduled"]').click();
  });
  expect(findAll('.sd-draft-card')).toHaveLength(1);
  expect(find('.sd-draft-card__title')?.textContent).toBe('Scheduled Editorial');

  // Open Reschedule modal (uses custom SellerDatePicker / SellerTimePicker)
  await act(async () => {
    findAll('.sd-draft-action-btn').find((b) => b.textContent.includes('Reschedule')).click();
  });
  expect(find('[role="dialog"][aria-label="Reschedule Publication"]')?.classList.contains('sd-home-modal-card')).toBe(true);
  expect(find('#drafts-reschedule-date')).toBeTruthy();
  expect(find('#drafts-reschedule-time')).toBeTruthy();
  await act(async () => {
    find('[role="dialog"][aria-label="Reschedule Publication"] .sd-home-btn-secondary').click();
  });

  // Search activates search pill curve, deselects last-used filter pill, and renders a single clear button
  await act(async () => {
    find('input[name="drafts-filter"][value="all"]').click();
  });
  const searchInput = find('input[aria-label="Search drafts"]');
  expect(searchInput?.getAttribute('type')).toBe('text');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(searchInput, 'Nothing');
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(findAll('.sd-draft-card')).toHaveLength(1);
  expect(find('.sd-search-pill')?.getAttribute('data-active')).toBe('true');
  expect(findAll('input[name="drafts-filter"]:checked')).toHaveLength(0);
  expect(findAll('.sd-search-pill button[aria-label="Clear search"]')).toHaveLength(1);

  // Delete modal uses compact dot-free danger pill
  await act(async () => {
    find('.sd-draft-action-btn--danger').click();
  });
  const deleteDialog = find('[role="dialog"][aria-label="Delete Draft"]');
  expect(deleteDialog?.classList.contains('sd-home-modal-card')).toBe(true);
  expect(deleteDialog?.querySelector('.sd-home-btn-danger')?.textContent).toContain('Yes, Delete');
  await act(async () => {
    deleteDialog?.querySelector('.sd-home-btn-secondary').click();
  });

  // Clearing search restores the previously selected filter pill
  await act(async () => {
    find('.sd-search-pill button[aria-label="Clear search"]').click();
  });
  expect(find('.sd-search-pill')?.getAttribute('data-active')).toBe('false');
  expect(find('input[name="drafts-filter"][value="all"]')?.checked).toBe(true);
  expect(findAll('.sd-draft-card')).toHaveLength(2);
});

it('shows skeleton loading cards and summary placeholders on initial reload and refresh', async () => {
  let resolveInitial;
  let resolveRefresh;
  api.get
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveInitial = resolve;
        })
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve;
        })
    );

  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  const router = createMemoryRouter(
    [
      {
        path: '/drafts',
        element: (
          <AuthContext.Provider value={{ user: authorUser, logout: vi.fn() }}>
            <Drafts />
          </AuthContext.Provider>
        ),
      },
    ],
    { initialEntries: ['/drafts'] }
  );

  await act(async () => {
    root.render(<RouterProvider router={router} />);
  });
  expect(findAll('.sd-draft-skeleton-card')).toHaveLength(4);
  expect(find('.sd-drafts-summary')?.getAttribute('aria-busy')).toBe('true');

  await act(async () => {
    resolveInitial({ data: { success: true, drafts: sampleDrafts } });
  });
  await until(() => findAll('.sd-draft-card:not(.sd-draft-skeleton-card)').length === 2);
  expect(findAll('.sd-draft-skeleton-card')).toHaveLength(0);

  // Clicking Refresh triggers skeleton loading again
  await act(async () => {
    findAll('.sd-drafts-header-actions button').find((b) => b.textContent.includes('Refresh')).click();
  });
  expect(findAll('.sd-draft-skeleton-card')).toHaveLength(2);
  expect(find('.sd-drafts-summary')?.getAttribute('aria-busy')).toBe('true');

  await act(async () => {
    resolveRefresh({ data: { success: true, drafts: sampleDrafts } });
  });
  await until(() => findAll('.sd-draft-skeleton-card').length === 0);
  expect(findAll('.sd-draft-card')).toHaveLength(2);
});
