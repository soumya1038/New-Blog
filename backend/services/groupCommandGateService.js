const crypto = require('crypto');
const IORedis = require('ioredis');

const localTails = new Map();
let redisConnection = null;
let redisConnectPromise = null;

const numberFromEnv = (name, fallback, minimum, maximum) => {
  const parsed = Number(process.env[name]);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.floor(parsed)));
};

const lockTtlMs = () => numberFromEnv('CHAT_GROUP_COMMAND_LOCK_TTL_MS', 30000, 5000, 120000);
const lockWaitMs = () => numberFromEnv('CHAT_GROUP_COMMAND_LOCK_WAIT_MS', 15000, 1000, 60000);
const lockRetryMs = () => numberFromEnv('CHAT_GROUP_COMMAND_LOCK_RETRY_MS', 40, 10, 500);
const lockKey = groupId => `chat:group-command:${String(groupId)}`;

const commandGateError = (message, code, cause = null) => {
  const error = new Error(message);
  error.statusCode = 503;
  error.code = code;
  if (cause) error.cause = cause;
  return error;
};

const getRedisConnection = async () => {
  if (!process.env.REDIS_URL) {
    if (process.env.NODE_ENV === 'production') {
      throw commandGateError(
        'Redis is required for production group command ordering',
        'GROUP_COMMAND_REDIS_REQUIRED'
      );
    }
    return null;
  }
  if (redisConnection?.status === 'ready') return redisConnection;
  if (!redisConnectPromise) {
    redisConnection = new IORedis(process.env.REDIS_URL, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 5000,
    });
    redisConnection.on('error', () => {});
    redisConnectPromise = redisConnection.connect()
      .then(() => redisConnection.ping())
      .then(() => redisConnection)
      .catch((error) => {
        const failedConnection = redisConnection;
        redisConnection = null;
        redisConnectPromise = null;
        if (failedConnection) failedConnection.disconnect(false);
        throw commandGateError(
          'Group command ordering is temporarily unavailable',
          'GROUP_COMMAND_REDIS_UNAVAILABLE',
          error
        );
      });
  }
  return redisConnectPromise;
};

const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

const releaseScript = `
  if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
  end
  return 0
`;

const extendScript = `
  if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("pexpire", KEYS[1], ARGV[2])
  end
  return 0
`;

const runWithDistributedLock = async ({ groupId, work }) => {
  const redis = await getRedisConnection();
  if (!redis) return work();

  const key = lockKey(groupId);
  const token = crypto.randomUUID();
  const ttlMs = lockTtlMs();
  const deadline = Date.now() + lockWaitMs();
  let acquired = false;
  while (!acquired && Date.now() < deadline) {
    acquired = (await redis.set(key, token, 'PX', ttlMs, 'NX')) === 'OK';
    if (!acquired) {
      const jitter = Math.floor(Math.random() * lockRetryMs());
      await delay(lockRetryMs() + jitter);
    }
  }
  if (!acquired) {
    throw commandGateError(
      'The group is busy; retry this message',
      'GROUP_COMMAND_GATE_TIMEOUT'
    );
  }

  let lockLost = false;
  const heartbeat = setInterval(() => {
    redis.eval(extendScript, 1, key, token, ttlMs)
      .then(result => {
        if (Number(result) !== 1) lockLost = true;
      })
      .catch(() => {
        lockLost = true;
      });
  }, Math.max(1000, Math.floor(ttlMs / 3)));
  heartbeat.unref?.();

  try {
    const result = await work();
    if (lockLost) {
      throw commandGateError(
        'Group command ordering lock was lost; retry safely',
        'GROUP_COMMAND_GATE_LOST'
      );
    }
    return result;
  } finally {
    clearInterval(heartbeat);
    await redis.eval(releaseScript, 1, key, token).catch(() => {});
  }
};

const runGroupCommandGate = async ({ groupId, work, onWaitMs = null }) => {
  const key = String(groupId);
  const queuedAt = process.hrtime.bigint();
  const predecessor = localTails.get(key) || Promise.resolve();
  let release;
  const current = new Promise(resolve => {
    release = resolve;
  });
  localTails.set(key, current);

  await predecessor.catch(() => {});
  if (typeof onWaitMs === 'function') {
    onWaitMs(Number(process.hrtime.bigint() - queuedAt) / 1e6);
  }
  try {
    return await runWithDistributedLock({ groupId: key, work });
  } finally {
    release();
    if (localTails.get(key) === current) localTails.delete(key);
  }
};

const closeGroupCommandGate = async () => {
  const connection = redisConnection;
  redisConnection = null;
  redisConnectPromise = null;
  if (connection) {
    await connection.quit().catch(() => connection.disconnect(false));
  }
};

module.exports = {
  closeGroupCommandGate,
  runGroupCommandGate,
};
