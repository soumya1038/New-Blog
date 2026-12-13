const crypto = require('crypto');
const {
  incrementCacheCounter,
} = require('../utils/cacheStore');
const { isChatPhase5FeatureEnabled } = require('../utils/chatFeatureFlags');

const REGION_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,31}$/;
const ICE_URL_PATTERN = /^(stun|stuns|turn|turns):([^\s?#]+)(?:\?transport=(udp|tcp))?$/i;
const MAX_REGIONS = 8;
const MAX_URLS_PER_REGION = 8;

const relayEnabled = () => isChatPhase5FeatureEnabled('directCallRelay');

const serviceError = (statusCode, message, code, extra = {}) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  Object.assign(error, extra);
  return error;
};

const boundedInteger = (value, fallback, min, max) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
};

const credentialTtlSeconds = () => boundedInteger(
  process.env.TURN_CREDENTIAL_TTL_SECONDS,
  600,
  60,
  3600
);
const issueLimitPerMinute = () => boundedInteger(
  process.env.TURN_CREDENTIAL_ISSUE_LIMIT_PER_MINUTE,
  12,
  1,
  120
);

const normalizeIceUrl = (value, { production = false } = {}) => {
  const url = String(value || '').trim();
  if (!url || url.length > 512 || /[\0\r\n]/.test(url)) {
    throw serviceError(500, 'Invalid ICE server URL', 'TURN_CONFIGURATION_INVALID');
  }
  const match = url.match(ICE_URL_PATTERN);
  if (!match) {
    throw serviceError(500, 'Invalid ICE server URL', 'TURN_CONFIGURATION_INVALID');
  }
  const scheme = match[1].toLowerCase();
  const authority = match[2].replace(/^\/\//, '');
  if (!authority || authority.includes('@') || authority.includes('/')) {
    throw serviceError(500, 'ICE URL credentials and paths are not allowed', 'TURN_CONFIGURATION_INVALID');
  }
  const hostname = authority
    .replace(/^\[([^\]]+)\](?::\d+)?$/, '$1')
    .replace(/:\d+$/, '')
    .toLowerCase();
  if (
    production
    && ['localhost', '127.0.0.1', '0.0.0.0', '::1'].includes(hostname)
  ) {
    throw serviceError(500, 'Production ICE URLs cannot use localhost', 'TURN_CONFIGURATION_INVALID');
  }
  return {
    url,
    scheme,
    transport: match[3]?.toLowerCase() || null,
  };
};

const parseStringList = (values, label) => {
  if (!Array.isArray(values) || values.length === 0 || values.length > MAX_URLS_PER_REGION) {
    throw serviceError(500, `${label} must contain 1-${MAX_URLS_PER_REGION} URLs`, 'TURN_CONFIGURATION_INVALID');
  }
  return values;
};

const loadTurnRegions = ({ env = process.env } = {}) => {
  const raw = String(env.TURN_REGIONS_JSON || '').trim();
  if (!raw) {
    throw serviceError(503, 'TURN regions are not configured', 'TURN_NOT_CONFIGURED');
  }
  let decoded;
  try {
    decoded = JSON.parse(raw);
  } catch {
    throw serviceError(500, 'TURN_REGIONS_JSON must be valid JSON', 'TURN_CONFIGURATION_INVALID');
  }
  if (!Array.isArray(decoded) || decoded.length === 0 || decoded.length > MAX_REGIONS) {
    throw serviceError(500, `TURN_REGIONS_JSON must contain 1-${MAX_REGIONS} regions`, 'TURN_CONFIGURATION_INVALID');
  }
  const production = env.NODE_ENV === 'production';
  const seen = new Set();
  const regions = decoded.map((entry, index) => {
    const id = String(entry?.id || '').trim().toLowerCase();
    if (!REGION_ID_PATTERN.test(id) || seen.has(id)) {
      throw serviceError(500, 'TURN region IDs must be unique safe identifiers', 'TURN_CONFIGURATION_INVALID');
    }
    seen.add(id);
    const turnUrls = parseStringList(entry.turnUrls, `TURN region ${id} turnUrls`)
      .map(value => normalizeIceUrl(value, { production }));
    if (turnUrls.some(item => !['turn', 'turns'].includes(item.scheme))) {
      throw serviceError(500, `TURN region ${id} contains a non-TURN relay URL`, 'TURN_CONFIGURATION_INVALID');
    }
    const stunValues = entry.stunUrls === undefined ? [] : entry.stunUrls;
    if (!Array.isArray(stunValues) || stunValues.length > MAX_URLS_PER_REGION) {
      throw serviceError(500, `TURN region ${id} has invalid stunUrls`, 'TURN_CONFIGURATION_INVALID');
    }
    const stunUrls = stunValues.map(value => normalizeIceUrl(value, { production }));
    if (stunUrls.some(item => !['stun', 'stuns'].includes(item.scheme))) {
      throw serviceError(500, `TURN region ${id} contains a non-STUN URL`, 'TURN_CONFIGURATION_INVALID');
    }
    return {
      id,
      priority: boundedInteger(entry.priority, 100 - index, 0, 1000),
      turnUrls,
      stunUrls,
    };
  });
  return regions.sort((left, right) => right.priority - left.priority || left.id.localeCompare(right.id));
};

