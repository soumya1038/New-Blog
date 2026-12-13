import api from './api';
import { getAuthToken, getAuthTokenSubject } from '../utils/authSession';
import { getChatDeviceId, getChatPlatform } from '../utils/chatDevice';

const CURSOR_PREFIX = 'lekhon:chat-sync-cursor:';
const MAX_SYNC_PAGES = 100;
const SYNC_REQUEST_TIMEOUT_MS = 15000;
const REPLAY_REPAIR_INTERVAL_MS = 60000;
const REPLAY_REPAIR_MAX_INTERVAL_MS = 300000;

const parseCursor = (value) => {
  const cursor = Number(value);
  return Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : 0;
};

const getStorage = () => {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

class ChatSyncService {
  constructor() {
    this.session = null;
    this.replayRepairActive = false;
  }

  setUser(userId, token = getAuthToken()) {
    const id = String(userId || '').trim();
    if (id && token && this.session?.userId === id && this.session.token === token) return;
    this.clearUser();
    if (!id || getAuthTokenSubject(token) !== id) return;
    this.session = {
      userId: id,
      token,
      cursor: parseCursor(getStorage()?.getItem(`${CURSOR_PREFIX}${id}`)),
      inFlight: null,
      requestedCursor: 0,
      registered: false,
      repairTimer: null,
      repairFailures: 0,
      controller: new AbortController(),
    };
  }

  isCurrent(session, token = getAuthToken()) {
    return Boolean(session && this.session === session && token === session.token);
  }

  requestConfig(session) {
    return {
      signal: session.controller.signal,
      timeout: SYNC_REQUEST_TIMEOUT_MS,
      authSessionMatches: token => this.isCurrent(session, token),
    };
  }

  persistCursor(session, cursor) {
    session.cursor = Math.max(session.cursor, cursor);
    try {
      getStorage()?.setItem(`${CURSOR_PREFIX}${session.userId}`, String(session.cursor));
    } catch {
      // shortcut: keep the confirmed cursor in memory when storage is unavailable.
    }
  }

  dispatchEvents(events, session) {
    if (typeof window === 'undefined' || !events.length) return;
    for (const event of events) {
      if (this.session !== session) return;
      window.dispatchEvent(new CustomEvent('chat:sync:event', { detail: event }));
    }
    if (this.isCurrent(session)) {
      window.dispatchEvent(new CustomEvent('chat:sync:batch', { detail: { events } }));
    }
  }

  async runSync(session) {
    const allEvents = [];
    let pageCount = 0;
    let hasMore = true;
    const deviceId = getChatDeviceId();
    const requestConfig = this.requestConfig(session);

    while (hasMore && pageCount < MAX_SYNC_PAGES) {
      if (!this.isCurrent(session)) return { events: [], cursor: 0 };
      const requestedCursor = session.cursor;
      const { data } = await api.get('/chat-sync', {
        ...requestConfig,
        params: { cursor: requestedCursor, limit: 500 },
        headers: { 'X-Chat-Device-ID': deviceId },
      });
      if (!this.isCurrent(session)) return { events: [], cursor: 0 };
      const { events, pagination } = data || {};
      if (!Array.isArray(events) || typeof pagination?.hasMore !== 'boolean') {
        throw new Error('Invalid chat synchronization page');
      }
      const { nextCursor } = pagination;
      if (!Number.isSafeInteger(nextCursor) || nextCursor < requestedCursor
        || (pagination.hasMore && nextCursor === requestedCursor)) {
        throw new Error('Chat synchronization cursor did not advance');
      }
      let lastCursor = requestedCursor;
      for (const event of events) {
        if (!Number.isSafeInteger(event?.cursor) || event.cursor <= lastCursor) {
          throw new Error('Invalid chat synchronization event order');
        }
        lastCursor = event.cursor;
      }
      if (lastCursor !== nextCursor) throw new Error('Chat synchronization page cursor does not match its events');
      if (pageCount === 0 && events.length === 0) return { events: [], cursor: session.cursor };

      this.dispatchEvents(events, session);
      if (!this.isCurrent(session)) return { events: [], cursor: 0 };
      const { data: acknowledgement } = await api.put('/chat-sync/cursor', {
        deviceId,
        cursor: nextCursor,
        catchupComplete: !pagination.hasMore,
      }, requestConfig);
      if (!this.isCurrent(session)) return { events: [], cursor: 0 };
      if (!Number.isSafeInteger(acknowledgement?.cursor) || acknowledgement.cursor < nextCursor) {
        throw new Error('Invalid chat synchronization acknowledgement');
      }
      this.persistCursor(session, nextCursor);
      allEvents.push(...events);
      hasMore = pagination.hasMore;
      pageCount += 1;
    }

    if (hasMore) throw new Error('Chat synchronization page safety limit reached');
    return { events: allEvents, cursor: session.cursor };
  }

  sync(availableCursor = 0) {
    const session = this.session;
    if (!this.isCurrent(session)) return Promise.resolve({ events: [], cursor: 0 });
    if (session.inFlight) {
      session.requestedCursor = Math.max(session.requestedCursor, parseCursor(availableCursor));
      return session.inFlight;
    }
    session.inFlight = this.runSync(session)
      .finally(() => {
        session.inFlight = null;
        const requested = session.requestedCursor;
        session.requestedCursor = 0;
        if (this.isCurrent(session) && requested > session.cursor) {
          this.sync().catch(() => {});
        }
      });
    return session.inFlight;
  }

  clearUser() {
    const session = this.session;
    this.session = null;
    clearTimeout(session?.repairTimer);
    session?.controller.abort();
  }

  setReplayRepairActive(active) {
    this.replayRepairActive = active;
    const session = this.session;
    if (!session) return;
    if (active) {
      this.scheduleReplayRepair(session);
    } else {
      clearTimeout(session.repairTimer);
      session.repairTimer = null;
    }
  }

  scheduleReplayRepair(session) {
    if (typeof document === 'undefined' || !this.replayRepairActive || !this.isCurrent(session) || !session.registered || session.repairTimer !== null) return;
    const backoff = Math.min(REPLAY_REPAIR_MAX_INTERVAL_MS, REPLAY_REPAIR_INTERVAL_MS * 2 ** session.repairFailures);
    const delay = backoff + Math.floor(Math.random() * 30000);
    session.repairTimer = setTimeout(async () => {
      session.repairTimer = null;
      if (!this.replayRepairActive || !this.isCurrent(session) || !session.registered) return;
      try {
        if (document.visibilityState !== 'hidden' && navigator.onLine !== false) {
          await this.sync();
          session.repairFailures = 0;
        }
      } catch (error) {
        const status = error?.response?.status;
        if ([401, 403, 404].includes(status)) session.registered = false;
        session.repairFailures = Math.min(session.repairFailures + 1, 3);
      } finally {
        this.scheduleReplayRepair(session);
      }
    }, delay);
  }

  async registerDevice() {
    const session = this.session;
    if (!this.isCurrent(session)) return null;
    const { data } = await api.post('/chat-sync/device', {
      deviceId: getChatDeviceId(),
      platform: getChatPlatform(),
    }, this.requestConfig(session));
    if (!this.isCurrent(session)) return null;
    const serverCursor = parseCursor(data?.device?.syncCursor);
    if (serverCursor > session.cursor && !session.inFlight) this.persistCursor(session, serverCursor);
    session.registered = Boolean(data?.device);
    this.scheduleReplayRepair(session);
    return data?.device || null;
  }
}

export { ChatSyncService, parseCursor };
export default new ChatSyncService();
