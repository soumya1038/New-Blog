// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import EditBlog from './EditBlog';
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
vi.mock('react-simplemde-editor', () => ({
  default: ({ value, onChange }) => (
    <textarea data-testid="mock-simplemde" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));
vi.mock('react-hot-toast', () => {
  const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { default: toast, Toaster: () => null };
});

const authorUser = {
  _id: 'user-1',
  username: 'soum',
  isSeller: true,
  isVerified: true,
  role: 'user',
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
  api.get.mockImplementation((url) => {
    if (url === '/articles/post-1') return Promise.reject(new Error('not article'));
    if (url === '/shorts/post-1') return Promise.reject(new Error('not short'));
    if (url === '/blogs/post-1') {
      return Promise.resolve({
        data: {
          blog: {
            _id: 'post-1',
            author: { _id: 'user-1' },
            title: 'Existing Blog Title',
            content: 'Hello from existing blog content.',
            tags: ['design', 'ui'],
            category: 'Technology',
            subcategory: 'Software',
            subheading: 'From the server',
            coverImage: '',
            metaDescription: 'Existing meta',
            isDraft: false,
            isScheduled: false,
            videoUrls: [''],
            galleryImages: [],
          },
        },
      });
    }
    return Promise.resolve({ data: { products: [] } });
  });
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

it('renders /edit/:id with the Seller Console studio UI matching /create', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  const router = createMemoryRouter(
    [
      {
        path: '/edit/:id',
        element: (
          <AuthContext.Provider value={{ user: authorUser, logout: vi.fn() }}>
            <HomeNavbar user={authorUser} />
            <EditBlog />
            <MobileAppNav homeShell />
          </AuthContext.Provider>
        ),
      },
    ],
    { initialEntries: ['/edit/post-1'] }
  );

  await act(async () => {
    root.render(<RouterProvider router={router} />);
  });
  await until(() => find('h1.sd-create-title'));

  expect(find('.sd-theme.lekhon-create-workspace')).toBeTruthy();
  expect(find('h1.sd-create-title')?.textContent).toBe('Edit Blog');
  expect(find('#edit-post-title')?.value).toBe('Existing Blog Title');
  expect(find('#edit-post-subheading').value).toBe('From the server');
  expect(find('#edit-subcategory')).toBeTruthy();
  expect(findAll('.lekhon-create-workspace select')).toHaveLength(0);
  expect(find('.sd-create-editor-footer')).toBeNull();
  expect(find('.sd-create-ai-trigger')?.textContent?.trim()).toBe('Scan');
  expect(findAll('.sd-create-sidebar button').some((b) => b.textContent.includes('Generate Tags'))).toBe(true);
  expect(find('.sd-create-main .sd-create-search-card #edit-meta-desc')).toBeTruthy();
  expect(find('.sd-create-sidebar-actions input[aria-label="Schedule Publication"]')).toBeTruthy();
  expect(find('.sd-create-action-stack button[type="submit"]')?.textContent).toContain('Update');
  expect(find('.mobile-app-bottom-nav.sd-home-bottom-tabs a[href="/create"]')?.getAttribute('aria-current')).toBe('page');
  expect(findAll('.sd-create-tag-chip')).toHaveLength(2);
  api.put.mockResolvedValue({ data: { blog: { _id: 'post-1' } } });
  await act(async () => {
    const input = find('#edit-post-subheading');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Edited subtitle');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => find('form.create-edit-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(api.put).toHaveBeenCalledWith('/blogs/post-1', expect.objectContaining({
    subheading: 'Edited subtitle', subcategory: 'Software', isDraft: false
  }));
});
