import { describe, expect, test, vi } from 'vitest';
import { advanceForumRead, fetchForumPage, forumPath, isPrivateForumPath, readForumScope, sendForumText } from './forumHistory';

const groupId = 'a'.repeat(24);
const topicKey = 'my-topic';
const topic = { group: groupId, key: topicKey, id: 'b'.repeat(24), title: 'Example' };
const message = (topicSequence, overrides) => ({ group: groupId, topic: topic.id, topicKey, id: String(topicSequence).padStart(24, '0'), topicSequence, ...overrides });
const scope = { groupId, topicKey, anchor: 10 };
const config = { signal: new AbortController().signal, authSessionMatches: vi.fn(), timeout: 10000 };
const history = (messages, next) => ({ data: { topic, messages, pagination: { hasMore: Boolean(next), nextBeforeTopicSequence: next } } });

describe('Forum history', () => {
  test('round trips the canonical path and rejects malformed or ambiguous message links', () => {
    expect(forumPath(groupId, topicKey, 10)).toEqual(`/groups/${groupId}/topics/${topicKey}?message=10`);
    expect(readForumScope({ groupId, topicKey, search: '?message=10' })).toEqual(scope);
    expect(readForumScope({ groupId, topicKey })).toEqual({ ...scope, anchor: null });
    expect(readForumScope({ groupId })).toEqual({ groupId, topicKey: undefined, anchor: null });
    for (const invalid of ['?message=0', '?message=01', '?message=2&message=2', '?message=1e2', '?message=9007199254740992', '?message=']) {
      expect(readForumScope({ groupId, topicKey, search: invalid })).toBeNull();
    }
    expect(readForumScope({ groupId, search: '?message=10' })).toBeNull();
    expect(readForumScope({ groupId: '../some-group', topicKey })).toBeNull();
    expect(readForumScope({ groupId, topicKey: 'other/messages' })).toBeNull();
  });

  test('keeps topic and API urls out of navigation and error-report destinations', () => {
    expect(isPrivateForumPath(forumPath(groupId, topicKey, 10))).toBe(true);
    expect(isPrivateForumPath(`https://example.test/api/groups/${groupId}/topics/${topicKey}/messages?atTopicSequence=10`)).toBe(true);
    expect(isPrivateForumPath(`/groups/${groupId}/topics`)).toBe(true);
    expect(isPrivateForumPath(`/groups/${groupId}/topics-news`)).toBe(false);
    expect(isPrivateForumPath('/api/groups')).toBe(false);
  });

  test('uses the exact anchor initially and a bounded cursor for earlier pages', async () => {
    const api = { get: vi.fn().mockResolvedValueOnce(history([message(9), message(10)], 9)).mockResolvedValueOnce(history([message(5)])) };
    await expect(fetchForumPage({ api, scope, options: config })).resolves.toEqual({ rows: [message(9), message(10)], topic, next: 9 });
    await expect(fetchForumPage({ api, scope, cursor: 9, options: config })).resolves.toEqual({ rows: [message(5)], topic, next: null });
    const endpoint = `${forumPath(groupId, topicKey)}/messages`;
    expect(api.get).toHaveBeenNthCalledWith(1, endpoint, { ...config, params: { limit: 25, atTopicSequence: 10 } });
    expect(api.get).toHaveBeenNthCalledWith(2, endpoint, { ...config, params: { limit: 25, beforeTopicSequence: 9 } });
  });

  test('rejects a missing anchor, foreign topic data, unsorted pages and inconsistent cursors', async () => {
    const get = vi.fn();
    const read = (response, cursor) => { get.mockResolvedValueOnce(response); return fetchForumPage({ api: { get }, scope, cursor, options: config }); };
    for (const invalid of [history([message(9)]), history([message(10, { topic: 'c'.repeat(24) })]), history([message(10, { group: 'f'.repeat(24) })]), history([message(10), message(9), message(10)]), history([message(9), message(10)], 7)]) {
      await expect(read(invalid)).rejects.toThrow('Invalid forum history');
    }
    await expect(read(history([message(9)]), 9)).rejects.toThrow('Invalid forum history');
  });

  test('requests the normal topic index and fails closed on a different group', async () => {
    const get = vi.fn().mockResolvedValueOnce({ data: { topics: [topic], pagination: { hasMore: true, nextCursor: 'opaque' } } })
      .mockResolvedValueOnce({ data: { topics: [{ ...topic, group: 'f'.repeat(24) }] } });
    const list = cursor => fetchForumPage({ api: { get }, scope: { groupId }, cursor, options: config });
    await expect(list()).resolves.toEqual({ rows: [topic], next: 'opaque' });
    await expect(list('opaque')).rejects.toThrow('Invalid forum topic list');
    expect(get).toHaveBeenLastCalledWith(forumPath(groupId), { ...config, params: { limit: 25, cursor: 'opaque' } });
  });

  test('sends and retries text with the same scoped request, accepting only its receipt', async () => {
    const attempt = { topicId: topic.id, clientMessageId: 'msg:fixture', content: 'Exact text' };
    const matching = { ...message(11), _id: 'c'.repeat(24), clientMessageId: attempt.clientMessageId, type: 'text' };
    const response = (status, idempotentReplay, message) => ({ status, data: { idempotentReplay, message } });
    const api = { post: vi.fn().mockRejectedValueOnce(new Error('Unknown send result'))
      .mockResolvedValueOnce(response(200, true, matching)).mockResolvedValueOnce(response(201, false, matching)) };
    const send = () => sendForumText({ api, scope, attempt, options: config });
    await expect(send()).rejects.toThrow('Unknown send result');
    await expect(send()).resolves.toBe(matching);
    await expect(send()).resolves.toBe(matching);
    expect(api.post.mock.calls).toEqual(Array(3).fill([`${forumPath(groupId, topicKey)}/messages`, { clientMessageId: 'msg:fixture', content: 'Exact text' }, config]));
    for (const invalid of [response(200, false, matching), response(202, false, matching), response(200, true, { ...matching, group: 'f'.repeat(24) }),
      response(200, true, { ...matching, topic: 'd'.repeat(24) }), response(201, false, { ...matching, clientMessageId: 'wrong' })]) {
      api.post.mockResolvedValueOnce(invalid);
      await expect(send()).rejects.toThrow('Topic send was not confirmed');
    }
  });

  test('advances only the exact topic through a positive, acknowledged message position', async () => {
    const api = { put: vi.fn().mockResolvedValueOnce({ data: { topicKey, readSequence: 10 } })
      .mockResolvedValueOnce({ data: { topicKey, readSequence: 11 } })
      .mockResolvedValueOnce({ data: { topicKey, readSequence: 8 } })
      .mockResolvedValueOnce({ data: { topicKey: 'other', readSequence: 10 } }) };
    const advance = () => advanceForumRead({ api, scope, sequence: 10, options: config });
    await expect(advance()).resolves.toBe(10);
    await expect(advance()).resolves.toBe(11);
    await expect(advance()).rejects.toThrow('Topic read position was not confirmed');
    await expect(advance()).rejects.toThrow('Topic read position was not confirmed');
    expect(api.put.mock.calls).toEqual(Array(4).fill([`${forumPath(groupId, topicKey)}/read`, { sequence: 10 }, config]));
  });
});
