import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatMessageSearchPanel from './ChatMessageSearchPanel';

const props = { visible: true, query: 'telegram', global: true, results: [{ messageId: 'one', snippet: 'A Telegram-like search result', createdAt: '2026-07-23T10:00:00.000Z' }], loading: false, error: '', onQueryChange: vi.fn(), onGlobalChange: vi.fn(), onSearch: vi.fn(), onResult: vi.fn(), onClose: vi.fn(), t: value => value };

describe('ChatMessageSearchPanel', () => {
  test('renders bounded global/current search and authorized result snippets', () => {
    const markup = renderToStaticMarkup(<ChatMessageSearchPanel {...props} />);
    expect(markup).toContain('Search all my chats');
    expect(markup).toContain('maxLength="80"');
    expect(markup).toContain('A Telegram-like search result');
    expect(markup).toContain('aria-live="polite"');
    expect(markup).toContain('Sender');
    expect(markup).toContain('Message type');
    expect(markup).toContain('From date');
    expect(markup).toContain('To date');
  });
  test('does not render while closed', () => expect(renderToStaticMarkup(<ChatMessageSearchPanel {...props} visible={false} />)).toBe(''));
});