const getStaticAuthSecret = () => {
  const value = String(process.env.TURN_STATIC_AUTH_SECRET || '');
  if (value.length < 32) {
    throw serviceError(503, 'TURN credential signing is not configured', 'TURN_NOT_CONFIGURED');
  }
  return value;
};

const selectTurnRegion = (regions, requestedRegion) => {
  const requested = String(requestedRegion || '').trim().toLowerCase();
  if (!requested) return regions[0];
  const region = regions.find(item => item.id === requested);
  if (!region) {
    throw serviceError(400, 'Unsupported TURN region', 'TURN_REGION_UNSUPPORTED');
  }
  return region;
};

const pseudonymousTurnAccount = (userId, secret) => crypto
  .createHmac('sha256', secret)
  .update(`turn-account:${String(userId)}`)
  .digest('hex')
  .slice(0, 24);

const consumeCredentialQuota = async userId => {
  const quotaSecret = process.env.DEVICE_ID_HASH_SECRET || process.env.JWT_SECRET;
  if (!quotaSecret || quotaSecret.length < 32) {
    throw serviceError(503, 'TURN quota identity is not configured', 'TURN_NOT_CONFIGURED');
  }
  const keySuffix = crypto
    .createHmac('sha256', quotaSecret)
    .update(`turn-quota:${String(userId)}`)
    .digest('hex');
  const quota = await incrementCacheCounter(`turn:credential-quota:${keySuffix}`, 60);
  if (process.env.NODE_ENV === 'production' && !quota.distributed) {
    throw serviceError(
      503,
      'Distributed TURN credential quota is unavailable',
      'TURN_QUOTA_UNAVAILABLE'
    );
  }
  const limit = issueLimitPerMinute();
  if (quota.count > limit) {
    throw serviceError(
      429,
      'TURN credential request limit exceeded',
      'TURN_CREDENTIAL_RATE_LIMITED',
      { retryAfterSeconds: quota.ttlSeconds }
    );
  }
  return { ...quota, limit };
};

const issueTurnCredentials = async ({ userId, requestedRegion = '' }) => {
  if (!relayEnabled()) {
    throw serviceError(404, 'Production call relay is not enabled', 'FEATURE_DISABLED');
  }
  if (!userId) throw serviceError(401, 'Authentication required', 'AUTH_REQUIRED');
  const regions = loadTurnRegions();
  const region = selectTurnRegion(regions, requestedRegion);
  const secret = getStaticAuthSecret();
  const quota = await consumeCredentialQuota(userId);
  const ttlSeconds = credentialTtlSeconds();
  const expiresAtUnix = Math.floor(Date.now() / 1000) + ttlSeconds;
  const account = pseudonymousTurnAccount(userId, secret);
  const username = `${expiresAtUnix}:${account}`;
  const credential = crypto
    .createHmac('sha1', secret)
    .update(username)
    .digest('base64');

  return {
    region: region.id,
    expiresAt: new Date(expiresAtUnix * 1000).toISOString(),
    iceTransportPolicy: process.env.TURN_FORCE_RELAY === 'true' ? 'relay' : 'all',
    iceServers: [
      ...(region.stunUrls.length
        ? [{ urls: region.stunUrls.map(item => item.url) }]
        : []),
      {
        urls: region.turnUrls.map(item => item.url),
        username,
        credential,
      },
    ],
    quota: {
      limitPerMinute: quota.limit,
      remaining: Math.max(0, quota.limit - quota.count),
      distributed: quota.distributed,
    },
  };
};

const getTurnConfigurationStatus = () => {
  if (!relayEnabled()) {
    return { enabled: false, configured: false, regions: [] };
  }
  const regions = loadTurnRegions();
  getStaticAuthSecret();
  return {
    enabled: true,
    configured: true,
    forceRelay: process.env.TURN_FORCE_RELAY === 'true',
    credentialTtlSeconds: credentialTtlSeconds(),
    issueLimitPerMinute: issueLimitPerMinute(),
    redisQuotaRequired: process.env.NODE_ENV === 'production',
    regions: regions.map(region => ({
      id: region.id,
      priority: region.priority,
      stunUrlCount: region.stunUrls.length,
      turnUrlCount: region.turnUrls.length,
      relaySchemes: [...new Set(region.turnUrls.map(item => item.scheme))],
      relayTransports: [...new Set(region.turnUrls.map(item => item.transport || 'default'))],
    })),
    evidence: {
      configurationValidated: true,
      relayAllocationTested: false,
      note: 'A real relay-only WebRTC/TURN allocation probe is still required.',
    },
  };
};

module.exports = {
  getTurnConfigurationStatus,
  issueTurnCredentials,
  loadTurnRegions,
  normalizeIceUrl,
  relayEnabled,
  selectTurnRegion,
};
