// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext';
import CreateBlog from './CreateBlog';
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
  default: { get: vi.fn(() => Promise.resolve({ data: { products: [], Technology: ["Smartphones"] } })), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock('../components/seller/LivingDotfield', () => ({
  default: ({ isDark }) => <div data-testid="living-dotfield" data-dark={String(isDark)} />,
}));
vi.mock('react-simplemde-editor', () => ({
  default: ({ value, onChange, options }) => (
    <textarea
      data-testid="mock-simplemde"
      placeholder={options?.placeholder || ''}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));
vi.mock('react-hot-toast', () => {
  const toast = Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
  });
  return { default: toast, Toaster: () => null };
});

const verifiedSeller = {
  _id: 'user-1',
  username: 'soum',
  isSeller: true,
  isVerified: true,
  role: 'user',
};

const unverifiedUser = {
  _id: 'user-2',
  username: 'reader',
  isSeller: false,
  isVerified: false,
  role: 'user',
};

let root;
let router;
const find = (sel) => document.querySelector(sel);
const findAll = (sel) => [...document.querySelectorAll(sel)];

const mountCreate = async ({ user = verifiedSeller } = {}) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  router = createMemoryRouter(
    [
      {
        path: '/create',
        element: (
          <AuthContext.Provider value={{ user, logout: vi.fn() }}>
            <HomeNavbar user={user} />
            <CreateBlog />
            <MobileAppNav homeShell />
          </AuthContext.Provider>
        ),
      },
      { path: '/home', element: <div data-testid="home-route">Home</div> },
    ],
    { initialEntries: ['/create'] }
  );

  await act(async () => {
    root.render(<RouterProvider router={router} />);
  });
};

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.documentElement.classList.add('dark');
  if (!window.matchMedia) {
    window.matchMedia = () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  }
});

afterEach(async () => {
  if (root) {
    await act(async () => root.unmount());
    root = null;
  }
  router = null;
  document.body.innerHTML = '';
  document.documentElement.classList.remove('dark');
});

it('renders /create with Seller Console workspace, dotfield, active navbar/bottom nav, and two-column layout', async () => {
  await mountCreate();

  expect(find('.sd-theme.lekhon-create-workspace')).toBeTruthy();
  expect(find('[data-testid="living-dotfield"]')?.getAttribute('data-dark')).toBe('true');
  expect(find('.sd-home-bar__create-pill')?.getAttribute('aria-current')).toBe('page');
  expect(find('.mobile-app-bottom-nav.sd-home-bottom-tabs a[href="/create"]')?.getAttribute('aria-current')).toBe('page');
  expect(find('h1.sd-create-title')?.textContent).toBe('Create New Blog');
  expect(find('aside.sd-create-sidebar')).toBeTruthy();
  expect(find('.sd-create-action-stack button[type="submit"]')?.textContent).toContain('Publish');
});

it('switches between Blog, Article, and Short modes and gates Article for unverified users', async () => {
  await mountCreate({ user: verifiedSeller });

  const articleRadio = find('input[name="create-content-mode"][value="article"]');
  expect(articleRadio.disabled).toBe(false);
  await act(async () => {
    articleRadio.click();
  });
  expect(find('h1.sd-create-title')?.textContent).toBe('Create Article');
  expect(find('.sd-create-template-strip')).toBeTruthy();

  const shortRadio = find('input[name="create-content-mode"][value="short"]');
  await act(async () => {
    shortRadio.click();
  });
  expect(find('h1.sd-create-title')?.textContent).toBe('Create Short Blog');
  expect(find('textarea.sd-create-short-textarea')).toBeTruthy();

  await act(async () => root.unmount());
  document.body.innerHTML = '';
  await mountCreate({ user: unverifiedUser });
  expect(find('input[name="create-content-mode"][value="article"]').disabled).toBe(true);
});

it('supports tags, preview toggle, schedule fields, AI seller modal, and Cancel confirmation modal', async () => {
  await mountCreate();

  // Tags add & remove
  const tagInput = find('#create-tags');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(tagInput, 'editorial');
    tagInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    tagInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(find('.sd-create-tag-chip')?.textContent).toContain('editorial');
  await act(async () => {
    find('.sd-create-tag-chip button').click();
  });
  expect(find('.sd-create-tag-chip')).toBeNull();

  // Preview mode toggle
  const previewBtn = findAll('.sd-create-seg__btn').find((b) => b.textContent.includes('Preview'));
  await act(async () => {
    previewBtn.click();
  });
  expect(find('.sd-create-preview-pane')).toBeTruthy();

  // Schedule toggle
  const scheduleCheckbox = find('input[aria-label="Schedule Publication"]');
  await act(async () => {
    scheduleCheckbox.click();
  });
  expect(find('#create-schedule-date')).toBeTruthy();
  expect(find('#create-schedule-time')).toBeTruthy();
  expect(find('.sd-create-action-stack button[type="submit"]')?.textContent).toContain('Schedule');

  // Writing Scan modal (seller styling, no sd-glass-dialog)
  const aiBtn = find('button.sd-create-ai-trigger');
  await act(async () => {
    aiBtn.click();
  });
  const aiDialog = find('[role="dialog"][aria-label="Scan writing"]');
  expect(aiDialog?.classList.contains('sd-home-modal-card')).toBe(true);
  expect(aiDialog?.querySelector('.sd-home-btn-primary')).toBeTruthy();
  expect(aiDialog?.querySelector('.sd-home-btn-secondary')).toBeTruthy();
  await act(async () => {
    aiDialog.querySelector('.sd-home-btn-secondary').click();
  });

  // Unsaved changes Cancel modal uses compact seller buttons
  const titleInput = find('#create-post-title');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(titleInput, 'Draft Title');
    titleInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const cancelBtn = findAll('.sd-create-action-row button').find((b) => b.textContent.trim() === 'Cancel');
  await act(async () => {
    cancelBtn.click();
  });
  const cancelDialog = find('[role="dialog"][aria-label="Unsaved Changes"]');
  expect(cancelDialog?.classList.contains('sd-home-modal-card')).toBe(true);
  expect(cancelDialog?.querySelector('.sd-home-btn-secondary')?.textContent).toContain('Stay');
  expect(cancelDialog?.querySelector('.sd-home-btn-danger')?.textContent).toContain('Yes, Leave');
});

