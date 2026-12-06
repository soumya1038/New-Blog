import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = relative => fs.readFileSync(path.resolve(process.cwd(), relative), 'utf8');

describe('privacy-safe chat push guards', () => {
  test('requests permission only from the explicit enable flow and uses generic previews', () => {
    const service = read('src/services/chatPush.js');
    const settings = read('src/components/chat/ChatPushSettingsModal.jsx');
    const worker = read('public/service-worker.js');
    expect(service).toContain('Notification.requestPermission()');
    expect(service).toMatch(/enableChatPush[\s\S]*registerNative\(\) : registerWeb\(\)/);
    expect(settings).toContain('Message text and sender names are not sent to the push provider.');
    expect(worker).toContain("showNotification('New message'");
    expect(worker).toContain("body: 'Open Lekhon to view it'");
    expect(worker).not.toMatch(/incoming\.(content|senderName|senderUsername)/);
  });

  test('keeps push disabled by default and supports authenticated mark-read routing', () => {
    const example = read('.env.example');
    const page = read('src/pages/ChatNew.jsx');
    const worker = read('public/service-worker.js');
    expect(example).toContain('REACT_APP_CHAT_PHASE2_PUSH_ENABLED=false');
    expect(page).toContain("api.put('/chat-sync/read'");
    expect(worker).toContain("event.action === 'mark_read'");
    expect(worker).toContain("query.set('pushAction', 'mark_read')");
  });
});
