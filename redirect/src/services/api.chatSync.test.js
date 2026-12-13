import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../utils/authSession', () => ({
  clearAuthSession: vi.fn(),
  getAuthToken: vi.fn(),
}));

import api from './api';
import { clearAuthSession, getAuthToken } from '../utils/authSession';

const authSessionMatches = token => token === 'original-session';

describe('session-bound chat sync requests', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    getAuthToken.mockReturnValue('original-session');
    vi.stubGlobal('window', {
      location: { pathname: '/login' },
      dispatchEvent: vi.fn(),
    });
    vi.stubGlobal('CustomEvent', class {});
  });
  afterEach(() => vi.unstubAllGlobals());

  it('cancels a request if the session changes before transport starts', async () => {
    const adapter = vi.fn();
    const request = api.get('/chat-sync', { authSessionMatches, adapter });
    getAuthToken.mockReturnValue('replacement-session');
    await expect(request).rejects.toMatchObject({ code: 'ERR_CANCELED' });
    expect(adapter).not.toHaveBeenCalled();
  });

  it('ignores a stale 401 without clearing the active replacement session', async () => {
    const adapter = vi.fn(async config => {
      expect(config.headers.Authorization).toBe('Bearer original-session');
      getAuthToken.mockReturnValue('replacement-session');
      throw Object.assign(new Error('Expired'), { config, response: { status: 401, data: {} } });
    });
    await expect(api.get('/chat-sync', { authSessionMatches, adapter })).rejects.toThrow('Expired');
    expect(clearAuthSession).not.toHaveBeenCalled();
    expect(window.dispatchEvent).not.toHaveBeenCalled();
  });

  it('keeps the existing expiry behavior for a 401 from the active session', async () => {
    const adapter = async config => {
      throw Object.assign(new Error('Expired'), { config, response: { status: 401, data: {} } });
    };
    await expect(api.get('/chat-sync', { authSessionMatches, adapter })).rejects.toThrow('Expired');
    expect(clearAuthSession).toHaveBeenCalledTimes(1);
    expect(window.dispatchEvent).toHaveBeenCalledTimes(1);
  });
});
