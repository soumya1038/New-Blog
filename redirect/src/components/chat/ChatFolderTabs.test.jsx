import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatFolderTabs from './ChatFolderTabs';

describe('ChatFolderTabs', () => {
  test('renders all, archived, custom folders and creation control', () => {
    const markup = renderToStaticMarkup(<ChatFolderTabs folders={[{ key: 'work', title: 'Work' }]} active="work" onSelect={vi.fn()} onCreate={vi.fn()} onDelete={vi.fn()} t={(value, options = {}) => value.replace('{{title}}', options.title || '')} />);
    expect(markup).toContain('All');
    expect(markup).toContain('Archived');
    expect(markup).toContain('Work');
    expect(markup).toContain('Create chat folder');
    expect(markup).toContain('aria-selected="true"');
    expect(markup).toContain('Delete Work folder');
    expect(markup).toContain('role="tablist"');
    expect(markup).toContain('tabindex="0"');
    expect(markup).toContain('tabindex="-1"');
  });
});
