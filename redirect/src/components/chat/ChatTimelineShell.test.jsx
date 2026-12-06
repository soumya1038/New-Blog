import React, { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatTimelineShell from './ChatTimelineShell';

const props = {
  containerRef: createRef(),
  endRef: createRef(),
  onScroll: vi.fn(),
  publicUrl: '/app',
  loading: false,
  pinnedMessages: [
    { _id: 'pin-1', content: 'First pinned message', sender: { _id: 'me', fullName: 'Me' } },
    { _id: 'pin-2', content: 'Second pinned message', sender: { _id: 'friend', fullName: 'Friend' } },
  ],
  currentUserId: 'me',
  getUserDisplayName: user => user.fullName,
  pinDropdownOpen: true,
  pinDropdownRef: createRef(),
  onTogglePinDropdown: vi.fn(),
  onJumpToMessage: vi.fn(),
  onUnpinMessage: vi.fn(),
  typing: true,
  typingLabel: 'Friend is typing',
  isAtBottom: false,
  newMessageCount: 12,
  onJumpToBottom: vi.fn(),
  t: (value, options = {}) => Object.entries(options).reduce((text, [key, replacement]) => text.replace(`{{${key}}}`, replacement), value),
};

describe('ChatTimelineShell', () => {
  test('renders pinned navigation, messages, typing, and bounded new-message count', () => {
    const markup = renderToStaticMarkup(
      <ChatTimelineShell {...props}><p>Timeline message</p></ChatTimelineShell>
    );

    expect(markup).toContain('First pinned message');
    expect(markup).toContain('Second pinned message');
    expect(markup).toContain('Timeline message');
    expect(markup).toContain('Friend is typing');
    expect(markup).toContain('Jump to latest message');
    expect(markup).toContain('9+');
    expect(markup).toContain('/app/image/chat_light_background.png');
    expect(markup).toContain('role="log"');
    expect(markup).toContain('aria-live="polite"');
    expect(markup).toContain('aria-label="Message history"');
    expect(markup).toContain('12 new messages');
  });

  test('shows the loader instead of message children while loading', () => {
    const markup = renderToStaticMarkup(
      <ChatTimelineShell {...props} loading pinnedMessages={[]} typing={false} isAtBottom>
        <p>Hidden while loading</p>
      </ChatTimelineShell>
    );

    expect(markup).toContain('Loading messages...');
    expect(markup).not.toContain('Hidden while loading');
    expect(markup).not.toContain('Jump to latest message');
  });
});
