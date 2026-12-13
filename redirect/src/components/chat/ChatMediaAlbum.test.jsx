import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import ChatMediaAlbum from './ChatMediaAlbum';

test('renders all ordered album items in one media grid', () => {
  const markup = renderToStaticMarkup(<ChatMediaAlbum isOwn={false} messages={[{ _id: 'a', type: 'image', mimeType: 'image/jpeg', mediaAsset: { _id: 'asset-a' }, fileName: 'a.jpg' }, { _id: 'b', type: 'video', mimeType: 'video/mp4', mediaAsset: { _id: 'asset-b' }, fileName: 'b.mp4' }]} />);
  expect(markup).toContain('grid-cols-2'); expect(markup).toContain('Load image'); expect(markup).toContain('Load video');
});
