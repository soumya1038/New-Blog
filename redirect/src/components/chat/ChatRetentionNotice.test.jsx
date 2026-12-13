import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatRetentionNotice from './ChatRetentionNotice';

describe('ChatRetentionNotice', () => {
  test('states the migrated and legacy retention boundaries without a blanket deletion claim', () => {
    const markup = renderToStaticMarkup(
      <ChatRetentionNotice t={value => value} onDismiss={vi.fn()} onReviewPolicy={vi.fn()} />
    );

    expect(markup).toContain('Migrated cloud chats keep their history');
    expect(markup).toContain('Legacy chats may still use the documented 30-day fallback');
    expect(markup).toContain('Review messaging and cloud history');
    expect(markup).not.toContain('All messages are automatically deleted');
  });
});
