import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./api', () => ({
  default: { get: vi.fn(), put: vi.fn(), post: vi.fn() },
}));

vi.mock('../utils/authSession', async importOriginal => ({
  ...await importOriginal(),
  getAuthToken: vi.fn(),
}));

import api from './api';
import { getAuthToken } from '../utils/authSession';
import { ChatSyncService, parseCursor } from './chatSync';

const useToken = (userId) => getAuthToken.mockReturnValue(
  `e30.${Buffer.from(JSON.stringify({ id: userId })).toString('base64url')}.fixture`
);
const page = (cursor, hasMore = false) => ({
  data: { events: [{ cursor, type: 'message.created' }], pagination: { nextCursor: cursor, hasMore } },
});
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

describe('chat sync service', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    useToken('user-1');
    api.put.mockImplementation(async (_url, { cursor }) => ({ data: { cursor } }));
    api.post.mockResolvedValue({ data: { device: { syncCursor: 0 } } });
    vi.stubGlobal('window', {
      localStorage: { getItem: vi.fn(() => null), setItem: vi.fn() },
      dispatchEvent: vi.fn(),
    });
    vi.stubGlobal('CustomEvent', class {
      constructor(type, { detail }) {
        this.type = type;
        this.detail = detail;
      }
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('normalizes only safe non-negative cursors', () => {
    expect(parseCursor(0)).toBe(0);
    expect(parseCursor('42')).toBe(42);
    expect(parseCursor(-1)).toBe(0);
    expect(parseCursor('invalid')).toBe(0);
  });

  it('drains cursor pages in order', async () => {
    api.get
      .mockResolvedValueOnce({
        data: {
          events: [{ cursor: 2, type: 'message.created' }],
          pagination: { nextCursor: 2, hasMore: true },
        },
      })
      .mockResolvedValueOnce({
        data: {
          events: [{ cursor: 5, type: 'message.updated' }],
          pagination: { nextCursor: 5, hasMore: false },
        },
      });

    const service = new ChatSyncService();
    service.setUser('user-1');
    const result = await service.sync(5);

    const request = expect.objectContaining({
      signal: expect.any(AbortSignal),
      authSessionMatches: expect.any(Function),
    });
    expect(api.get).toHaveBeenNthCalledWith(1, '/chat-sync', expect.objectContaining({
      params: { cursor: 0, limit: 500 },
      headers: { 'X-Chat-Device-ID': expect.any(String) },
    }));
    expect(api.get).toHaveBeenNthCalledWith(2, '/chat-sync', expect.objectContaining({
      params: { cursor: 2, limit: 500 },
      headers: { 'X-Chat-Device-ID': expect.any(String) },
    }));
    expect(api.put).toHaveBeenNthCalledWith(1, '/chat-sync/cursor', {
      deviceId: expect.any(String),
      cursor: 2,
      catchupComplete: false,
    }, request);
    expect(api.put).toHaveBeenNthCalledWith(2, '/chat-sync/cursor', {
      deviceId: expect.any(String),
      cursor: 5,
      catchupComplete: true,
    }, request);
    expect(result.cursor).toBe(5);
    expect(result.events).toHaveLength(2);
  });

  it('rejects a non-advancing paginated cursor', async () => {
    api.get.mockResolvedValue({
      data: { events: [], pagination: { nextCursor: 0, hasMore: true } },
    });
    const service = new ChatSyncService();
    service.setUser('user-1');
    await expect(service.sync()).rejects.toThrow('did not advance');
  });

  it('isolates a delayed page from the replacement account and its in-flight run', async () => {
    const older = deferred();
    const newer = deferred();
    api.get.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    const service = new ChatSyncService();
    service.setUser('user-1');
    const retired = service.sync(19);
    const retiredRequest = api.get.mock.calls[0][1];
    useToken('user-2');
    expect(retiredRequest.authSessionMatches(getAuthToken())).toBe(false);
    service.setUser('user-2');
    expect(retiredRequest.signal.aborted).toBe(true);
    const current = service.sync();
    older.resolve(page(19));
    await expect(retired).resolves.toEqual({ events: [], cursor: 0 });
    expect(window.dispatchEvent).not.toHaveBeenCalled();
    expect(api.put).not.toHaveBeenCalled();
    expect(service.sync()).toBe(current);
    newer.resolve(page(4));
    await expect(current).resolves.toMatchObject({ cursor: 4 });
    expect(window.localStorage.setItem).toHaveBeenCalledWith('lekhon:chat-sync-cursor:user-2', '4');
    expect(window.localStorage.setItem).not.toHaveBeenCalledWith('lekhon:chat-sync-cursor:user-1', expect.anything());
  });

  it('ignores late registration and acknowledgement after logout', async () => {
    const registration = deferred();
    const acknowledgement = deferred();
    api.post.mockReturnValueOnce(registration.promise);
    api.put.mockReturnValueOnce(acknowledgement.promise);
    api.get.mockResolvedValueOnce(page(6));
    const service = new ChatSyncService();
    service.setUser('user-1');
    const device = service.registerDevice();
    const sync = service.sync();
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    getAuthToken.mockReturnValue('');
    service.clearUser();
    acknowledgement.resolve({ data: { cursor: 6 } });
    registration.resolve({ data: { device: { syncCursor: 20 } } });
    await expect(device).resolves.toBeNull();
    await expect(sync).resolves.toEqual({ events: [], cursor: 0 });
    expect(window.localStorage.setItem).not.toHaveBeenCalledWith('lekhon:chat-sync-cursor:user-1', expect.anything());
  });

  it('keeps the last acknowledged cursor when acknowledgement fails and retries on the next sync', async () => {
    api.get.mockResolvedValueOnce(page(6)).mockResolvedValueOnce(page(6));
    api.put.mockRejectedValueOnce(new Error('Network unavailable'));
    const service = new ChatSyncService();
    service.setUser('user-1');
    await expect(service.sync(6)).rejects.toThrow('Network unavailable');
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(window.localStorage.setItem).not.toHaveBeenCalledWith('lekhon:chat-sync-cursor:user-1', expect.anything());
    await expect(service.sync()).resolves.toMatchObject({ cursor: 6 });
    expect(api.get.mock.calls.map(([, options]) => options.params.cursor)).toEqual([0, 0]);
    expect(window.localStorage.setItem).toHaveBeenCalledWith('lekhon:chat-sync-cursor:user-1', '6');
  });

  it('rejects malformed page bounds before dispatching or acknowledging its events', async () => {
    const response = page(4);
    response.data.pagination.nextCursor = 9;
    api.get.mockResolvedValueOnce(response);
    const service = new ChatSyncService();
    service.setUser('user-1');
    await expect(service.sync()).rejects.toThrow('cursor does not match');
    expect(window.dispatchEvent).not.toHaveBeenCalled();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('coalesces a newer hint and does not keep fetching when no newer page exists', async () => {
    const emptyPage = { data: { events: [], pagination: { nextCursor: 0, hasMore: false } } };
    const firstPage = deferred();
    const secondPage = deferred();
    api.get.mockReturnValueOnce(firstPage.promise).mockReturnValueOnce(secondPage.promise);
    const service = new ChatSyncService();
    service.setUser('user-1');
    const sync = service.sync(3);
    expect(service.sync(9)).toBe(sync);
    firstPage.resolve(emptyPage);
    await sync;
    const followup = service.session.inFlight;
    expect(followup).toBeTruthy();
    secondPage.resolve(emptyPage);
    await followup;
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('recovers an update without a socket hint only when the registered chat is visible and online', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    vi.stubGlobal('document', { visibilityState: 'hidden' });
    vi.stubGlobal('navigator', { onLine: true });
    const service = new ChatSyncService();
    service.setUser('user-1');
    service.setReplayRepairActive(true);
    await vi.advanceTimersByTimeAsync(60000);
    expect(api.get).not.toHaveBeenCalled();
    await service.registerDevice();
    await vi.advanceTimersByTimeAsync(60000);
    expect(api.get).not.toHaveBeenCalled();
    document.visibilityState = 'visible';
    navigator.onLine = false;
    await vi.advanceTimersByTimeAsync(60000);
    expect(api.get).not.toHaveBeenCalled();
    navigator.onLine = true;
    api.get.mockResolvedValueOnce(page(8));
    await vi.advanceTimersByTimeAsync(60000);
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get.mock.calls[0][1].timeout).toBe(15000);
    expect(window.dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({
      type: 'chat:sync:batch', detail: { events: [{ cursor: 8, type: 'message.created' }] },
    }));
    expect(window.localStorage.setItem).toHaveBeenCalledWith('lekhon:chat-sync-cursor:user-1', '8');
    service.setReplayRepairActive(false);
    await vi.advanceTimersByTimeAsync(300000);
    expect(api.get).toHaveBeenCalledTimes(1);
    service.setReplayRepairActive(true);
    service.clearUser();
    await vi.advanceTimersByTimeAsync(60000);
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it('backs off repair after transient errors and stops after the device is rejected', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    vi.stubGlobal('document', { visibilityState: 'visible' });
    vi.stubGlobal('navigator', { onLine: true });
    const service = new ChatSyncService();
    service.setUser('user-1');
    await service.registerDevice();
    service.setReplayRepairActive(true);
    api.get.mockRejectedValueOnce({ response: { status: 503 } }).mockRejectedValueOnce({ response: { status: 404 } });
    await vi.advanceTimersByTimeAsync(60000);
    expect(api.get).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(119999);
    expect(api.get).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(api.get).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(600000);
    expect(api.get).toHaveBeenCalledTimes(2);
    service.clearUser();
  });

  it('does not sync if the active credential belongs to a different account', async () => {
    useToken('user-2');
    const service = new ChatSyncService();
    service.setUser('user-1');
    await expect(service.sync()).resolves.toEqual({ events: [], cursor: 0 });
    expect(api.get).not.toHaveBeenCalled();
  });
});
