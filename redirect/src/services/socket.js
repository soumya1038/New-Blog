import { io } from 'socket.io-client';
import { getAuthToken, getAuthTokenSubject } from '../utils/authSession';
import { getSocketBaseUrl } from '../utils/apiBaseUrl';
import chatSyncService from './chatSync';
import { getChatDeviceId } from '../utils/chatDevice';

const SOCKET_URL = getSocketBaseUrl();
const CHAT_REPLAY_REPAIR_ENABLED = process.env.REACT_APP_CHAT_REPLAY_REPAIR_ENABLED === 'true';

class SocketService {
  constructor() {
    this.socket = null;
    this.userId = null;
  }

  getToken() {
    return getAuthToken();
  }

  connect(userId) {
    const token = this.getToken();
    if (!userId || getAuthTokenSubject(token) !== String(userId)) return null;
    if (this.socket && (this.userId !== userId || this.socket.auth?.token !== token)) {
      this.disconnect();
    }

    this.userId = userId;
    chatSyncService.setUser(userId, token);
    if (!this.socket) {
      const socketOptions = {
        auth: { token, deviceId: getChatDeviceId() },
        reconnection: true,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
        reconnectionAttempts: Infinity,
        transports: ['websocket', 'polling']
      };
      this.socket = SOCKET_URL ? io(SOCKET_URL, socketOptions) : io(socketOptions);

      const socket = this.socket;
      const isCurrent = () => this.socket === socket && this.getToken() === token;

      socket.on('connect', () => {
        if (!isCurrent()) return;
        // console.log('✅ Socket connected:', this.socket.id);
        socket.emit('user:online', userId);
        if (this.currentRoute) {
          socket.emit('route:change', this.currentRoute);
        }
        chatSyncService.registerDevice()
          .then(device => device && isCurrent() && chatSyncService.sync())
          .catch(() => {});
      });

      socket.on('chat:sync:available', ({ cursor } = {}, acknowledge) => {
        if (!isCurrent()) return;
        if (typeof acknowledge === 'function') {
          acknowledge({ status: 'received' });
        }
        chatSyncService.sync(cursor).catch(() => {});
      });

      this.socket.on('disconnect', (reason) => {
        // console.log('❌ Socket disconnected:', reason);
      });

      socket.on('reconnect', (attemptNumber) => {
        if (!isCurrent()) return;
        // console.log('🔄 Socket reconnected after', attemptNumber, 'attempts');
        socket.emit('user:online', userId);
        if (this.currentRoute) {
          socket.emit('route:change', this.currentRoute);
        }
      });

      this.socket.on('reconnect_error', (error) => {
        // console.error('🔴 Reconnection error:', error.message);
      });
    }
    return this.socket;
  }

  updateRoute(route) {
    this.currentRoute = route;
    if (CHAT_REPLAY_REPAIR_ENABLED) chatSyncService.setReplayRepairActive(route === '/chat');
    if (this.socket && this.socket.connected) {
      this.socket.emit('route:change', route);
    }
  }

  disconnect() {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
    this.userId = null;
    chatSyncService.clearUser();
  }

  getSocket() {
    return this.socket;
  }
}

const socketServiceInstance = new SocketService();

// Ensure getSocket is available
if (!socketServiceInstance.getSocket) {
  socketServiceInstance.getSocket = function() {
    return this.socket;
  };
}

export default socketServiceInstance;
