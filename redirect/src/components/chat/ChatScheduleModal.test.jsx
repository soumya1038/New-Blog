import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatScheduleModal from './ChatScheduleModal';

const props = { visible: true, scheduledAt: '2026-07-24T10:30', silent: true, items: [{ _id: 'one', content: 'Later', scheduledAt: '2026-07-24T10:30:00.000Z', silent: true }], saving: false, error: '', onScheduledAtChange: vi.fn(), onSilentChange: vi.fn(), onSubmit: vi.fn(), onSendSilent: vi.fn(), onCancelItem: vi.fn(), onClose: vi.fn(), t: value => value };

describe('ChatScheduleModal', () => {
  test('renders UTC-safe scheduling input, silent options and cancelable pending messages', () => {
    const markup = renderToStaticMarkup(<ChatScheduleModal {...props} />);
    expect(markup).toContain('type="datetime-local"');
    expect(markup).toContain('Send silently now');
    expect(markup).toContain('Later');
    expect(markup).toContain('Cancel scheduled message');
  });
  test('does not render while closed', () => expect(renderToStaticMarkup(<ChatScheduleModal {...props} visible={false} />)).toBe(''));
});