it('uses unified custom SellerSelect dropdowns and updates compact Publish readiness telemetry', async () => {
  await mountCreate();

  // No native <select> elements remain anywhere inside /create
  expect(findAll('.lekhon-create-workspace select')).toHaveLength(0);

  // Compact telemetry strip + 5-segment readiness bar
  expect(findAll('.sd-create-telemetry__cell')).toHaveLength(4);
  const progress = find('[role="progressbar"][aria-label="Post readiness"]');
  expect(progress?.getAttribute('aria-valuenow')).toBe('0');

  // Entering title advances readiness to 1/5
  const titleInput = find('#create-post-title');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(titleInput, 'Editorial Polish');
    titleInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(progress?.getAttribute('aria-valuenow')).toBe('1');

  // Category custom dropdown opens, selects option, closes cleanly on Escape
  const catTrigger = find('#create-category');
  await act(async () => {
    catTrigger.click();
  });
  const listbox = find('#create-category-listbox');
  expect(listbox).toBeTruthy();
  const techOption = [...listbox.querySelectorAll('[role="option"]')].find((el) => el.textContent.includes('Technology'));
  await act(async () => {
    techOption.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });
  expect(catTrigger.textContent).toContain('Technology');
  expect(find('#create-category-listbox')).toBeNull();

  await act(async () => {
    catTrigger.click();
  });
  expect(find('#create-category-listbox')).toBeTruthy();
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(find('#create-category-listbox')).toBeNull();

  // Product Tags custom dropdown switches to External product (showing platform SellerSelect)
  const modeTrigger = find('button[aria-label="Product tag source"]');
  await act(async () => {
    modeTrigger.click();
  });
  const extOption = [...findAll('[role="option"]')].find((el) => el.textContent.includes('External product'));
  await act(async () => {
    extOption.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });
  expect(find('button[aria-label="External product platform"]')).toBeTruthy();

  // Search card lives in the main writing column; Schedule Publication lives inside Publish card
  expect(find('.sd-create-main .sd-create-search-card #create-meta-desc')).toBeTruthy();
  expect(find('.sd-create-sidebar-actions input[aria-label="Schedule Publication"]')).toBeTruthy();
  expect(find('.sd-create-sidebar .sd-create-search-card')).toBeNull();

  // UI-only Subheading & Subcategory controls render cleanly
  expect(find('#create-post-subheading')).toBeTruthy();
  const subcatTrigger = find('#create-subcategory');
  expect(subcatTrigger).toBeTruthy();
  await act(async () => {
    subcatTrigger.click();
  });
  const subcatOpt = [...findAll('#create-subcategory-listbox [role="option"]')].find((el) => el.textContent.includes('Smartphones'));
  expect(subcatOpt).toBeTruthy();
  await act(async () => {
    subcatOpt.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });
  expect(subcatTrigger.textContent).toContain('Smartphones');

  // Comma-separated tags split cleanly into individual chips
  const tagInput = find('#create-tags');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(tagInput, 'alpha, beta, gamma');
    tagInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    tagInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(findAll('.sd-create-tag-chip')).toHaveLength(3);

  // Editor footer, Title Ideas, and Improve Content removed; Scan replaces Generate; Generate Tags moved to Tags section
  expect(find('.sd-create-editor-footer')).toBeNull();
  expect(find('.sd-create-ai-trigger')?.textContent?.trim()).toBe('Scan');
  expect(findAll('button').some((b) => b.textContent.includes('Title Ideas'))).toBe(false);
  expect(find('button[aria-label="Improve content"]')).toBeNull();
  expect(findAll('.sd-create-sidebar button').some((b) => b.textContent.includes('Generate Tags'))).toBe(true);

  // Schedule custom calendar & time pickers open frosted dialogs
  const schedToggle = find('input[aria-label="Schedule Publication"]');
  await act(async () => {
    schedToggle.click();
  });
  await act(async () => {
    find('#create-schedule-date').click();
  });
  expect(find('[role="dialog"][aria-label="Choose publish date"]')).toBeTruthy();
  await act(async () => {
    find('#create-schedule-time').click();
  });
  expect(find('[role="dialog"][aria-label="Choose publish time"]')).toBeTruthy();
});
