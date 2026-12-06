import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatAlbumPreview from './ChatAlbumPreview';

test('renders a bounded album summary and one caption action', () => {
  const items = [{ file: { name: 'one.jpg', type: 'image/jpeg' }, previewUrl: 'https://example.com/one.jpg' }, { file: { name: 'two.mp4', type: 'video/mp4' }, previewUrl: 'https://example.com/two.mp4' }];
  const markup = renderToStaticMarkup(<ChatAlbumPreview items={items} caption="Trip" uploading={false} onCaptionChange={vi.fn()} onCancel={vi.fn()} onSend={vi.fn()} t={value => value} />);
  expect(markup).toContain('Media album'); expect(markup).toContain('2 items'); expect(markup).toContain('Trip'); expect(markup).toContain('<video');
});
