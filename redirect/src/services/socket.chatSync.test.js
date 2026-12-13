import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('socket.io-client', () => ({ io: vi.fn() }));
vi.mock('./chatSync', () => ({
  default: { setUser: vi.fn(), clearUser: vi.fn(), registerDevice: vi.fn(), sync: vi.fn(), setReplayRepairActive: vi.fn() },
}));
vi.mock('../utils/authSession', async importOriginal => ({
  ...await importOriginal(),
  getAuthToken: vi.fn(),
}));

import { io } from 'socket.io-client';
import { getAuthToken } from '../utils/authSession';
import chatSyncService from './chatSync';
import socketService from './socket';

const useToken = userId => getAuthToken.mockReturnValue(
  `e30.${Buffer.from(JSON.stringify({ id: userId })).toString('base64url')}.fixture`
);

beforeEach(() => {
  socketService.disconnect();
  vi.resetAllMocks();
  chatSyncService.sync.mockResolvedValue({});
  io.mockImplementation((...args) => {
    const handlers = {};
    return {
      auth: args.at(-1).auth,
      handlers,
      on: (name, handler) => { handlers[name] = handler; },
      emit: vi.fn(),
      disconnect: vi.fn(),
    };
  });
});

it('discards a retired socket hint and delayed device registration after an account change', async () => {
  useToken('user-1');
  let finishRegistration;
  chatSyncService.registerDevice.mockReturnValueOnce(new Promise(resolve => { finishRegistration = resolve; }));
  const previous = socketService.connect('user-1');
  previous.handlers.connect();
  expect(chatSyncService.registerDevice).toHaveBeenCalledTimes(1);
  useToken('user-2');
  expect(socketService.connect('user-1')).toBeNull();
  const current = socketService.connect('user-2');
  expect(previous.disconnect).toHaveBeenCalledTimes(1);

  const oldAcknowledgement = vi.fn();
  previous.handlers['chat:sync:available']({ cursor: 91 }, oldAcknowledgement);
  finishRegistration({ syncCursor: 91 });
  await Promise.resolve();
  expect(oldAcknowledgement).not.toHaveBeenCalled();
  expect(chatSyncService.sync).not.toHaveBeenCalled();

  const acknowledgement = vi.fn();
  current.handlers['chat:sync:available']({ cursor: 2 }, acknowledgement);
  expect(acknowledgement).toHaveBeenCalledWith({ status: 'received' });
  expect(chatSyncService.sync).toHaveBeenCalledWith(2);
  socketService.disconnect();
});

it('respects the public replay repair switch and limits it to the chat route', () => {
  socketService.updateRoute('/chat');
  socketService.updateRoute('/settings');
  const expected = process.env.REACT_APP_CHAT_REPLAY_REPAIR_ENABLED === 'true' ? [[true], [false]] : [];
  expect(chatSyncService.setReplayRepairActive.mock.calls).toEqual(expected);
});
