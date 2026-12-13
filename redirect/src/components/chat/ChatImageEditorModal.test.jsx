import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';

vi.mock('../BlogImageEditor', () => ({ default: ({ imageUrl, caption }) => <div data-testid="editor">{imageUrl}:{caption}</div> }));
import ChatImageEditorModal from './ChatImageEditorModal';

describe('ChatImageEditorModal', () => {
  test('mounts the editor with the selected image and caption', () => {
    const markup = renderToStaticMarkup(<ChatImageEditorModal visible={true} imageUrl="/photo.jpg" caption="Caption" editState={{}} onCaptionChange={vi.fn()} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(markup).toContain('fixed inset-0');
    expect(markup).toContain('/photo.jpg:Caption');
  });

  test('renders nothing while closed', () => {
    expect(renderToStaticMarkup(<ChatImageEditorModal visible={false} />)).toBe('');
  });
});
