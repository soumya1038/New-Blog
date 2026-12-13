import { afterEach, describe, expect, test, vi } from 'vitest';
import { fetchAttachmentForwardTopics, planForwardSelection, forwardAttachments, readAttachmentForwardDestination } from './mediaForward';

const source = (_id, fields = {}) => ({ _id, type: 'image', mediaAsset: `asset-${_id}`, ...fields });
const ready = id => ({ id, status: 'ready' });
const stage = (...assets) => ({ status: 202, data: { assets } });
const success = (...ids) => ({ status: 200, data: { messages: ids.map(id => ({ _id: `message-${id}`, mediaAsset: { _id: id } })) } });
const setup = () => ({ api: { post: vi.fn(), get: vi.fn() }, clientMessageId: 'same-request', messageIds: ['a', 'b'], signal: new AbortController().signal, authSessionMatches: vi.fn(), onProgress: vi.fn(), deadline: Date.now() + 240000 });

afterEach(() => vi.useRealTimers());

describe('Attachment forwarding', () => {
  test('keeps topic, group, peer and saved selections distinct and never retargets malformed input', () => {
    const id = '0123456789abcdef01234567';
    expect(readAttachmentForwardDestination(`topic:${id}:project-notes`)).toEqual({ groupId: id, topicKey: 'project-notes' });
    expect(readAttachmentForwardDestination(`group:${id}`)).toEqual({ groupId: id });
    expect(readAttachmentForwardDestination(id)).toEqual({ receiverId: id });
    expect(readAttachmentForwardDestination('saved')).toEqual({});
    for (const invalid of [`topic:${id}`, `topic:${id}:project-notes:`, `topic:${id}:../project`, `topic:bad:project`, `group:${id}:extra`, undefined]) {
      expect(readAttachmentForwardDestination(invalid)).toBeNull();
    }
  });

  test('lists only the chosen group’s paged forwarding targets with the bound session', async () => {
    const groupId = '0123456789abcdef01234567';
    const { api, signal, authSessionMatches } = setup();
    const options = { signal, authSessionMatches, timeout: 10000 };
    const topics = [{ key: 'notes', title: 'Notes' }];
    api.get.mockResolvedValueOnce({ data: { topics, pagination: { hasMore: true, nextCursor: 'next-page' } } })
      .mockResolvedValueOnce({ data: { topics, pagination: { hasMore: true, nextCursor: 'next-page' } } })
      .mockResolvedValueOnce({ data: { topics: [{ key: 'bad:topic', title: 'Invalid' }] } });
    const list = cursor => fetchAttachmentForwardTopics({ api, groupId, cursor, options });
    await expect(list()).resolves.toEqual({ topics, nextCursor: 'next-page' });
    await expect(list('next-page')).resolves.toEqual({ topics, nextCursor: null });
    expect(api.get).toHaveBeenNthCalledWith(1, `/groups/${groupId}/topics`, { ...options, params: { forForwarding: 'true', limit: 25 } });
    expect(api.get).toHaveBeenNthCalledWith(2, `/groups/${groupId}/topics`, { ...options, params: { forForwarding: 'true', limit: 25, cursor: 'next-page' } });
    await expect(list()).rejects.toThrow('did not return valid topics');
    await expect(fetchAttachmentForwardTopics({ api, groupId: 'wrong', options })).rejects.toThrow('valid group');
    expect(api.get).toHaveBeenCalledTimes(3);
  });

  test('keeps loaded album order and separates individual attachments and text', () => {
    expect(planForwardSelection([source('a', { mediaGroupId: 'album' }), source('b', { mediaGroupId: 'album' }), { _id: 'text', type: 'text' }, source('c')])).toEqual([
      { type: 'media', group: 'album', messageIds: ['a', 'b'] },
      { type: 'text', messageIds: ['text'] },
      { type: 'media', group: null, messageIds: ['c'] },
    ]);
    expect(planForwardSelection([source('a', { allowDownload: false })])).toBeNull();
    expect(planForwardSelection([source('a', { mediaAsset: null })])).toBeNull();
    expect(planForwardSelection(Array.from({ length: 11 }, (_, index) => source(`id-${index}`, { mediaGroupId: 'oversize' })))).toBeNull();
  });

  test('uses the original key after a lost preparation and commit reply, and waits for all scans', async () => {
    vi.useFakeTimers();
    const input = setup();
    const busy = { response: { status: 503, headers: { 'retry-after': 40 } } };
    const processing = { id: 'one', status: 'processing' };
    input.api.post.mockRejectedValueOnce(busy)
      .mockResolvedValueOnce(stage({ id: 'one', status: 'pending_upload' }, ready('two')))
      .mockResolvedValueOnce(stage(processing, ready('two')))
      .mockRejectedValueOnce({ code: 'ECONNABORTED' })
      .mockResolvedValueOnce(success('one', 'two'));
    input.api.get.mockResolvedValueOnce({ data: { asset: processing } }).mockResolvedValueOnce({ data: { asset: ready('one') } });
    const completion = forwardAttachments(input);
    const expectation = expect(completion).resolves.toEqual(success('one', 'two').data.messages);
    await vi.advanceTimersByTimeAsync(39000);
    expect(input.api.post).toHaveBeenCalledTimes(1);
    await vi.runAllTimersAsync();
    await expectation;
    const [prepare, resume, scan, commit, retry] = input.api.post.mock.calls;
    expect([prepare, resume, scan].map(([path, body]) => [path, body])).toEqual(Array(3).fill(['/files/saved/forward', { messageIds: ['a', 'b'], clientMessageId: 'same-request' }]));
    expect([commit, retry].map(([path, body]) => [path, body])).toEqual(Array(2).fill(['/messages/saved/forward-media', { assetIds: ['one', 'two'], clientMessageId: 'same-request' }]));
    expect(input.api.get.mock.calls.map(([path]) => path)).toEqual(['/files/assets/one', '/files/assets/one']);
    expect(commit[2].authSessionMatches).toBe(input.authSessionMatches);
    expect(input.api.get.mock.invocationCallOrder.at(-1)).toBeLessThan(input.api.post.mock.invocationCallOrder[3]);
  });

  test('stops on a quarantined attachment and never commits a partial album', async () => {
    vi.useFakeTimers();
    const input = setup();
    input.api.post.mockResolvedValueOnce(stage({ id: 'one', status: 'processing' }, ready('two')));
    input.api.get.mockResolvedValueOnce({ data: { asset: { id: 'one', status: 'quarantined' } } });
    const assertion = expect(forwardAttachments(input)).rejects.toThrow('no longer available');
    await vi.runAllTimersAsync();
    await assertion;
    expect(input.api.post).toHaveBeenCalledTimes(1);
  });

  test('does not treat an incomplete acknowledgment or denied commit as a save', async () => {
    const input = setup();
    input.api.post.mockResolvedValueOnce(stage(ready('one'), ready('two'))).mockResolvedValueOnce(success('one'));
    await expect(forwardAttachments(input)).rejects.toThrow('did not confirm');
    input.api.post.mockResolvedValueOnce(stage(ready('one'), ready('two'))).mockRejectedValueOnce({ response: { status: 403 } });
    await expect(forwardAttachments(input)).rejects.toEqual({ response: { status: 403 } });
    expect(input.api.post).toHaveBeenCalledTimes(4);
  });

  test('stopping while waiting prevents further status or commit requests', async () => {
    vi.useFakeTimers();
    const input = setup();
    const controller = new AbortController();
    input.signal = controller.signal;
    input.api.post.mockResolvedValueOnce(stage({ id: 'one', status: 'processing' }, ready('two')));
    const assertion = expect(forwardAttachments(input)).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(5);
    controller.abort();
    await vi.runAllTimersAsync();
    await assertion;
    expect(input.api.post).toHaveBeenCalledTimes(1);
    expect(input.api.get).not.toHaveBeenCalled();
  });

  test('does not start another preparation when the dialog retry budget cannot cover the wait', async () => {
    const input = setup();
    input.deadline = Date.now() + 9000;
    input.api.post.mockResolvedValueOnce(stage({ id: 'one', status: 'pending_upload' }, ready('two')));
    await expect(forwardAttachments(input)).rejects.toThrow('Retry to resume');
    expect(input.api.post).toHaveBeenCalledTimes(1);
  });

  test('uses the same peer and key after an ambiguous commit, and rejects a different recipient in the reply', async () => {
    vi.useFakeTimers();
    const input = { ...setup(), receiverId: 'peer' };
    const receipt = success('one', 'two');
    receipt.data.messages.forEach(message => { message.receiver = 'someone-else'; });
    input.api.post.mockResolvedValueOnce(stage(ready('one'), ready('two'))).mockRejectedValueOnce({ code: 'ECONNABORTED' }).mockResolvedValueOnce(receipt);
    const assertion = expect(forwardAttachments(input)).rejects.toThrow('did not confirm');
    await vi.runAllTimersAsync();
    await assertion;
    const [prepare, commit, replay] = input.api.post.mock.calls;
    expect(prepare.slice(0, 2)).toEqual(['/files/forward', { receiverId: 'peer', messageIds: ['a', 'b'], clientMessageId: 'same-request' }]);
    expect(commit.slice(0, 2)).toEqual(['/messages/forward-media', { receiverId: 'peer', assetIds: ['one', 'two'], clientMessageId: 'same-request' }]);
    expect(replay.slice(0, 2)).toEqual(commit.slice(0, 2));
  });

  test('keeps the group scope and honors slow-mode Retry-After without retrying past the deadline', async () => {
    const input = { ...setup(), groupId: 'group-one' };
    const slowMode = { response: { status: 429, data: { message: 'Slow mode is active for this group', retryAfterSeconds: 300 } } };
    input.api.post.mockResolvedValueOnce(stage(ready('one'), ready('two'))).mockRejectedValueOnce(slowMode);
    await expect(forwardAttachments(input)).rejects.toBe(slowMode);
    const [prepare, commit] = input.api.post.mock.calls;
    expect(prepare.slice(0, 2)).toEqual(['/files/group/forward', { groupId: 'group-one', messageIds: ['a', 'b'], clientMessageId: 'same-request' }]);
    expect(commit.slice(0, 2)).toEqual(['/messages/group/forward-media', { groupId: 'group-one', assetIds: ['one', 'two'], clientMessageId: 'same-request' }]);
    expect(input.api.post).toHaveBeenCalledTimes(2);

    const receipt = success('one', 'two');
    receipt.data.messages.forEach(message => { message.group = 'someone-else'; });
    input.api.post.mockResolvedValueOnce(stage(ready('one'), ready('two'))).mockResolvedValueOnce(receipt);
    await expect(forwardAttachments(input)).rejects.toThrow('did not confirm');
  });

  test('requires a group for a topic and never accepts a receipt for another topic', async () => {
    const input = { ...setup(), groupId: 'group-one', topicKey: 'known-topic' };
    const receipt = success('one', 'two');
    receipt.data.messages.forEach(message => { message.group = 'group-one'; message.topicKey = 'other-topic'; });
    input.api.post.mockResolvedValueOnce(stage(ready('one'), ready('two'))).mockResolvedValueOnce(receipt);
    await expect(forwardAttachments({ ...input, groupId: undefined })).rejects.toThrow('Choose a valid topic');
    expect(input.api.post).not.toHaveBeenCalled();
    await expect(forwardAttachments(input)).rejects.toThrow('did not confirm');
    const key = { groupId: 'group-one', topicKey: 'known-topic', clientMessageId: 'same-request' };
    expect(input.api.post.mock.calls[0].slice(0, 2)).toEqual(['/files/topic/forward', { ...key, messageIds: ['a', 'b'] }]);
    expect(input.api.post.mock.calls[1].slice(0, 2)).toEqual(['/messages/topic/forward-media', { ...key, assetIds: ['one', 'two'] }]);
    receipt.data.messages.forEach(message => { message.topicKey = 'known-topic'; });
    input.api.post.mockResolvedValueOnce(stage(ready('one'), ready('two'))).mockResolvedValueOnce(receipt);
    await expect(forwardAttachments(input)).resolves.toEqual(receipt.data.messages);
  });
});
