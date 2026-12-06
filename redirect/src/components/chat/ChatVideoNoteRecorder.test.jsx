import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatVideoNoteRecorder from './ChatVideoNoteRecorder';

const props = { visible: true, onClose: vi.fn(), onReady: vi.fn(), t: value => value };

describe('ChatVideoNoteRecorder', () => {
  test('renders a private bounded recording surface and disclosure', () => {
    const markup = renderToStaticMarkup(<ChatVideoNoteRecorder {...props} />);
    expect(markup).toContain('Record video note');
    expect(markup).toContain('Video-note camera preview');
    expect(markup).toContain('Up to 60 seconds');
    expect(markup).toContain('Nothing is sent until security processing succeeds.');
  });

  test('does not render when closed', () => {
    expect(renderToStaticMarkup(<ChatVideoNoteRecorder {...props} visible={false} />)).toBe('');
  });
});
