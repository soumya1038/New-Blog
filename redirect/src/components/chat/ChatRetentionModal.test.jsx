import React from 'react';
import { describe, expect, test, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import ChatRetentionModal from './ChatRetentionModal';

describe('ChatRetentionModal', () => {
  test('explains new-message scope and offers bounded durations', () => {
    const markup = renderToStaticMarkup(<ChatRetentionModal open retention={{ mode: 'auto_delete', seconds: 604800, version: 2 }} loading={false} saving={false} error="" onClose={vi.fn()} onSave={vi.fn()} />);
    expect(markup).toContain('only to messages sent after');
    expect(markup).toContain('1 week');
    expect(markup).toContain('does not erase backups immediately');
  });
  test('does not render while closed', () => expect(renderToStaticMarkup(<ChatRetentionModal open={false} />)).toBe(''));
});
