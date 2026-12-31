// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import api from '../services/api';
import sound from '../utils/soundManager';
import Notifications from './Notifications';

vi.mock('../services/api', () => ({ default: { get: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock('../utils/soundManager', () => ({ default: { play: vi.fn() } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: text => text }) }));

it('opens a quiet seller reply at the purchased variant without deleting the notice', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.body.appendChild(document.createElement('main')));
  const reply = { _id: 'notice', type: 'review_reply', message: 'The seller replied to your product review.',
    productSlug: 'blue-mug', productVariantId: 'ocean & sky', silent: true, createdAt: new Date() };
  api.get.mockResolvedValue({ data: { notifications: [reply] } });
  try {
    await act(async () => root.render(<MemoryRouter><Notifications/></MemoryRouter>));
    expect(document.body.textContent).toContain(reply.message);
    const link = document.querySelector('a[href*="blue-mug"]');
    expect(link.getAttribute('href')).toBe('/marketplace/blue-mug?variant=ocean%20%26%20sky');
    await act(async () => link.click());
    expect(api.put).toHaveBeenCalledWith('/social/notifications/notice/read');
    expect(api.delete).not.toHaveBeenCalled();
    expect(sound.play).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  }
});
