const { createAdapter } = require('@socket.io/redis-adapter');
const { createClient } = require('redis');
const { logWarn } = require('../utils/safeErrorLog');
const { parsePositiveInt } = require('../utils/cacheStore');

const PRESENCE_PREFIX = 'chat:presence';
const PRESENCE_TTL_SECONDS = Math.max(30, Number(process.env.CHAT_PRESENCE_TTL_SECONDS) || 120);
const REALTIME_PUBLISH_QUEUE_LIMIT = 256;
const PRESENCE_IN_FLIGHT_LIMIT = 128;

const createRealtimePublisher = options => {
  const client = createClient({
    pingInterval: 5000,
    ...options,
    socket: {
      socketTimeout: 15000,
      // node-redis normally stops reconnecting after its own socket timeout.
      reconnectStrategy: retries => Math.min(2000, 50 * 2 ** retries) + Math.floor(Math.random() * 200),
      ...options.socket,
    },
    disableOfflineQueue: true,
    commandsQueueMaxLength: REALTIME_PUBLISH_QUEUE_LIMIT,
  });
  const publish = client.publish.bind(client);
  let lastDropWarning = -Infinity;
  const dropped = () => {
    const now = performance.now();
    if (now - lastDropWarning >= 30000) {
      lastDropWarning = now;
      logWarn('[realtime-redis]', 'Socket publication skipped: publisher unavailable or saturated');
    }
    return 0;
  };
  // The Socket.IO adapter fires PUBLISH without awaiting it. Durable chat replay is separate.
  client.publish = async (...args) => {
    if (!client.isReady) return dropped();
    try { return await publish(...args); } catch { return dropped(); }
  };
  return client;
};

const createRealtimeAdapter = (pubClient, subClient) => {
  return function RealtimeRedisAdapter(namespace) {
    const subscriptions = [];
    const call = (method, opening = false) => (...args) => {
      const pending = Promise.resolve().then(() => subClient[method](...args));
      pending.catch(() => {});
      if (opening) subscriptions.push(pending);
      return pending;
    };
    // The adapter does not await its subscriptions or unsubscriptions.
    const factory = createAdapter(pubClient, {
      pSubscribe: call('pSubscribe', true),
      subscribe: call('subscribe', true),
      pUnsubscribe: call('pUnsubscribe'),
      unsubscribe: call('unsubscribe'),
      on: subClient.on.bind(subClient),
      off: subClient.off.bind(subClient),
    });
    const adapter = new factory(namespace);
    if (subscriptions.length !== 2) throw new Error('Unexpected Socket.IO Redis subscription setup');
    adapter.subscriptionReady = Promise.all(subscriptions);
    adapter.subscriptionReady.catch(() => {});
    const serverCount = adapter.serverCount.bind(adapter);
    adapter.serverCount = async () => {
      // Unknown peer count must time out, never count as a successful local-only receipt.
      try { return await serverCount(); } catch { return Infinity; }
    };
    return adapter;
  };
};

class RedisPresenceStore {
  constructor() {
    this.client = null;
    this.inFlight = 0;
    this.refreshIntervalMs = Math.max(10000, Math.floor(PRESENCE_TTL_SECONDS * 1000 / 3));
  }

  setClient(client) {
    this.client = client;
  }

  socketSetKey(userId) {
    return `${PRESENCE_PREFIX}:user:${userId}:sockets`;
  }

  async runWhenReady(operation) {
    const client = this.client;
    if (!client?.isReady || this.inFlight >= PRESENCE_IN_FLIGHT_LIMIT) return null;
    this.inFlight += 1;
    try { return await operation(client); } finally { this.inFlight -= 1; }
  }

  isOnline(userId) {
    const key = this.socketSetKey(userId);
    return this.runWhenReady(async client => (await client.zCount(key, Date.now() + 1, '+inf')) > 0);
  }

  markOnline(userId, socketId) {
    return this.runWhenReady(async client => {
      const now = Date.now();
      const expiresAt = now + PRESENCE_TTL_SECONDS * 1000;
      const socketSetKey = this.socketSetKey(userId);
      await client.multi()
        .zRemRangeByScore(socketSetKey, 0, now)
        .zAdd(socketSetKey, [{ score: expiresAt, value: String(socketId) }])
        .expire(socketSetKey, PRESENCE_TTL_SECONDS + 5)
        .exec();
      return true;
    });
  }

