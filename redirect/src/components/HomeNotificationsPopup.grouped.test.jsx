// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import api from '../services/api';
import HomeNotificationsPopup from './HomeNotificationsPopup';
import {
  formatRelativeTime,
  getSwipeDismissThreshold,
  groupNotifications,
} from '../utils/groupNotifications';

vi.mock('../services/api', () => ({
  default: { get: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (text) => text }),
}));

const sampleUser = { _id: 'u-1', username: 'soumya', role: 'user' };
const now = Date.parse('2026-12-31T12:00:00.000Z');
const sampleNotifications = [
  {
    _id: 'n-1',
    type: 'like',
    message: 'soum liked your article "Start a SAS project now a days"',
    isRead: false,
    createdAt: '2026-12-31T11:55:00.000Z',
    sender: { _id: 's-1', username: 'soum' },
  },
  {
    _id: 'n-2',
    type: 'comment',
    message: 'soum commented on your blog "Notes"',
    isRead: false,
    createdAt: '2026-12-31T11:50:00.000Z',
    sender: { _id: 's-1', username: 'soum' },
  },
  {
    _id: 'n-3',
    type: 'follow',
    message: 'meera started following you',
    isRead: true,
    createdAt: '2026-12-31T11:40:00.000Z',
    sender: { _id: 's-2', username: 'meera' },
  },
  {
    _id: 'n-4',
    type: 'message',
    message: 'meera sent you a message',
    isRead: false,
    createdAt: '2026-12-31T11:30:00.000Z',
    sender: { _id: 's-2', username: 'meera' },
  },
  {
    _id: 'n-5',
    type: 'order_shipped',
    message: 'Your order #LEK-101 has shipped',
    isRead: false,
    createdAt: '2026-12-31T11:00:00.000Z',
    sender: { _id: 'sys', username: 'lekhon' },
  },
  {
    _id: 'n-6',
    type: 'publish',
    silent: true,
    message: 'Digest summary is ready',
    isRead: true,
    createdAt: '2026-12-31T10:00:00.000Z',
    sender: { _id: 'sys', username: 'lekhon' },
  },
  {
    _id: 'n-7',
    type: 'moderation',
    message: 'Listing review completed',
    isRead: true,
    createdAt: '2026-12-31T09:00:00.000Z',
    sender: { _id: 'sys', username: 'lekhon' },
  },
];

let root;
let host;
const find = (sel) => document.querySelector(sel);
const findAll = (sel) => [...document.querySelectorAll(sel)];
const flush = async () => {
  for (let i = 0; i < 6; i += 1) {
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
  api.get.mockResolvedValue({ data: { notifications: sampleNotifications } });
  api.put.mockResolvedValue({ data: { success: true } });
  api.delete.mockResolvedValue({ data: { success: true } });
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('groups notifications into social, messages, marketplace, other, and silent buckets', () => {
  const groups = groupNotifications(sampleNotifications);
  expect(groups.map((g) => g.key)).toEqual(['social', 'messages', 'marketplace', 'other', 'silent']);
  expect(groups[0].items.map((i) => i._id)).toEqual(['n-1', 'n-2', 'n-3']);
  expect(groups[0].unreadCount).toBe(2);
  expect(groups[4].items.map((i) => i._id)).toEqual(['n-6']);
});

it('computes swipe dismiss threshold strictly at 50% of viewport width and formats relative time', () => {
  expect(getSwipeDismissThreshold(390)).toBe(195);
  expect(getSwipeDismissThreshold(502)).toBe(251);
  expect(getSwipeDismissThreshold(1280)).toBe(640);
  expect(formatRelativeTime('2026-12-31T11:59:30.000Z', now)).toBe('now');
  expect(formatRelativeTime('2026-12-31T11:48:00.000Z', now)).toBe('12m');
  expect(formatRelativeTime('2026-12-31T10:00:00.000Z', now)).toBe('2h');
  expect(formatRelativeTime('2026-12-28T12:00:00.000Z', now)).toBe('3d');
});

it('renders grouped connected section cards with expand/collapse and individual Undo dismiss when grouped=true', async () => {
  await act(async () => {
    root.render(
      <MemoryRouter>
        <HomeNotificationsPopup open onClose={vi.fn()} user={sampleUser} grouped />
      </MemoryRouter>
    );
  });
  await flush();

  expect(find('.sd-notif-grouped')).toBeTruthy();
  const cards = findAll('.sd-notif-group-card');
  expect(cards).toHaveLength(5);
  expect(cards[0].getAttribute('data-group')).toBe('social');
  expect(cards[4].classList.contains('is-silent')).toBe(true);

  // No phantom reveal box behind dragged grouped notification rows
  expect(findAll('.sd-notif-group-reveal')).toHaveLength(0);

  // Social group has 3 items: previews 2 with "+1 more" and count pill "3"
  const previewRows = cards[0].querySelectorAll('.sd-notif-group-row');
  expect(previewRows).toHaveLength(2);
  expect(previewRows[1].classList.contains('is-card-bottom')).toBe(false);
  expect(cards[0].querySelector('.sd-notif-group-more')?.textContent).toBe('+1 more');
  expect(cards[0].querySelector('.sd-notif-group-toggle')?.textContent?.trim()).toBe('3');

  // Single-item groups mark their only visible row as the bottom outer edge
  expect(cards[1].querySelector('.sd-notif-group-row')?.classList.contains('is-card-bottom')).toBe(true);

  // Expand to reveal all 3 rows inside the same connected card border
  await act(async () => {
    cards[0].querySelector('.sd-notif-group-toggle').click();
  });
  const expandedRows = cards[0].querySelectorAll('.sd-notif-group-row');
  expect(expandedRows).toHaveLength(3);
  expect(expandedRows[0].classList.contains('is-card-bottom')).toBe(false);
  expect(expandedRows[2].classList.contains('is-card-bottom')).toBe(true);
  expect(cards[0].querySelector('.sd-notif-group-more')).toBeNull();

  // Dismiss one row inside the group and Undo cleanly
  await act(async () => {
    cards[0].querySelector('button[aria-label="Clear notification"]').click();
  });
  for (let i = 0; i < 20 && cards[0].querySelectorAll('.sd-notif-group-row').length !== 2; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  expect(cards[0].querySelectorAll('.sd-notif-group-row')).toHaveLength(2);
  expect(find('.sd-home-notif-undo')?.textContent).toContain('Undo');
  await act(async () => {
    find('.sd-home-notif-undo button').click();
  });
  expect(cards[0].querySelectorAll('.sd-notif-group-row')).toHaveLength(3);
  expect(api.delete).not.toHaveBeenCalled();
});

it('keeps the original flat notification list when grouped is false', async () => {
  await act(async () => {
    root.render(
      <MemoryRouter>
        <HomeNotificationsPopup open onClose={vi.fn()} user={sampleUser} />
      </MemoryRouter>
    );
  });
  await flush();

  expect(find('.sd-notif-grouped')).toBeNull();
  expect(find('.sd-home-notif-list')).toBeTruthy();
  expect(findAll('.sd-home-notif-item')).toHaveLength(sampleNotifications.length);
});
