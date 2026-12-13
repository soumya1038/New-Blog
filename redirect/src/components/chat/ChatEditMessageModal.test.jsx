import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatEditMessageModal from './ChatEditMessageModal';

describe('ChatEditMessageModal', () => {
  test('renders editable text, validation error and save state', () => { const markup = renderToStaticMarkup(<ChatEditMessageModal message={{ content: 'Old' }} value="New" saving={false} error="Conflict" onChange={vi.fn()} onCancel={vi.fn()} onSave={vi.fn()} t={value => value} />); expect(markup).toContain('Edit message'); expect(markup).toContain('New'); expect(markup).toContain('Conflict'); expect(markup).toContain('Save'); });
  test('renders nothing without a selected message', () => { expect(renderToStaticMarkup(<ChatEditMessageModal message={null} value="" t={value => value} />)).toBe(''); });
});