  markOffline(userId, socketId) {
    return this.runWhenReady(async client => {
      const key = this.socketSetKey(userId);
      const [removed, remaining] = await client.multi()
        .zRem(key, String(socketId))
        .zCount(key, Date.now() + 1, '+inf')
        .exec();
      return removed > 0 && remaining === 0;
    });
  }
}

const presenceStore = new RedisPresenceStore();
let redisClients = null;

const getRealtimeInfrastructureStatus = () => {
  if (redisClients) {
    const ready = redisClients.every(client => client.isReady);
    return { ready, status: ready ? 'redis_ready' : 'redis_unavailable' };
  }
  if (!process.env.REDIS_URL && process.env.NODE_ENV !== 'production') {
    return { ready: true, status: 'development_memory' };
  }
  return { ready: false, status: 'redis_unavailable' };
};

const initializeRealtimeInfrastructure = async io => {
  if (!process.env.REDIS_URL) {
    if (process.env.NODE_ENV === 'production') throw new Error('REDIS_URL is required for production realtime scaling');
    return { mode: 'memory', presenceStore };
  }
  if (redisClients) return { mode: 'redis', presenceStore };

  const startupTimeoutMs = Math.min(60000, Math.max(1000, parsePositiveInt(process.env.CHAT_REALTIME_REDIS_STARTUP_TIMEOUT_MS, 10000)));
  const clients = [];
  let deadline;
  let expired = false;
  try {
    const options = { url: process.env.REDIS_URL, socket: { connectTimeout: startupTimeoutMs } };
    const pubClient = createRealtimePublisher(options);
    const subClient = createClient(options);
    const presenceClient = createClient({ ...options, disableOfflineQueue: true });
    clients.push(pubClient, subClient, presenceClient);
    for (const client of clients) {
      let unavailableLogged = false;
      client.on('error', () => {
        if (!unavailableLogged) logWarn('[realtime-redis]', 'Connection unavailable');
        unavailableLogged = true;
      });
      client.on('ready', () => { unavailableLogged = false; });
    }
    const start = async () => {
      await Promise.all(clients.map(client => client.connect()));
      if (expired) return;
      io.adapter(createRealtimeAdapter(pubClient, subClient));
      await io.sockets.adapter.subscriptionReady;
    };
    await Promise.race([
      start(),
      new Promise((_, reject) => {
        deadline = setTimeout(() => {
          expired = true;
          reject(Object.assign(new Error('Realtime Redis startup deadline exceeded'), { code: 'REALTIME_REDIS_STARTUP_TIMEOUT' }));
        }, startupTimeoutMs);
      }),
    ]);
    presenceStore.setClient(presenceClient);
    redisClients = clients;
    return { mode: 'redis', presenceStore };
  } catch (error) {
    for (const client of clients) {
      if (client.isOpen) client.destroy();
    }
    if (error?.code === 'REALTIME_REDIS_STARTUP_TIMEOUT') throw error;
    throw Object.assign(new Error('Realtime Redis startup failed'), { code: 'REALTIME_REDIS_STARTUP_FAILED' });
  } finally {
    clearTimeout(deadline);
  }
};

const closeRealtimeInfrastructure = async () => {
  const clients = redisClients;
  redisClients = null;
  presenceStore.setClient(null);
  if (!clients) return;
  await Promise.all(clients.map(client => {
    if (!client.isOpen) return;
    if (client.isReady) return client.quit().catch(() => { if (client.isOpen) client.destroy(); });
    client.destroy();
  }));
};

module.exports = {
  PRESENCE_TTL_SECONDS,
  PRESENCE_IN_FLIGHT_LIMIT,
  REALTIME_PUBLISH_QUEUE_LIMIT,
  closeRealtimeInfrastructure,
  createRealtimeAdapter,
  getRealtimeInfrastructureStatus,
  createRealtimePublisher,
  initializeRealtimeInfrastructure,
  presenceStore,
};
