import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import ChatCallMessage from './ChatCallMessage';

const renderMessage = (message, props = {}) => renderToStaticMarkup(
  <ChatCallMessage
    message={message}
    currentUserId="current-user"
    showDate={false}
    formatDate={() => '23 July 2026'}
    formatTime={() => '10:30 PM'}
    t={value => value}
    {...props}
  />
);

describe('ChatCallMessage', () => {
  test('renders a completed outgoing video call with its duration and date separator', () => {
    const markup = renderMessage({
      _id: 'call-1',
      createdAt: '2026-07-23T17:00:00.000Z',
      callData: {
        caller: { _id: 'current-user' },
        type: 'video',
        status: 'completed',
        duration: 125,
        createdAt: '2026-07-23T17:00:00.000Z'
      }
    }, { showDate: true });

    expect(markup).toContain('23 July 2026');
    expect(markup).toContain('Outgoing call');
    expect(markup).toContain('2:05');
    expect(markup).toContain('10:30 PM');
    expect(markup).toContain('Video call: Outgoing call');
  });

  test('renders a missed incoming audio call without a zero duration', () => {
    const markup = renderMessage({
      _id: 'call-2',
      createdAt: '2026-07-23T17:00:00.000Z',
      callData: {
        caller: 'another-user',
        type: 'audio',
        status: 'missed',
        duration: 0
      }
    });

    expect(markup).toContain('Missed call');
    expect(markup).toContain('Audio call: Missed call');
    expect(markup).not.toContain('0:00');
  });
});
