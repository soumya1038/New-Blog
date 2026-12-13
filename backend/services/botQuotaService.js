const crypto = require('crypto');
const {
  incrementCacheCounter,
} = require('../utils/cacheStore');
const {
  botError,
} = require('./botFoundationService');

const QUOTA_WINDOW_MS = 60 * 1000;
const QUOTA_TYPES = Object.freeze({
  requests: 'requestsPerMinute',
  updates: 'updatesPerMinute',
  messages: 'messagesPerMinute',
});

const normalizeQuota = (bot, quotaType) => {
  const field = QUOTA_TYPES[quotaType];
  const value = Number(bot?.quotas?.[field]);
  if (!field || !Number.isSafeInteger(value) || value < 1 || value > 10000) {
    throw botError(
      503,
      'Bot quota configuration is unavailable',
      'BOT_QUOTA_CONFIGURATION_INVALID'
    );
  }
  return value;
};

const normalizeMethod = value => {
  const method = String(value || '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9_.-]{0,63}$/.test(method)) {
    throw botError(
      500,
      'Bot quota method is not configured',
      'BOT_QUOTA_METHOD_INVALID'
    );
  }
  return method;
};

const getQuotaPepper = () => {
  const pepper = String(process.env.CHAT_BOT_TOKEN_PEPPER || '');
  if (pepper.length < 32) {
    throw botError(
      503,
      'Bot quota hashing is not configured',
      'BOT_QUOTA_HASH_NOT_CONFIGURED'
    );
  }
  return pepper;
};

const botQuotaKey = ({
  bot,
  quotaType,
  method = 'all',
  bucket,
}) => {
  const botHash = crypto
    .createHmac('sha256', getQuotaPepper())
    .update(`bot-quota:v1:${String(bot?._id || '')}`, 'utf8')
    .digest('hex')
    .slice(0, 32);
  return [
    'chat',
    'bot-quota',
    'v1',
    botHash,
    quotaType,
    method,
    bucket,
  ].join(':');
};

const requireDistributedQuota = () => (
  process.env.NODE_ENV === 'production'
  || process.env.CHAT_BOT_QUOTA_REQUIRE_DISTRIBUTED === 'true'
);

const consumeCounter = async ({
  bot,
  quotaType,
  method,
  limit,
  bucket,
  ttlSeconds,
}) => {
  let result;
  try {
    result = await incrementCacheCounter(
      botQuotaKey({ bot, quotaType, method, bucket }),
      ttlSeconds
    );
  } catch (error) {
    throw botError(
      503,
      'Bot quota service is temporarily unavailable',
      'BOT_QUOTA_UNAVAILABLE'
    );
  }
  if (requireDistributedQuota() && !result.distributed) {
    throw botError(
      503,
      'Distributed bot quota service is required',
      'BOT_QUOTA_UNAVAILABLE'
    );
  }
  return {
    quotaType,
    method,
    limit,
    count: result.count,
    remaining: Math.max(0, limit - result.count),
    retryAfterSeconds: Math.max(1, result.ttlSeconds || ttlSeconds),
    distributed: Boolean(result.distributed),
  };
};

const consumeBotQuota = async ({
  bot,
  method,
  quotaType = 'requests',
  now = Date.now(),
}) => {
  const safeMethod = normalizeMethod(method);
  if (!QUOTA_TYPES[quotaType]) {
    throw botError(
      500,
      'Bot quota type is not configured',
      'BOT_QUOTA_TYPE_INVALID'
    );
  }
  const bucket = Math.floor(now / QUOTA_WINDOW_MS);
  const ttlSeconds = Math.max(
    1,
    Math.ceil((((bucket + 1) * QUOTA_WINDOW_MS) - now) / 1000) + 5
  );
  const requestsLimit = normalizeQuota(bot, 'requests');
  const counters = [
    {
      quotaType: 'requests',
      method: 'all',
      limit: requestsLimit,
    },
    {
      quotaType: 'requests',
      method: safeMethod,
      limit: requestsLimit,
    },
  ];
  if (quotaType !== 'requests') {
    const categoryLimit = normalizeQuota(bot, quotaType);
    counters.push(
      {
        quotaType,
        method: 'all',
        limit: categoryLimit,
      },
      {
        quotaType,
        method: safeMethod,
        limit: categoryLimit,
      }
    );
  }

  const consumed = [];
  for (const counter of counters) {
    consumed.push(await consumeCounter({
      bot,
      ...counter,
      bucket,
      ttlSeconds,
    }));
  }
  const exceeded = consumed
    .filter(counter => counter.count > counter.limit)
    .sort((left, right) => (
      right.retryAfterSeconds - left.retryAfterSeconds
    ))[0];
  if (exceeded) {
    const error = botError(
      429,
      'Bot API quota exceeded',
      'BOT_RATE_LIMITED'
    );
    error.retryAfterSeconds = exceeded.retryAfterSeconds;
    error.quotaType = exceeded.quotaType;
    error.method = safeMethod;
    throw error;
  }

  return {
    method: safeMethod,
    quotaType,
    limit: Math.min(...consumed.map(counter => counter.limit)),
    remaining: Math.min(...consumed.map(counter => counter.remaining)),
    retryAfterSeconds: Math.max(
      ...consumed.map(counter => counter.retryAfterSeconds)
    ),
    distributed: consumed.every(counter => counter.distributed),
  };
};

module.exports = {
  QUOTA_TYPES,
  botQuotaKey,
  consumeBotQuota,
  normalizeMethod,
  requireDistributedQuota,
};
