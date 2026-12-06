import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import ChatGroupCallMessage from './ChatGroupCallMessage';

const t = (value, options) => options ? value.replace('{{count}}', String(options.count)) : value;
const displayName = value => value?.fullName || 'Unknown user';
const baseMessage = {
  _id: 'group-call-1',
  createdAt: '2026-07-23T17:00:00.000Z',
  sender: { _id: 'current-user', fullName: 'Current User', avatar: '/me.jpg' },
  callData: { callType: 'video', duration: 125, joinedCount: 4, joinedUsers: [] }
};

const renderMessage = (message = baseMessage, props = {}) => renderToStaticMarkup(
  <ChatGroupCallMessage message={message} currentUserId="current-user" showDate={false} formatDate={() => '23 July 2026'} formatTime={() => '10:30 PM'} getUserAvatar={value => value?.avatar || '/fallback.jpg'} getUserDisplayName={displayName} t={t} {...props} />
);

describe('ChatGroupCallMessage', () => {
  test('renders an outgoing video call summary and date separator', () => {
    const markup = renderMessage(baseMessage, { showDate: true });
    expect(markup).toContain('23 July 2026');
    expect(markup).toContain('Video call');
    expect(markup).toContain('2:05');
    expect(markup).toContain('4 joined');
    expect(markup).toContain('justify-end');
  });

  test('renders three participant avatars and an overflow count', () => {
    const joinedUsers = Array.from({ length: 5 }, (_, index) => ({ _id: `user-${index}`, fullName: `User ${index}`, avatar: `/user-${index}.jpg` }));
    const markup = renderMessage({ ...baseMessage, sender: { _id: 'another-user', fullName: 'Another User' }, callData: { callType: 'audio', duration: 60, joinedCount: 5, joinedUsers } });
    expect(markup).toContain('Audio call');
    expect(markup).toContain('justify-start');
    expect(markup).toContain('Call participants');
    expect(markup).toContain('+2');
    expect(markup).not.toContain('User 3');
  });
});
