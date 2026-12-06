import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatFilePreview from './ChatFilePreview';

describe('ChatFilePreview', () => {
  test('renders editable image metadata, caption and send action', () => {
    const markup = renderToStaticMarkup(<ChatFilePreview filePreview={{ type: 'image', url: '/photo.jpg', name: 'photo.jpg', size: 1048576 }} caption="Holiday" uploading={false} onCancel={vi.fn()} onEdit={vi.fn()} onSend={vi.fn()} onCaptionChange={vi.fn()} t={value => value} />);
    expect(markup).toContain('/photo.jpg');
    expect(markup).toContain('photo.jpg');
    expect(markup).toContain('1.00 MB');
    expect(markup).toContain('Click to edit');
    expect(markup).toContain('value="Holiday"');
    expect(markup).toContain('Send attachment');
  });

  test('renders a document without image editing or caption controls', () => {
    const markup = renderToStaticMarkup(<ChatFilePreview filePreview={{ type: 'document', name: 'guide.pdf', size: 1024 }} caption="" uploading={true} onCancel={vi.fn()} onEdit={vi.fn()} onSend={vi.fn()} onCaptionChange={vi.fn()} t={value => value} />);
    expect(markup).toContain('guide.pdf');
    expect(markup).toContain('Uploading');
    expect(markup).not.toContain('Click to edit');
    expect(markup).not.toContain('Image caption');
  });

  test('does not offer editing for a sticker or GIF selected as a special media type', () => {
    const markup = renderToStaticMarkup(<ChatFilePreview filePreview={{ type: 'image', url: '/sticker.webp', name: 'sticker.webp', size: 2048, editable: false }} caption="" uploading={false} onCancel={vi.fn()} onEdit={vi.fn()} onSend={vi.fn()} onCaptionChange={vi.fn()} t={value => value} />);
    expect(markup).toContain('/sticker.webp');
    expect(markup).not.toContain('Click to edit');
  });

  test('renders a round local preview for a recorded video note', () => {
    const markup = renderToStaticMarkup(<ChatFilePreview filePreview={{ type: 'document', mediaKind: 'video_note', url: 'blob:video-note', name: 'note.webm', size: 2048, editable: false }} caption="" uploading={false} onCancel={vi.fn()} onEdit={vi.fn()} onSend={vi.fn()} onCaptionChange={vi.fn()} t={value => value} />);
    expect(markup).toContain('Video-note preview');
    expect(markup).toContain('rounded-full');
  });

  test('shows view-once and download controls with capture limitation disclosure', () => {
    const markup = renderToStaticMarkup(<ChatFilePreview filePreview={{ type: 'image', url: '/private.jpg', name: 'private.jpg', size: 2048 }} caption="" uploading={false} retentionControlsEnabled viewOnce allowDownload={false} onViewOnceChange={vi.fn()} onAllowDownloadChange={vi.fn()} onCancel={vi.fn()} onEdit={vi.fn()} onSend={vi.fn()} onCaptionChange={vi.fn()} t={value => value} />);
    expect(markup).toContain('View once');
    expect(markup).toContain('Allow recipient download');
    expect(markup).toContain('cannot prevent screenshots');
  });
});
