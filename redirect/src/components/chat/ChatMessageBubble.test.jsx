import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatMessageBubble from './ChatMessageBubble';

const currentUser = { _id: 'me', fullName: 'Me', avatar: '/me.jpg' };
const sender = { _id: 'other', fullName: 'Other User', avatar: '/other.jpg' };
const t = (value, options = {}) => Object.entries(options).reduce((text, [key, replacement]) => text.replace(`{{${key}}}`, replacement), value);

const renderMessage = (message, overrides = {}) => renderToStaticMarkup(
  <ChatMessageBubble
    message={message}
    previousMessage={null}
    nextMessage={null}
    currentUser={currentUser}
    showDate={true}
    formatDate={() => '23 July 2026'}
    formatTime={() => '10:30 PM'}
    getUserAvatar={value => value?.avatar || '/fallback.jpg'}
    getUserDisplayName={value => value?.fullName || 'Unknown user'}
    scrollToMessage={vi.fn()}
    onRemoveReaction={vi.fn()}
    isMenuOpen={false}
    onToggleMenu={vi.fn()}
    messageMenuRef={{ current: null }}
    onOpenReactionPicker={vi.fn()}
    onReply={vi.fn()}
    onForward={vi.fn()}
    onPin={vi.fn()}
    onDelete={vi.fn()}
    onRetry={vi.fn()}
    lifecycleEnabled={false}
    onEdit={vi.fn()}
    onQuote={vi.fn()}
    selectionMode={false}
    selected={false}
    onToggleSelected={vi.fn()}
    isReactionPickerOpen={false}
    reactionPickerRef={{ current: null }}
    onReaction={vi.fn()}
    t={t}
    {...overrides}
  />
);

describe('ChatMessageBubble', () => {
  test('marks a forwarded message without needing a source identifier', () => {
    const markup = renderMessage({ _id: 'forwarded', sender, type: 'text', content: 'Copy', forwardedAt: '2026-11-28T00:00:00.000Z' });
    expect(markup).toContain('Forwarded');
  });
  test('renders an incoming text message with date, avatar and timestamp', () => {
    const markup = renderMessage({ _id: 'message-1', sender, type: 'text', content: 'Hello there', createdAt: '2026-07-23T17:00:00.000Z' });
    expect(markup).toContain('23 July 2026');
    expect(markup).toContain('Hello there');
    expect(markup).toContain('/other.jpg');
    expect(markup).toContain('10:30 PM');
    expect(markup).toContain('justify-start');
  });

  test('renders own delivery state, reactions and complete action menu', () => {
    const markup = renderMessage({
      _id: 'message-2', sender: currentUser, type: 'text', content: 'Sent message', createdAt: '2026-07-23T17:00:00.000Z', delivered: true,
      reactions: [{ _id: 'reaction-1', user: 'me', emoji: '👍' }, { _id: 'reaction-2', user: 'other', emoji: '❤️' }]
    }, { showDate: false, isMenuOpen: true, isReactionPickerOpen: true });
    expect(markup).toContain('Delivered');
    expect(markup).toContain('Remove reaction');
    expect(markup).toContain('Reply');
    expect(markup).toContain('Forward');
    expect(markup).toContain('Pin');
    expect(markup).toContain('Delete');
    expect(markup).toContain('React with 👍');
  });

  test('renders a deleted-message tombstone and suppresses its action menu', () => {
    const markup = renderMessage({ _id: 'message-3', sender, type: 'text', content: 'Removed', createdAt: '2026-07-23T17:00:00.000Z', deletedForEveryone: true }, { isMenuOpen: true });
    expect(markup).toContain('This message was deleted');
    expect(markup).not.toContain('title="Delete"');
  });

  test('renders pending and failed optimistic lifecycle states without message actions', () => {
    const pending = renderMessage({ _id: 'client:one', clientMessageId: 'one', sender: currentUser, type: 'text', content: 'Pending', createdAt: '2026-07-23T17:00:00.000Z', deliveryState: 'pending', optimistic: true }, { showDate: false });
    const failed = renderMessage({ _id: 'client:two', clientMessageId: 'two', sender: currentUser, type: 'text', content: 'Failed send', createdAt: '2026-07-23T17:00:00.000Z', deliveryState: 'failed', optimistic: true }, { showDate: false });
    expect(pending).toContain('Sending...');
    expect(pending).not.toContain('More message actions');
    expect(failed).toContain('Failed');
    expect(failed).toContain('Retry');
  });

  test('shows versioned edit state and edit action only when lifecycle is enabled', () => {
    const markup = renderMessage({ _id: 'message-4', sender: currentUser, type: 'text', content: 'Edited text', createdAt: '2026-07-23T17:00:00.000Z', editedAt: '2026-07-23T17:01:00.000Z', version: 1, forwardedFrom: 'origin-1' }, { showDate: false, isMenuOpen: true, lifecycleEnabled: true });
    expect(markup).toContain('edited');
    expect(markup).toContain('Forwarded');
    expect(markup).toContain('title="Edit"');
    expect(markup).toContain('Select message');
  });

  test('renders a server-authoritative selected quote and selected state', () => {
    const markup = renderMessage({ _id: 'message-5', sender, type: 'text', content: 'Reply body', createdAt: '2026-07-23T17:00:00.000Z', replyTo: { _id: 'source', sender, type: 'text', content: 'Complete source text' }, quotedSelection: { text: 'source', start: 9, end: 15 } }, { lifecycleEnabled: true, selectionMode: true, selected: true });
    expect(markup).toContain('source');
    expect(markup).toContain('Deselect message');
    expect(markup).toContain('bg-blue-500/10');
  });

  test('renders a text-only HTTPS link preview without a tracking image', () => {
    const markup = renderMessage({ _id: 'message-6', sender, type: 'text', content: 'Read this', createdAt: '2026-07-23T17:00:00.000Z', linkPreview: { url: 'https://example.com/story', host: 'example.com', title: 'Example story', description: 'A safe server-resolved preview.' } });
    expect(markup).toContain('href="https://example.com/story"');
    expect(markup).toContain('rel="noopener noreferrer"');
    expect(markup).toContain('Example story');
    expect(markup).not.toContain('<img src="https://example.com');
  });

  test('conceals spoiler text behind an explicit accessible reveal control', () => {
    const markup = renderMessage({ _id: 'message-7', sender, type: 'text', content: 'Secret ending', spoiler: true, createdAt: '2026-07-23T17:00:00.000Z' });
    expect(markup).toContain('Reveal spoiler');
    expect(markup).toContain('Spoiler');
    expect(markup).not.toContain('Secret ending');
  });
});
