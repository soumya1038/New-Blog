import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatSidebarShell from './ChatSidebarShell';

describe('ChatSidebarShell', () => {
  test('renders messaging controls and conversation content', () => {
    const markup = renderToStaticMarkup(
      <ChatSidebarShell selectedChat={null} searchQuery="alex" onSearch={vi.fn()} onClearSearch={vi.fn()} onCreateGroup={vi.fn()} t={value => value}>
        <p>Conversation row</p>
      </ChatSidebarShell>
    );
    expect(markup).toContain('Messaging');
    expect(markup).toContain('New Group');
    expect(markup).toContain('value="alex"');
    expect(markup).toContain('Clear search');
    expect(markup).toContain('Conversation row');
  });

  test('uses the mobile hidden state when a conversation is selected', () => {
    const markup = renderToStaticMarkup(
      <ChatSidebarShell selectedChat={{ _id: 'chat-1' }} searchQuery="" onSearch={vi.fn()} onClearSearch={vi.fn()} onCreateGroup={vi.fn()} t={value => value} />
    );
    expect(markup).toContain('hidden md:flex');
    expect(markup).not.toContain('Clear search');
  });
});
