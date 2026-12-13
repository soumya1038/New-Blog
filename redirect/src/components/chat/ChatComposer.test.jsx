import React, { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatComposer from './ChatComposer';

const props = {
  visible: true,
  showVoiceRecorder: false,
  voiceSending: false,
  onSendVoice: vi.fn(),
  onCancelVoice: vi.fn(),
  message: 'Ready to send',
  onMessageInput: vi.fn(),
  onSend: vi.fn(),
  replyingTo: {
    _id: 'message-1',
    type: 'text',
    content: 'Original message',
    sender: { fullName: 'Friend' },
  },
  onCancelReply: vi.fn(),
  getUserDisplayName: user => user.fullName,
  getSafeImageUrl: value => value || '',
  imageInputRef: createRef(),
  cameraInputRef: createRef(),
  fileInputRef: createRef(),
  gifInputRef: createRef(),
  stickerInputRef: createRef(),
  attachMenuRef: createRef(),
  showAttachMenu: true,
  uploadingFile: false,
  onFileSelect: vi.fn(),
  onToggleAttachMenu: vi.fn(),
  onOpenCamera: vi.fn(),
  onStartVoice: vi.fn(),
  onOpenQuickChat: vi.fn(),
  onOpenEnhance: vi.fn(),
  onOpenRichMessage: vi.fn(),
  onSpecialMediaSelect: vi.fn(),
  onOpenVideoNote: vi.fn(),
  onOpenSendOptions: vi.fn(),
  t: value => value,
};

describe('ChatComposer', () => {
  test('renders reply, attachment, voice, enhancement, and send controls', () => {
    const markup = renderToStaticMarkup(<ChatComposer {...props} />);

    [
      'Quick Chat',
      'Enhance',
      'Replying to',
      'Friend',
      'Original message',
      'Photos',
      'Camera',
      'Document',
      'Voice message',
      'Write a message',
      'Send message',
    ].forEach(value => expect(markup).toContain(value));
    expect(markup).not.toContain('disabled="" aria-label="Send message"');
  });

  test('does not render while a media preview or editor owns the composer area', () => {
    expect(renderToStaticMarkup(<ChatComposer {...props} visible={false} />)).toBe('');
  });

  test('offers video notes and local sticker/GIF files only when the secure rich-media pipeline is enabled', () => {
    const markup = renderToStaticMarkup(<ChatComposer {...props} richMessagesEnabled mediaPipelineEnabled />);
    expect(markup).toContain('Video note');
    expect(markup).toContain('GIF file');
    expect(markup).toContain('Sticker file');
  });

  test('offers schedule and silent options only when organization is enabled', () => {
    const markup = renderToStaticMarkup(<ChatComposer {...props} organizationEnabled />);
    expect(markup).toContain('Schedule or send silently');
  });

  test('offers an explicit spoiler toggle only with retention controls', () => {
    const markup = renderToStaticMarkup(<ChatComposer {...props} retentionControlsEnabled spoiler={false} onSpoilerChange={vi.fn()} />);
    expect(markup).toContain('Hide as spoiler until tapped');
  });
});
