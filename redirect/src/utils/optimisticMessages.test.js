import { describe, expect, test } from 'vitest';
import { createOptimisticTextMessage, failOptimisticMessage, getTextMessageSocketPayload, markTimedOutMessagesFailed, reconcileOptimisticMessage, retryOptimisticMessage } from './optimisticMessages';

describe('optimisticMessages', () => {
  const pending = createOptimisticTextMessage({ clientMessageId: 'client-1', content: 'Hello', sender: { _id: 'me' }, receiverId: 'other', createdAt: '2026-07-23T00:00:00.000Z' });
  test('creates a pending local message with a stable client identity', () => { expect(pending).toMatchObject({ _id: 'client:client-1', clientMessageId: 'client-1', deliveryState: 'pending', optimistic: true, sendAttempts: 1 }); });
  test('replaces the pending item with the authoritative server identity', () => { const result = reconcileOptimisticMessage([pending], { _id: 'server-1', clientMessageId: 'client-1', content: 'Hello', delivered: true }); expect(result).toHaveLength(1); expect(result[0]).toMatchObject({ _id: 'server-1', deliveryState: 'sent', optimistic: false, delivered: true }); });
  test('fails and retries only the matching pending item', () => { const failed = failOptimisticMessage([pending], { clientMessageId: 'client-1', error: 'Blocked' }); expect(failed[0]).toMatchObject({ deliveryState: 'failed', sendError: 'Blocked' }); expect(retryOptimisticMessage(failed, 'client-1')[0]).toMatchObject({ deliveryState: 'pending', sendAttempts: 2, sendError: null }); });
  test('marks only expired pending sends as failed', () => { const fresh = { ...pending, clientMessageId: 'client-2', _id: 'client:client-2', createdAt: '2026-07-24T00:00:00.000Z' }; const result = markTimedOutMessagesFailed([pending, fresh], new Date('2026-07-23T12:00:00.000Z').getTime()); expect(result[0].deliveryState).toBe('failed'); expect(result[1].deliveryState).toBe('pending'); });
  test.each([null, 'group-1'])('retries the original options with a fresh attempt clock (group %s)', group => {
    const original = { ...pending, group, linkPreviewUrl: 'https://example.test/', replyTo: { _id: 'reply-1' }, quotedSelection: { start: 0, end: 5 }, spoiler: true };
    const first = getTextMessageSocketPayload(original);
    const expected = { content: pending.content, clientMessageId: pending.clientMessageId, type: 'text', replyTo: 'reply-1', quoteStart: 0, quoteEnd: 5, spoiler: true };
    expect(first).toEqual(group ? { ...expected, groupId: group } : { ...expected, receiverId: 'other', linkPreviewUrl: original.linkPreviewUrl });
    const failed = markTimedOutMessagesFailed([original], Date.parse(original.createdAt));
    const now = Date.parse('2026-07-23T00:01:00.000Z');
    const [retried] = retryOptimisticMessage(failed, original.clientMessageId, now);
    expect(retried.createdAt).toBe(original.createdAt);
    expect(getTextMessageSocketPayload(retried)).toEqual(first);
    expect(markTimedOutMessagesFailed([retried], now - 1)[0].deliveryState).toBe('pending');
    expect(markTimedOutMessagesFailed([retried], now)[0].deliveryState).toBe('failed');
  });
});
