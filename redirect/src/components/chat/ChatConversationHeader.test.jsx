import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatConversationHeader from './ChatConversationHeader';

const baseProps = {
  currentUserId: 'me',
  hasUnviewedStatus: false,
  getGroupAvatar: () => 'https://example.test/group.jpg',
  getUserAvatar: () => 'https://example.test/user.jpg',
  getUserDisplayName: user => user?.fullName || user?.name || String(user),
  isOnline: id => ['friend', 'member-2'].includes(String(id)),
  t: value => value,
  onClose: vi.fn(),
  onOpenDetails: vi.fn(),
  onDirectCall: vi.fn(),
  onGroupCall: vi.fn(),
  onToggleMenu: vi.fn(),
};

describe('ChatConversationHeader', () => {
  test('renders direct status and direct-call controls', () => {
    const markup = renderToStaticMarkup(
      <ChatConversationHeader
        {...baseProps}
        chat={{ _id: 'friend', fullName: 'Friend', isGroup: false }}
        hasUnviewedStatus
      />
    );

    expect(markup).toContain('Friend');
    expect(markup).toContain('Active now');
    expect(markup).toContain('Start audio call');
    expect(markup).toContain('Start video call');
    expect(markup).toContain('animate-pulse');
    expect(markup).toContain('https://example.test/user.jpg');
  });

  test('renders group online members and group-call controls', () => {
    const markup = renderToStaticMarkup(
      <ChatConversationHeader
        {...baseProps}
        chat={{
          _id: 'group-1',
          name: 'Project group',
          isGroup: true,
          members: [
            { _id: 'me', fullName: 'Me' },
            { _id: 'member-2', fullName: 'Online member' },
            { _id: 'member-3', fullName: 'Offline member' },
          ],
        }}
      />
    );

    expect(markup).toContain('Project group');
    expect(markup).toContain('Online member');
    expect(markup).not.toContain('Offline member');
    expect(markup).toContain('Start group audio call');
    expect(markup).toContain('Start group video call');
    expect(markup).toContain('https://example.test/group.jpg');
  });

  test('uses only authorized recency labels, never a timestamp on the profile', () => {
    const lastSeen = '2026-10-31T12:34:56.789Z';
    const render = (presenceAvailable, lastSeenBucket) => renderToStaticMarkup(<ChatConversationHeader
      {...baseProps} chat={{ _id: 'another-user', lastSeen }} presenceAvailable={presenceAvailable} lastSeenBucket={lastSeenBucket}
    />);
    expect(render(false, 'recently')).not.toContain('Last seen recently');
    expect(render(true, 'recently')).toContain('Last seen recently');
    expect(render(true, lastSeen)).not.toContain(lastSeen);
    expect(render(true, lastSeen)).toContain('Offline');
  });

  test('renders Saved Messages without calls or conversation menu', () => {
    const markup = renderToStaticMarkup(<ChatConversationHeader {...baseProps} chat={{ _id: 'saved', isSaved: true, isGroup: false }} />);
    expect(markup).toContain('Saved Messages');
    expect(markup).toContain('Private cloud storage');
    expect(markup).not.toContain('Start audio call');
    expect(markup).not.toContain('Conversation menu');
  });

  test('renders the flagged message-search action', () => {
    const markup = renderToStaticMarkup(<ChatConversationHeader {...baseProps} chat={{ _id: 'friend', fullName: 'Friend', isGroup: false }} searchEnabled onSearch={vi.fn()} />);
    expect(markup).toContain('Search messages');
  });

  test('shows the forum action only on a flagged group', () => {
    const render = (isGroup, onOpenTopics) => renderToStaticMarkup(<ChatConversationHeader {...baseProps} chat={{ _id: 'reader-group', name: 'Group', isGroup }} onOpenTopics={onOpenTopics} />);
    expect(render(true, vi.fn())).toContain('Open forum topics');
    expect(render(false, vi.fn())).not.toContain('Open forum topics');
    expect(render(true)).not.toContain('Open forum topics');
  });
});
