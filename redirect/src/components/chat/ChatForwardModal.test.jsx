import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import ChatForwardModal from './ChatForwardModal';

const props = { conversations: [{ user: { _id: 'one', fullName: 'Alex' } }, { user: { _id: 'two', fullName: 'Jamie' } }], getUserAvatar: () => '/avatar.jpg', getUserDisplayName: user => user.fullName, onToggleRecipient: vi.fn(), onCancel: vi.fn(), onConfirm: vi.fn(), t: value => value };
describe('ChatForwardModal', () => {
  test('renders message, recipient state and enabled confirmation', () => { const markup = renderToStaticMarkup(<ChatForwardModal {...props} message={{ content: 'Forward this' }} selectedRecipients={new Set(['one'])} />); expect(markup).toContain('Forward this'); expect(markup).toContain('Alex'); expect(markup).toContain('Jamie'); expect(markup).toContain('Forward to 1'); expect(markup).toContain('checked=""'); });
  test('renders nothing without a selected message', () => { expect(renderToStaticMarkup(<ChatForwardModal {...props} message={null} selectedRecipients={new Set()} />)).toBe(''); });
  test('summarizes an ordered multi-message selection', () => { const markup = renderToStaticMarkup(<ChatForwardModal {...props} messages={[{ content: 'First' }, { content: 'Second' }]} selectedRecipients={new Set()} />); expect(markup).toContain('2 selected'); expect(markup).toContain('First · Second'); });
  test('offers Saved Messages only for eligible text when enabled', () => {
    const markup = (message, allowSaved) => renderToStaticMarkup(<ChatForwardModal {...props} message={{ _id: 'source', ...message }} allowSaved={allowSaved} selectedRecipients={new Set()} />);
    expect(markup({ type: 'text', content: 'Text' }, true)).toContain('Saved Messages');
    expect(markup({ type: 'text', content: 'Text' }, false)).not.toContain('Saved Messages');
    expect(markup({ type: 'image' }, true)).not.toContain('Saved Messages');
    expect(markup({ type: 'text', allowDownload: false }, true)).not.toContain('Saved Messages');
  });
  test('shows an eligible attachment only to Saved Messages with progress and a stop action', () => {
    const markup = renderToStaticMarkup(<ChatForwardModal {...props} allowSaved allowSavedAttachments forwarding message={{ _id: 'source', type: 'image', mediaAsset: { _id: 'asset' } }} selectedRecipients={new Set(['saved'])} feedback={{ label: 'Waiting for attachment safety checks…' }} />);
    expect(markup).toContain('Save to Saved Messages');
    expect(markup).not.toContain('Alex');
    expect(markup).toContain('role="status"');
    expect(markup).toContain('Stop waiting');
    expect(markup).toContain('disabled=""');
  });
  test('does not expose a protected attachment or reveal a spoiler in the summary', () => {
    const markup = renderToStaticMarkup(<ChatForwardModal {...props} allowSaved allowSavedAttachments allowDirectAttachments message={{ _id: 'source', type: 'image', mediaAsset: 'asset', viewOnce: true, spoiler: true, content: 'private caption' }} selectedRecipients={new Set(['saved'])} />);
    expect(markup).toContain('This selection cannot be forwarded.');
    expect(markup).not.toContain('Alex');
    expect(markup).toContain('Spoiler message');
    expect(markup).not.toContain('private caption');
  });
  test('offers direct destinations independently of Saved and locks the recipient while a retry is available', () => {
    const messages = [{ _id: 'text', type: 'text', content: 'First' }, { _id: 'photo', type: 'image', mediaAsset: 'asset' }];
    const markup = renderToStaticMarkup(<ChatForwardModal {...props} allowSaved allowDirectAttachments messages={messages} selectedRecipients={new Set(['one'])} feedback={{ error: true, label: 'Try again', completedCount: 1 }} />);
    expect(markup).toContain('Retry forward');
    expect(markup).toContain('Already forwarded');
    expect(markup).toContain('Jamie');
    expect(markup).not.toContain('Saved Messages');
    expect(markup.match(/type="radio"[^>]*disabled=""/g)).toHaveLength(2);
    expect(markup).not.toMatch(/<button[^>]* disabled=""[^>]*>Retry forward/);
  });
  test('requires one supported destination for attachment forwarding', () => {
    const message = { _id: 'photo', type: 'image', mediaAsset: 'asset' };
    const enabled = renderToStaticMarkup(<ChatForwardModal {...props} allowSaved allowSavedAttachments allowDirectAttachments message={message} selectedRecipients={new Set(['saved', 'one'])} />);
    expect(enabled.match(/type="radio"/g)).toHaveLength(3);
    expect(enabled).toMatch(/<button[^>]* disabled=""[^>]*>Save to Saved Messages/);
    const disabled = renderToStaticMarkup(<ChatForwardModal {...props} message={message} selectedRecipients={new Set(['one'])} />);
    expect(disabled).not.toContain('Alex');
    expect(disabled).toContain('This selection cannot be forwarded.');
    expect(disabled).toMatch(/<button[^>]* disabled=""[^>]*>Forward/);
  });
  test('offers a group only for an eligible attachment-only selection and locks it on retry', () => {
    const groups = [{ _id: 'group-one', name: 'Study chat' }];
    const photo = { _id: 'photo', type: 'image', mediaAsset: 'asset' };
    const selectedRecipients = new Set(['group:group-one']);
    const render = (messages, allowGroupAttachments) => renderToStaticMarkup(<ChatForwardModal {...props} groups={groups} messages={messages} allowGroupAttachments={allowGroupAttachments} selectedRecipients={selectedRecipients} feedback={{ error: true, label: 'Retry' }} />);
    const markup = render([photo], true);
    expect(markup).toContain('Study chat');
    expect(markup).toMatch(/type="radio"[^>]*disabled=""[^>]*checked=""/);
    expect(markup).not.toMatch(/<button[^>]* disabled=""[^>]*>Retry forward/);
    expect(render([photo], false)).not.toContain('Study chat');
    expect(render([photo, { _id: 'text', type: 'text' }], true)).not.toContain('Study chat');
    expect(render([{ ...photo, viewOnce: true }], true)).not.toContain('Study chat');
  });
  test('shows the default-off topic picker only on eligible media and confirms the exact group on retry', () => {
    const photo = { _id: 'photo', type: 'image', mediaAsset: 'asset' };
    const groupId = '0123456789abcdef01234567';
    const groups = [{ _id: groupId, name: 'Study chat' }];
    const target = `topic:${groupId}:homework`;
    const render = (messages, allowTopicAttachments, selected = target) => renderToStaticMarkup(<ChatForwardModal {...props}
      groups={groups} messages={messages} allowGroupAttachments allowTopicAttachments={allowTopicAttachments}
      selectedRecipients={new Set([selected])} feedback={{ error: true, label: 'Retry' }} />);
    expect(render([photo], false)).not.toContain('Forum topic');
    expect(render([photo, { _id: 'text', type: 'text' }], true)).not.toContain('Forum topic');
    expect(render([{ ...photo, allowDownload: false }], true)).not.toContain('Forum topic');
    const markup = render([photo], true);
    expect(markup).toContain('Forum topic');
    expect(markup).toMatch(/<fieldset disabled=""/);
    expect(markup).toContain(`<option value="${groupId}" selected="">Study chat</option>`);
    expect(markup).not.toMatch(/<button[^>]* disabled=""[^>]*>Retry forward/);
    expect(render([photo], true, 'topic:abababababababababababab:homework')).toMatch(/<button[^>]* disabled=""[^>]*>Retry forward/);
  });
});
