import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { ForumMessage } from './GroupTopicHistory';

const t = value => value;
const message = { topicSequence: 8, type: 'text', content: 'Only the topic message', sender: { fullName: 'Topic sender' } };

test('identifies the exact linked message and uses escaped text', () => {
  const markup = renderToStaticMarkup(<ForumMessage message={{ ...message, content: '<a>literal text</a>' }} anchored t={t} />);
  expect(markup).toContain('id="topic-message-8"');
  expect(markup).toContain('aria-current="location"');
  expect(markup).toContain('&lt;a&gt;literal text&lt;/a&gt;');
});

test('never shows a tombstone body or unsupported private media caption', () => {
  const deleted = renderToStaticMarkup(<ForumMessage message={{ ...message, deletedForEveryone: true }} t={t} />);
  expect(deleted).toContain('This message was deleted');
  expect(deleted).not.toContain(message.content);
  const protectedRow = renderToStaticMarkup(<ForumMessage message={{ ...message, type: 'image', viewOnce: true, caption: 'private caption', mediaAsset: null }} t={t} />);
  expect(protectedRow).toContain('View-once media is no longer available');
  expect(protectedRow).not.toContain('private caption');
});
