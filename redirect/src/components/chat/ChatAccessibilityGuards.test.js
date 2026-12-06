import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = relative => fs.readFileSync(path.resolve(process.cwd(), relative), 'utf8');

describe('chat accessibility and internationalization guards', () => {
  test('binds page direction/language and provides reduced-motion and focus treatment', () => {
    const page = read('src/pages/ChatNew.jsx');
    const css = read('src/index.css');
    expect(page).toMatch(/dir=\{i18n\.dir\(\)\}/);
    expect(page).toMatch(/lang=\{i18n\.resolvedLanguage \|\| i18n\.language\}/);
    expect(css).toMatch(/\.lekhon-chat-page[\s\S]*:focus-visible/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.lekhon-chat-page/);
    expect(css).toMatch(/inset-inline-end/);
  });

  test('keeps dialog escape, focus trap, and focus restoration in one reusable hook', () => {
    const hook = read('src/components/chat/useChatDialogFocus.js');
    expect(hook).toMatch(/event\.key === 'Escape'/);
    expect(hook).toMatch(/event\.key !== 'Tab'/);
    expect(hook).toMatch(/previous\?\.focus\?\.\(\)/);
    ['ChatMessageSearchPanel.jsx', 'ChatScheduleModal.jsx', 'ChatRetentionModal.jsx', 'ChatForwardModal.jsx', 'ChatAiAssistModals.jsx', 'ChatMessageActionModals.jsx', 'ChatCameraModal.jsx', 'ChatRichMessageModal.jsx', 'ChatImageEditorModal.jsx', 'ChatVideoNoteRecorder.jsx', 'ChatMediaViewers.jsx'].forEach(file => {
      expect(read(`src/components/chat/${file}`)).toContain('useChatDialogFocus');
    });
  });

  test('localizes new retention and ephemeral-media labels', () => {
    const retention = read('src/components/chat/ChatRetentionModal.jsx');
    const media = read('src/components/FileMessage.jsx');
    expect(retention).toContain("t('Auto-delete messages')");
    expect(media).toContain("t('View-once media opened')");
    expect(media).toContain("t('Download image')");
  });
});
