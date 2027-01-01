// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthContext } from '../context/AuthContext';
import api from '../services/api';
import SellerDashboardLayout from './SellerDashboardLayout';
import SellerStoreNavbar from './SellerStoreNavbar';
import CatalogSellerNavbar from './CatalogSellerNavbar';

vi.mock('../services/api', () => ({
  default: { get: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock('../context/ThemeContext', () => ({
  useTheme: () => ({ isDark: false, toggleTheme: vi.fn() }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (text) => text, i18n: { language: 'en', changeLanguage: vi.fn() } }),
}));
vi.mock('./seller/LivingDotfield', () => ({ default: () => null }));

const sellerUser = { _id: 's-1', username: 'shop', name: 'Shop', isSeller: true };
const sampleNotifications = [
  {
    _id: 'n-1',
    type: 'new_order',
    message: 'New order #1001 received',
    isRead: false,
    createdAt: '2026-12-31T11:55:00.000Z',
    sender: { _id: 'b-1', username: 'buyer' },
  },
  {
    _id: 'n-2',
    type: 'like',
    message: 'reader liked your article "Notes"',
    isRead: true,
    createdAt: '2026-12-31T11:45:00.000Z',
    sender: { _id: 'r-1', username: 'reader' },
  },
];

let root;
let host;
const find = (sel) => document.querySelector(sel);
const flush = async () => {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('matchMedia', vi.fn((query) => ({
    matches: query.includes('reduced-motion'),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  api.get.mockImplementation(async (url) => {
    if (url === '/social/notifications') return { data: { notifications: sampleNotifications } };
    if (url === '/social/notifications/unread-count') return { data: { unreadCount: 1 } };
    return { data: {} };
  });
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each([
  ['SellerDashboardLayout', () => (
    <SellerDashboardLayout section="home" user={sellerUser}>
      <div>Body</div>
    </SellerDashboardLayout>
  )],
  ['SellerStoreNavbar', () => <SellerStoreNavbar user={sellerUser} unreadCount={1} />],
  ['CatalogSellerNavbar', () => <CatalogSellerNavbar user={sellerUser} unreadCount={1} />],
])('%s opens grouped notifications popup from the bell button', async (_, renderNode) => {
  await act(async () => {
    root.render(
      <AuthContext.Provider value={{ user: sellerUser, logout: vi.fn() }}>
        <MemoryRouter initialEntries={['/seller/dashboard']}>
          {renderNode()}
        </MemoryRouter>
      </AuthContext.Provider>
    );
  });
  await flush();

  const bellBtn = find('button[aria-haspopup="dialog"][aria-label*="Notifications"]');
  expect(bellBtn).toBeTruthy();
  await act(async () => bellBtn.click());
  await flush();

  expect(find('.sd-home-notif-popup.sd-notif-grouped')).toBeTruthy();
  expect(document.querySelectorAll('.sd-notif-group-card')).toHaveLength(2);
  expect(document.querySelectorAll('.sd-notif-group-reveal')).toHaveLength(0);

  await act(async () => find('.sd-home-notif-popup button[aria-label="Close"]').click());
  expect(find('.sd-home-notif-popup')).toBeNull();
});
