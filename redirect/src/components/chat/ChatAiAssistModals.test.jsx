import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatAiAssistModals from './ChatAiAssistModals';

const props = { loading: false, onCloseQuick: vi.fn(), onCloseEnhance: vi.fn(), onQuickSelect: vi.fn(), onEnhanceSelect: vi.fn(), t: value => value };
describe('ChatAiAssistModals', () => {
  test('renders all quick-chat choices and loading state', () => { const markup = renderToStaticMarkup(<ChatAiAssistModals {...props} quickOpen={true} enhanceOpen={false} loading={true} />); expect(markup).toContain('Greeting'); expect(markup).toContain('Support'); expect(markup).toContain('Generating...'); expect((markup.match(/disabled=""/g) || []).length).toBe(8); });
  test('renders all enhancement choices', () => { const markup = renderToStaticMarkup(<ChatAiAssistModals {...props} quickOpen={false} enhanceOpen={true} />); expect(markup).toContain('Fix Grammar'); expect(markup).toContain('Make Formal'); expect(markup).toContain('Make Polite'); expect(markup).not.toContain('Quick Chat'); });
});
