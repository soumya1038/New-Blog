import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatConversationList from './ChatConversationList';

const t = (value, options = {}) => Object.entries(options).reduce((text, [key, replacement]) => text.replace(`{{${key}}}`, replacement), value);
const baseProps = {
  searchResults: [], conversations: [], groups: [], chats: [], selectedChat: null, currentUserId: 'me', activeCallsByGroup: {}, typingInConversations: new Map(), userStatuses: {}, viewedStatuses: new Set(), mutedUsers: new Set(), blockedUsers: new Set(), showConversationMenu: null, conversationMenuRef: { current: null }, formatDate: () => 'Today', getUserAvatar: user => user?.avatar || '/avatar.jpg', getUserDisplayName: user => user?.fullName || 'Unknown user', getGroupAvatar: group => group?.icon || '/group.jpg', isOnline: () => false, onSelectSearchResult: vi.fn(), onSelectGroup: vi.fn(), onSelectDirect: vi.fn(), onSelectSaved: vi.fn(), onToggleConversationMenu: vi.fn(), onMute: vi.fn(), onSafety: vi.fn(), onDelete: vi.fn(), onBlock: vi.fn(), onUnblock: vi.fn(), t
};

describe('ChatConversationList', () => {
  test('renders its empty state', () => {
    const markup = renderToStaticMarkup(<ChatConversationList {...baseProps} />);
    expect(markup).toContain('No conversations yet');
    expect(markup).toContain('Search for users to start chatting');
  });

  test('renders search results instead of existing conversations', () => {
    const markup = renderToStaticMarkup(<ChatConversationList {...baseProps} searchResults={[{ _id: 'user-1', fullName: 'Alex Doe' }]} conversations={[{}]} />);
    expect(markup).toContain('Alex Doe');
    expect(markup).not.toContain('No conversations yet');
  });

  test('renders group call and direct conversation state', () => {
    const group = { _id: 'group-1', isGroup: true, name: 'Core Team', members: [{}, {}], unreadCount: 3 };
    const direct = { user: { _id: 'user-2', fullName: 'Jamie Doe' }, lastMessage: { type: 'image', createdAt: 'now' }, unreadCount: 2 };
    const markup = renderToStaticMarkup(
      <ChatConversationList
        {...baseProps}
        conversations={[direct]}
        groups={[group]}
        chats={[group, direct]}
        activeCallsByGroup={{ 'group-1': { callType: 'video', participants: [{}, {}] } }}
        mutedUsers={new Set(['user-2'])}
        blockedUsers={new Set(['user-2'])}
        showConversationMenu="user-2"
      />
    );
    expect(markup).toContain('Core Team');
    expect(markup).toContain('Call in progress');
    expect(markup).toContain('2 joined');
    expect(markup).toContain('Jamie Doe');
    expect(markup).toContain('Photo');
    expect(markup).toContain('Blocked');
    expect(markup).toContain('Unmute');
    expect(markup).toContain('Unblock user');
  });

  test('renders Saved Messages even when there are no direct or group conversations', () => {
    const saved = { _id: 'saved', isSaved: true, lastMessage: { content: 'Remember this', createdAt: 'now' } };
    const markup = renderToStaticMarkup(<ChatConversationList {...baseProps} chats={[saved]} selectedChat={saved} />);
    expect(markup).toContain('Saved Messages');
    expect(markup).toContain('Remember this');
    expect(markup).not.toContain('No conversations yet');
  });
});
