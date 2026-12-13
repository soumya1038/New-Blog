import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatMultiSelectToolbar from './ChatMultiSelectToolbar';

describe('ChatMultiSelectToolbar', () => {
  const props = { onCancel: vi.fn(), onForward: vi.fn(), onDelete: vi.fn(), busy: false, t: value => value };
  test('renders the count and bounded actions', () => {
    const markup = renderToStaticMarkup(<ChatMultiSelectToolbar {...props} count={3} />);
    expect(markup).toContain('Selected message actions');
    expect(markup).toContain('>3<');
    expect(markup).toContain('Forward');
    expect(markup).toContain('Delete for me');
  });
  test('renders nothing without selected messages', () => expect(renderToStaticMarkup(<ChatMultiSelectToolbar {...props} count={0} />)).toBe(''));
});
