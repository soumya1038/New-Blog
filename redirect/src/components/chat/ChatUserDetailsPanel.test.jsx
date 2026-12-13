import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatUserDetailsPanel from './ChatUserDetailsPanel';

const createProps = (overrides = {}) => ({
  selectedChat: { _id: 'user-1', username: 'friend', bio: 'About friend' },
  statuses: [{ _id: 'status-1', image: 'https://example.test/status.jpg' }],
  currentStatusIndex: 0,
  statusProgress: 40,
  getStatusImage: status => status.image,
  getAvatar: () => 'https://example.test/avatar.jpg',
  getDisplayName: () => 'Friend',
  online: true,
  statusViewed: false,
  muted: false,
  blocked: false,
  t: value => value,
  onOpenStatus: vi.fn(),
  onOpenImage: vi.fn(),
  onViewProfile: vi.fn(),
  onCallHistory: vi.fn(),
  onToggleMute: vi.fn(),
  onSafetyHelp: vi.fn(),
  onMessagingPolicy: vi.fn(),
  onClear: vi.fn(),
  onDelete: vi.fn(),
  onToggleBlock: vi.fn(),
  ...overrides,
});

describe('ChatUserDetailsPanel', () => {
  test('preserves profile, safety, policy, and account actions', () => {
    const markup = renderToStaticMarkup(<ChatUserDetailsPanel {...createProps()} />);

    [
      'Friend',
      'About friend',
      'View Status',
      'View Profile',
      'Call History',
      'Mute',
      'Safety help',
      'Messaging and cloud history',
      'Clear',
      'Delete',
      'Block',
    ].forEach(label => expect(markup).toContain(label));
    expect(markup).toContain('width:40%');
    expect(markup).toContain('https://example.test/avatar.jpg');
  });

  test('renders current mute, block, and viewed status states', () => {
    const markup = renderToStaticMarkup(
      <ChatUserDetailsPanel {...createProps({ muted: true, blocked: true, statusViewed: true })} />
    );

    expect(markup).toContain('Unmute');
    expect(markup).toContain('Unblock');
    expect(markup).not.toContain('animate-shimmer');
  });
});
