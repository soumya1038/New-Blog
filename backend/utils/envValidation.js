const path = require('path');

const PLACEHOLDER_PATTERNS = [
  /^your[_-]/i,
  /^change[_-]?me/i,
  /^changeme/i,
  /^example$/i,
  /^test[_-]/i,
  /^dev[_-]/i,
  /connection[_-]?string/i,
  /min[_-]?32[_-]?chars/i,
];

const MIN_SECRET_LENGTH = 32;
const BACKEND_ROOT = path.resolve(__dirname, '..');

const CORE_REQUIRED = [
  'PORT',
  'MONGODB_URI',
  'JWT_SECRET',
  'JWT_EXPIRE',
  'ENCRYPTION_KEY',
];

const DEDICATED_SECRET_KEYS = [
  'API_KEY_HASH_SECRET',
  'VERIFICATION_CODE_PEPPER',
  'TWO_FACTOR_SECRET',
  'TEMPORARY_STATE_SECRET',
  'CONTENT_VIEW_HASH_SECRET',
];

const PRODUCTION_REQUIRED = [
  ...DEDICATED_SECRET_KEYS,
  'FRONTEND_URL',
  'PUBLIC_SITE_URL',
  'BACKEND_PUBLIC_URL',
  'BREVO_API_KEY',
  'BREVO_FROM_EMAIL',
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
  'LIVEKIT_API_KEY',
  'LIVEKIT_API_SECRET',
  'LIVEKIT_WS_URL',
  'RAZORPAY_KEY_ID',
  'RAZORPAY_KEY_SECRET',
  'RAZORPAY_WEBHOOK_SECRET',
];

const SECRET_KEYS = [
  'JWT_SECRET',
  'ENCRYPTION_KEY',
  ...DEDICATED_SECRET_KEYS,
  'TURN_STATIC_AUTH_SECRET',
  'RAZORPAY_WEBHOOK_SECRET',
  'WEB_PUSH_VAPID_PRIVATE_KEY',
  'CHAT_SEARCH_HMAC_SECRET',
  'CHAT_GROUP_POLICY_HMAC_SECRET',
  'CHAT_GROUP_CALL_RECORDING_S3_SECRET_KEY',
  'CHAT_GROUP_CALL_RECORDING_S3_SESSION_TOKEN',
  'CHAT_LIVE_STREAM_HLS_S3_SECRET_KEY',
  'CHAT_LIVE_STREAM_HLS_S3_SESSION_TOKEN',
  'CHAT_LIVE_STREAM_HLS_CDN_SIGNING_SECRET',
  'CHAT_BOT_TOKEN_PEPPER',
  'CHAT_ROLLOUT_HASH_SECRET',
  'CHAT_OPERATIONAL_EXPORT_BEARER_TOKEN',
];

const getValue = (env, key) => String(env[key] || '').trim();

const isPlaceholderValue = (value) =>
  PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(String(value || '').trim()));

const isPositivePort = (value) => {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port <= 65535;
};

const isHttpUrl = (value) => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch (error) {
    return false;
  }
};

const parseUrl = (value) => {
  try {
    return new URL(value);
  } catch (error) {
    return null;
  }
};

const isLocalHost = (hostname = '') =>
  ['localhost', '127.0.0.1', '0.0.0.0', '::1'].includes(String(hostname || '').toLowerCase());

const isWebSocketUrl = (value) => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'ws:' || parsed.protocol === 'wss:';
  } catch (error) {
    return false;
  }
};

const isMongoUrl = (value) => {
  const parsed = parseUrl(value);
  return parsed && ['mongodb:', 'mongodb+srv:'].includes(parsed.protocol);
};

const isRedisUrl = (value) => {
  const parsed = parseUrl(value);
  return parsed && ['redis:', 'rediss:'].includes(parsed.protocol);
};

const BYTE_SIZE_UNITS = {
  b: 1,
  kb: 1024,
  k: 1024,
  mb: 1024 * 1024,
  m: 1024 * 1024,
};
const BACKGROUND_REMOVAL_PROVIDERS = new Set(['removebg', 'service']);

const parseInteger = (value) => {
  const raw = String(value || '').trim();
  if (!/^\d+$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) ? parsed : null;
};

const parseNumber = (value) => {
  const raw = String(value || '').trim();
  if (!/^\d+(?:\.\d+)?$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
};

const parseByteSize = (value) => {
  const raw = String(value || '').trim().toLowerCase();
  const match = raw.match(/^(\d+(?:\.\d+)?)\s*(b|kb|k|mb|m)$/);
  if (!match) return null;
  const amount = Number(match[1]);
  const multiplier = BYTE_SIZE_UNITS[match[2]];
  if (!Number.isFinite(amount) || amount <= 0 || !multiplier) return null;
  return Math.ceil(amount * multiplier);
};

const splitEnvList = (value = '') =>
  String(value || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

const resolveRuntimePath = (value = '') =>
  path.resolve(BACKEND_ROOT, String(value || '').trim());

const isSameOrChildPath = (candidatePath, parentPath) => {
  const relative = path.relative(parentPath, candidatePath);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

const isAllowedCorsProtocol = (protocol = '') =>
  ['http:', 'https:', 'capacitor:'].includes(protocol);

const CSP_EXTENSION_KEYS = [
  'CSP_CONNECT_SRC',
  'CSP_SCRIPT_SRC',
  'CSP_STYLE_SRC',
  'CSP_IMG_SRC',
  'CSP_MEDIA_SRC',
  'CSP_FRAME_SRC',
  'CSP_FONT_SRC',
];

const CSP_SAFE_KEYWORDS = new Set(["'self'", "'none'", "'strict-dynamic'", "'report-sample'"]);
const CSP_UNSAFE_KEYWORDS = new Set([
  '*',
  "'unsafe-inline'",
  "'unsafe-eval'",
  "'unsafe-hashes'",
  "'wasm-unsafe-eval'",
]);
const CSP_HASH_SOURCE_PATTERN = /^'(?:sha256|sha384|sha512)-[A-Za-z0-9+/]+={0,2}'$/;

const getProductionCspSourceError = (key, source) => {
  const normalized = String(source || '').trim();
  if (!normalized) return null;

  if (normalized.includes('*')) {
    return 'must not use wildcard sources in production';
  }
  if (CSP_UNSAFE_KEYWORDS.has(normalized)) {
    return `must not use ${normalized} in production`;
  }
  if (CSP_SAFE_KEYWORDS.has(normalized) || CSP_HASH_SOURCE_PATTERN.test(normalized)) {
    return null;
  }
  if (/^(?:http|ws|data|blob):$/i.test(normalized)) {
    return 'must not use broad or plaintext scheme sources in production';
  }

  const parsed = parseUrl(normalized);
  if (!parsed) {
    return 'must be a valid CSP source';
  }
  if (parsed.username || parsed.password) {
    return 'must not include credentials';
  }
  if (isLocalHost(parsed.hostname)) {
    return 'must not point to localhost in production';
  }
  if (parsed.protocol === 'https:') {
    return null;
  }
  if (key === 'CSP_CONNECT_SRC' && parsed.protocol === 'wss:') {
    return null;
  }

  return key === 'CSP_CONNECT_SRC'
    ? 'must use https:// or wss:// in production'
    : 'must use https:// in production';
};

const PRIVATE_UPLOAD_TEMP_DIR_RULES = [
  ['DIGITAL_UPLOAD_TEMP_DIR', 'tmp/digital-temp'],
  ['CHAT_FILE_UPLOAD_TEMP_DIR', 'tmp/chat-files'],
  ['VOICE_UPLOAD_TEMP_DIR', 'tmp/voice'],
  ['STATUS_MEDIA_UPLOAD_TEMP_DIR', 'tmp/status-media'],
];

const SIZE_RULES = [
  ['REQUEST_JSON_LIMIT', 1, 2 * 1024 * 1024],
  ['REQUEST_URLENCODED_LIMIT', 1, 1024 * 1024],
  ['WEBHOOK_RAW_BODY_LIMIT', 1, 1024 * 1024],
];

const INTEGER_RULES = [
  ['REQUEST_URLENCODED_PARAMETER_LIMIT', 1, 5000],
  ['DIGITAL_FILE_UPLOAD_MAX_MB', 1, 1024],
  ['DIGITAL_FILE_UPLOAD_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['DIGITAL_FILE_UPLOAD_RATE_LIMIT_MAX', 1, 1000],
  ['CHAT_FILE_UPLOAD_MAX_MB', 1, 100],
  ['CHAT_FILE_UPLOAD_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['CHAT_FILE_UPLOAD_RATE_LIMIT_MAX', 1, 1000],
  ['MEDIA_UPLOAD_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['MEDIA_UPLOAD_RATE_LIMIT_MAX', 1, 1000],
  ['VOICE_UPLOAD_MAX_MB', 1, 50],
  ['WHISPER_UPLOAD_MAX_MB', 1, 50],
  ['STATUS_MEDIA_UPLOAD_MAX_MB', 1, 50],
  ['STATUS_MEDIA_URL_TTL_SECONDS', 60, 60 * 60],
  ['STATUS_MEDIA_ACCESS_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['STATUS_MEDIA_ACCESS_RATE_LIMIT_MAX', 1, 5000],
  ['MAX_ORDER_ITEM_QTY', 1, 1000],
  ['ENCRYPTION_MIGRATION_BATCH_LIMIT', 1, 2000],
  ['MAX_PAYMENT_ITEMS', 1, 500],
  ['MAX_PENDING_PAYMENT_ORDERS_PER_USER', 1, 20],
  ['PAYMENT_RESERVATION_TTL_MINUTES', 5, 24 * 60],
  ['PAYMENT_EXPIRY_BATCH_LIMIT', 1, 500],
  ['PAYMENT_EXPIRY_INTERVAL_MS', 10000, 60 * 60 * 1000],
  ['PAYMENT_EXPIRY_LOCK_MS', 30000, 60 * 60 * 1000],
  ['AUTHORIZED_PAYMENT_GRACE_MINUTES', 5, 24 * 60],
  ['IDEMPOTENCY_EVENT_RETENTION_DAYS', 30, 3650],
  ['MAX_CART_ITEM_QTY', 1, 1000],
  ['MAX_ORDER_PAGE_LIMIT', 1, 500],
  ['ORDER_QUERY_MAX_TIME_MS', 100, 30000],
  ['ORDER_AUTO_COMPLETE_DAYS', 1, 365],
  ['ORDER_AUTO_COMPLETE_BATCH_LIMIT', 1, 1000],
  ['EARNING_RELEASE_BATCH_LIMIT', 1, 5000],
  ['MAX_EARNINGS_PAGE_LIMIT', 1, 500],
  ['MAX_ADMIN_PAYOUT_PAGE_LIMIT', 1, 500],
  ['MAX_PAYOUT_EARNING_BATCH', 1, 5000],
  ['EARNINGS_QUERY_MAX_TIME_MS', 100, 30000],
  ['MAX_RESTOCK_QTY', 1, 100000],
  ['COUPON_CODE_MAX_LENGTH', 3, 80],
  ['COUPON_VALIDATE_MAX_ITEMS', 1, 500],
  ['COUPON_QUERY_MAX_TIME_MS', 100, 30000],
  ['SELLER_PRODUCT_MAX_LIMIT', 1, 500],
  ['SELLER_PRODUCT_MAX_PAGE', 1, 10000],
  ['MARKETPLACE_PRODUCT_MAX_PAGE', 1, 10000],
  ['MARKETPLACE_SEARCH_MAX_PAGE', 1, 1000],
  ['MARKETPLACE_SEARCH_MAX_LENGTH', 1, 500],
  ['MARKETPLACE_FILTER_VALUE_MAX_LENGTH', 1, 200],
  ['MARKETPLACE_CATEGORY_FILTER_MAX', 1, 100],
  ['MARKETPLACE_SEARCH_FETCH_MAX', 1, 1000],
  ['MARKETPLACE_QUERY_MAX_TIME_MS', 100, 30000],
  ['MAX_WISHLIST_ITEMS', 1, 5000],
  ['REVIEW_TITLE_MAX_LENGTH', 1, 500],
  ['REVIEW_BODY_MAX_LENGTH', 1, 5000],
  ['REVIEW_REPLY_MAX_LENGTH', 1, 5000],
  ['MAX_STORE_FEATURED_PRODUCTS', 1, 100],
  ['MAX_SELLER_APP_PAGE_LIMIT', 1, 500],
  ['STORE_QUERY_MAX_TIME_MS', 100, 30000],
  ['SELLER_QUERY_MAX_TIME_MS', 100, 30000],
  ['DIGITAL_MAX_DOWNLOADS', 1, 10000],
  ['ADMIN_LIST_DEFAULT_LIMIT', 1, 500],
  ['ADMIN_LIST_MAX_LIMIT', 1, 500],
  ['ADMIN_LIST_MAX_PAGE', 1, 10000],
  ['ADMIN_STATS_MAX_DAYS', 1, 365],
  ['ADMIN_QUERY_MAX_TIME_MS', 100, 30000],
  ['ADMIN_SUSPENSION_MAX_DAYS', 1, 36500],
  ['ADMIN_NOTICE_REASON_MAX_LENGTH', 50, 5000],
  ['ADMIN_PRE_DELETION_NOTICE_MAX_DAYS', 1, 3650],
  ['DRAFT_LIST_MAX_LIMIT', 1, 500],
  ['DRAFT_QUERY_MAX_TIME_MS', 100, 30000],
  ['TEMPLATE_PRESET_QUERY_MAX_TIME_MS', 100, 30000],
  ['PRICE_CHANGE_QUERY_MAX_TIME_MS', 100, 30000],
  ['MESSAGE_LIST_MAX_LIMIT', 1, 500],
  ['CONVERSATION_LIST_MAX_LIMIT', 1, 500],
  ['MESSAGE_CLEAR_DELETE_BATCH_LIMIT', 1, 1000],
  ['MESSAGE_QUERY_MAX_TIME_MS', 100, 30000],
  ['MESSAGE_TEXT_MAX_LENGTH', 1, 20000],
  ['MESSAGE_FILE_CAPTION_MAX_LENGTH', 1, 10000],
  ['MESSAGE_FILE_NAME_MAX_LENGTH', 1, 512],
  ['MESSAGE_MEDIA_URL_TTL_SECONDS', 60, 60 * 60],
  ['MESSAGE_MEDIA_ACCESS_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['MESSAGE_MEDIA_ACCESS_RATE_LIMIT_MAX', 1, 5000],
  ['SOCKET_PENDING_DELIVERY_BATCH_LIMIT', 1, 1000],
  ['SOCKET_MARK_READ_BATCH_LIMIT', 1, 1000],
  ['SOCKET_QUERY_MAX_TIME_MS', 100, 30000],
  ['SOCKET_ROOM_NAME_MAX_LENGTH', 1, 512],
  ['SOCKET_ROUTE_MAX_LENGTH', 1, 512],
  ['SOCKET_CALL_SDP_MAX_LENGTH', 1, 262144],
  ['SOCKET_CALL_CANDIDATE_MAX_LENGTH', 1, 16384],
  ['SOCKET_CALL_MID_MAX_LENGTH', 1, 256],
  ['SOCKET_CALL_INITIATE_MAX_AGE_SECONDS', 1, 3600],
  ['SOCKET_DIRECT_CALL_SESSION_TTL_SECONDS', 60, 24 * 60 * 60],
  ['SOCKET_DIRECT_CALL_SESSION_MAX_ENTRIES', 100, 100000],
  ['CALL_QUERY_MAX_TIME_MS', 100, 30000],
  ['TURN_CREDENTIAL_TTL_SECONDS', 60, 3600],
  ['TURN_CREDENTIAL_ISSUE_LIMIT_PER_MINUTE', 1, 120],
  ['CHAT_DIRECT_CALL_RING_TIMEOUT_SECONDS', 5, 120],
  ['CHAT_DIRECT_CALL_ACTIVE_LEASE_SECONDS', 60, 24 * 60 * 60],
  ['CHAT_DIRECT_CALL_RETENTION_REVIEW_DAYS', 1, 3650],
  ['CHAT_DIRECT_CALL_EXPIRY_BATCH_SIZE', 1, 500],
  ['CHAT_DIRECT_CALL_REPORT_RETENTION_REVIEW_DAYS', 1, 3650],
  ['CHAT_DIRECT_CALL_DIAGNOSTIC_RETENTION_REVIEW_DAYS', 1, 3650],
  ['CHAT_DIRECT_CALL_DIAGNOSTIC_MIN_AGGREGATE_SAMPLES', 2, 100],
  ['CHAT_DIRECT_CALL_INITIATION_LIMIT_PER_MINUTE', 1, 120],
  ['CHAT_DIRECT_CALL_INITIATION_LIMIT_PER_DAY', 1, 1000],
  ['CHAT_DIRECT_CALL_PEER_INITIATION_LIMIT_PER_HOUR', 1, 120],
  ['CHAT_GROUP_CALL_MAX_PARTICIPANTS', 2, 10000],
  ['CHAT_GROUP_CALL_GRANT_TTL_SECONDS', 60, 3600],
  ['CHAT_GROUP_CALL_RETENTION_REVIEW_DAYS', 1, 3650],
  ['CHAT_GROUP_CALL_PROVIDER_COMMAND_INTERVAL_MS', 250, 60000],
  ['CHAT_GROUP_CALL_PROVIDER_COMMAND_LEASE_MS', 5000, 300000],
  ['CHAT_GROUP_CALL_PROVIDER_COMMAND_BATCH_SIZE', 1, 500],
  ['CHAT_GROUP_CALL_PROVIDER_COMMAND_MAX_ATTEMPTS', 1, 50],
  ['CHAT_GROUP_CALL_RECONCILIATION_INTERVAL_MS', 5000, 3600000],
  ['CHAT_GROUP_CALL_RECONCILIATION_LEASE_MS', 30000, 3600000],
  ['CHAT_GROUP_CALL_RECONCILIATION_ROOM_LIMIT', 1, 1000],
  ['CHAT_GROUP_CALL_RECONCILIATION_PARTICIPANT_LIMIT', 2, 10000],
  ['CHAT_GROUP_CALL_RECONCILIATION_REPAIR_LIMIT', 1, 5000],
  ['CHAT_GROUP_CALL_RECONCILIATION_MISSING_ROOM_GRACE_SECONDS', 10, 3600],
  ['CHAT_GROUP_CALL_RECONCILIATION_JOINING_GRACE_SECONDS', 10, 3600],
  ['CHAT_GROUP_CALL_RECORDING_CONSENT_WINDOW_SECONDS', 30, 3600],
  ['CHAT_GROUP_CALL_RECORDING_MAX_PARTICIPANTS', 1, 1000],
  ['CHAT_GROUP_CALL_RECORDING_WORKER_INTERVAL_MS', 1000, 60000],
  ['CHAT_GROUP_CALL_RECORDING_WORKER_LEASE_MS', 5000, 300000],
  ['CHAT_GROUP_CALL_RECORDING_WORKER_BATCH_SIZE', 1, 100],
  ['CHAT_GROUP_CALL_RECORDING_WORKER_MAX_ATTEMPTS', 1, 50],
  ['CHAT_GROUP_CALL_RECORDING_URL_TTL_SECONDS', 60, 900],
  ['CHAT_GROUP_CALL_RECORDING_RETENTION_REVIEW_DAYS', 1, 3650],
  ['CHAT_GROUP_CALL_RECORDING_STORAGE_TIMEOUT_MS', 1000, 60000],
  ['CHAT_LIVE_STREAM_SFU_MAX_PUBLISHERS', 1, 100],
  ['CHAT_LIVE_STREAM_SFU_MAX_VIEWERS', 1, 10000],
  ['CHAT_LIVE_STREAM_SFU_VERIFIED_VIEWER_CAPACITY', 0, 10000],
  ['CHAT_LIVE_STREAM_HLS_MAX_PUBLISHERS', 1, 100],
  ['CHAT_LIVE_STREAM_HLS_VERIFIED_VIEWER_CAPACITY', 0, 500000],
  ['CHAT_LIVE_STREAM_MAX_DEVICES_PER_USER', 1, 10],
  ['CHAT_LIVE_STREAM_MAX_SCHEDULED_PER_CHANNEL', 1, 500],
  ['CHAT_LIVE_STREAM_GRANT_TTL_SECONDS', 60, 3600],
  ['CHAT_LIVE_STREAM_JOIN_RESERVATION_SECONDS', 60, 3600],
  ['CHAT_LIVE_STREAM_RETENTION_REVIEW_DAYS', 1, 3650],
  ['CHAT_LIVE_STREAM_PROVIDER_COMMAND_INTERVAL_MS', 250, 60000],
  ['CHAT_LIVE_STREAM_PROVIDER_COMMAND_LEASE_MS', 5000, 300000],
  ['CHAT_LIVE_STREAM_PROVIDER_COMMAND_BATCH_SIZE', 1, 500],
  ['CHAT_LIVE_STREAM_PROVIDER_COMMAND_MAX_ATTEMPTS', 1, 50],
  ['CHAT_LIVE_STREAM_HLS_WORKER_INTERVAL_MS', 1000, 60000],
  ['CHAT_LIVE_STREAM_HLS_WORKER_LEASE_MS', 5000, 300000],
  ['CHAT_LIVE_STREAM_HLS_WORKER_BATCH_SIZE', 1, 100],
  ['CHAT_LIVE_STREAM_HLS_WORKER_MAX_ATTEMPTS', 1, 50],
  ['CHAT_LIVE_STREAM_HLS_SEGMENT_SECONDS', 2, 10],
  ['CHAT_LIVE_STREAM_HLS_MANIFEST_TOKEN_TTL_SECONDS', 30, 300],
  ['CHAT_BOT_RETENTION_REVIEW_DAYS', 1, 3650],
  ['CHAT_BOT_MAX_OWNED_BOTS', 1, 500],
  ['CHAT_BOT_MAX_TEAM_MEMBERS', 1, 500],
  ['CHAT_BOT_MAX_ACTIVE_TOKENS', 1, 100],
  ['CHAT_BOT_TOKEN_MAX_TTL_DAYS', 1, 3650],
  ['CHAT_BOT_DEFAULT_REQUESTS_PER_MINUTE', 1, 10000],
  ['CHAT_BOT_DEFAULT_UPDATES_PER_MINUTE', 1, 10000],
  ['CHAT_BOT_DEFAULT_MESSAGES_PER_MINUTE', 1, 10000],
  ['CHAT_BOT_UPDATE_MAX_BYTES', 1024, 1024 * 1024],
  ['CHAT_BOT_WEBHOOK_TIMEOUT_MS', 1000, 30000],
  ['CHAT_BOT_WEBHOOK_MAX_RESPONSE_BYTES', 1024, 65536],
  ['CHAT_BOT_WEBHOOK_WORKER_INTERVAL_MS', 250, 60000],
  ['CHAT_BOT_WEBHOOK_WORKER_LEASE_MS', 5000, 300000],
  ['CHAT_BOT_WEBHOOK_WORKER_BATCH_SIZE', 1, 100],
  ['CHAT_BOT_WEBHOOK_MAX_ATTEMPTS', 1, 50],
  ['CHAT_BOT_MAX_INSTALLATIONS_PER_CONVERSATION', 1, 200],
  ['CHAT_GROUP_CALL_INVITATION_BATCH_LIMIT', 1, 500],
  ['CHAT_GROUP_CALL_REMINDER_LEAD_MINUTES', 1, 1440],
  ['CHAT_GROUP_CALL_REMINDER_INTERVAL_MS', 1000, 60000],
  ['CHAT_GROUP_CALL_REMINDER_LEASE_MS', 5000, 300000],
  ['CHAT_GROUP_CALL_REMINDER_BATCH_SIZE', 1, 500],
  ['CHAT_GROUP_CALL_REMINDER_MAX_ATTEMPTS', 1, 50],
  ['NOTIFICATION_LIST_DEFAULT_LIMIT', 1, 500],
  ['NOTIFICATION_LIST_MAX_LIMIT', 1, 500],
  ['NOTIFICATION_LIST_MAX_PAGE', 1, 10000],
  ['NOTIFICATION_RETENTION_HOURS', 1, 24 * 90],
  ['NOTIFICATION_CLEANUP_BATCH_LIMIT', 1, 5000],
  ['NOTIFICATION_QUERY_MAX_TIME_MS', 100, 30000],
  ['SOCIAL_RELATIONSHIP_QUERY_MAX_TIME_MS', 100, 30000],
  ['TRACK_ACTIVITY_UPDATE_INTERVAL_SECONDS', 1, 60 * 60],
  ['TRACK_ACTIVITY_CACHE_MAX_USERS', 1, 250000],
  ['TRACK_ACTIVITY_QUERY_MAX_TIME_MS', 100, 30000],
  ['REMOVE_BG_TIMEOUT_MS', 1000, 60000],
  ['BG_REMOVER_TIMEOUT_MS', 1000, 60000],
  ['BG_REMOVER_WARMUP_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['BG_REMOVER_WARMUP_RATE_LIMIT_MAX', 1, 1000],
  ['GROUP_MAX_MEMBERS', 2, 1000],
  ['GROUP_MEMBER_ADD_MAX', 1, 500],
  ['CHAT_CHANNEL_MAX_SUBSCRIBERS', 2, 50000000],
  ['CHAT_CHANNEL_MAX_ADMINISTRATORS', 1, 1000],
  ['GROUP_CALL_HISTORY_MAX_LIMIT', 1, 500],
  ['COMMENT_MAX_THREAD_DEPTH', 1, 100],
  ['COMMENT_DESCENDANT_DELETE_MAX', 1, 50000],
  ['COMMENT_QUERY_MAX_TIME_MS', 100, 30000],
  ['SCHEDULED_PUBLISH_BATCH_LIMIT', 1, 500],
  ['SCHEDULED_PUBLISH_QUERY_MAX_TIME_MS', 100, 30000],
  ['MESSAGE_MEDIA_CLEANUP_BATCH_LIMIT', 1, 1000],
  ['MESSAGE_MEDIA_MIGRATION_BATCH_LIMIT', 1, 1000],
  ['MESSAGE_RETENTION_DAYS', 1, 3650],
  ['MESSAGE_CLEANUP_MAX_BATCHES', 1, 100],
  ['MESSAGE_CLEANUP_LOCK_MS', 1000, 24 * 60 * 60 * 1000],
  ['MESSAGE_CLEANUP_QUERY_MAX_TIME_MS', 100, 30000],
  ['STATUS_CLEANUP_USER_BATCH_LIMIT', 1, 1000],
  ['STATUS_CLEANUP_LOCK_MS', 1000, 24 * 60 * 60 * 1000],
  ['STATUS_CLEANUP_QUERY_MAX_TIME_MS', 100, 30000],
  ['CLOUDINARY_CLEANUP_CONCURRENCY', 1, 50],
  ['ACCOUNT_CLEANUP_MEDIA_CONCURRENCY', 1, 50],
  ['ACCOUNT_CLEANUP_CHUNK_SIZE', 1, 5000],
  ['ACCOUNT_CLEANUP_DB_CONCURRENCY', 1, 50],
  ['ACCOUNT_CLEANUP_QUERY_MAX_TIME_MS', 100, 30000],
  ['DB_STORAGE_ALERT_LIMIT_MB', 1, 10 * 1024 * 1024],
  ['DB_MONITOR_MAX_COLLECTIONS', 1, 10000],
  ['DB_MONITOR_QUERY_MAX_TIME_MS', 100, 30000],
  ['CONTENT_VIEWED_BY_MAX_ENTRIES', 1, 100000],
  ['CONTENT_VIEW_QUERY_MAX_TIME_MS', 100, 30000],
  ['BLOG_QUERY_MAX_TIME_MS', 100, 30000],
  ['ARTICLE_QUERY_MAX_TIME_MS', 100, 30000],
  ['SHORT_QUERY_MAX_TIME_MS', 100, 30000],
  ['CONTENT_VIEW_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['CONTENT_VIEW_RATE_LIMIT_MAX', 1, 5000],
  ['AUTH_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['AUTH_RATE_LIMIT_MAX', 1, 1000],
  ['AUTH_USER_QUERY_MAX_TIME_MS', 100, 30000],
  ['AUTH_BEARER_TOKEN_MAX_LENGTH', 128, 8192],
  ['AUTH_REGISTRATION_CODE_SEND_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['AUTH_REGISTRATION_CODE_SEND_RATE_LIMIT_MAX', 1, 1000],
  ['AUTH_PASSWORD_RESET_SEND_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['AUTH_PASSWORD_RESET_SEND_RATE_LIMIT_MAX', 1, 1000],
  ['AUTH_CODE_VERIFY_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['AUTH_CODE_VERIFY_RATE_LIMIT_MAX', 1, 1000],
  ['AUTH_PROTECTED_PASSWORD_CHANGE_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['AUTH_PROTECTED_PASSWORD_CHANGE_RATE_LIMIT_MAX', 1, 1000],
  ['TWO_FACTOR_SETUP_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['TWO_FACTOR_SETUP_RATE_LIMIT_MAX', 1, 1000],
  ['TWO_FACTOR_CHALLENGE_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['TWO_FACTOR_CHALLENGE_RATE_LIMIT_MAX', 1, 1000],
  ['TWO_FACTOR_VERIFY_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['TWO_FACTOR_VERIFY_RATE_LIMIT_MAX', 1, 1000],
  ['API_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['API_RATE_LIMIT_MAX', 1, 10000],
  ['EXTERNAL_API_QUERY_MAX_TIME_MS', 100, 30000],
  ['EXTERNAL_API_WRITE_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['EXTERNAL_API_WRITE_RATE_LIMIT_MAX', 1, 1000],
  ['API_KEY_AUTH_QUERY_MAX_TIME_MS', 100, 30000],
  ['API_KEY_AUTH_MAX_LENGTH', 32, 512],
  ['AI_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['AI_RATE_LIMIT_MAX', 1, 1000],
  ['CHATBOT_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['CHATBOT_RATE_LIMIT_MAX', 1, 5000],
  ['ZOHO_OAUTH_SETUP_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['ZOHO_OAUTH_SETUP_RATE_LIMIT_MAX', 1, 1000],
  ['WIDGET_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['WIDGET_RATE_LIMIT_MAX', 1, 5000],
  ['MARKETPLACE_EXTERNAL_CLICK_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['MARKETPLACE_EXTERNAL_CLICK_RATE_LIMIT_MAX', 1, 5000],
  ['SUPPORT_SUBMIT_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['SUPPORT_SUBMIT_RATE_LIMIT_MAX', 1, 1000],
  ['SUPPORT_QUERY_MAX_TIME_MS', 100, 30000],
  ['MAX_SUPPORT_PAGE_LIMIT', 1, 500],
  ['MAX_SUPPORT_PAGE', 1, 10000],
  ['PAYMENT_ACTION_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['PAYMENT_ACTION_RATE_LIMIT_MAX', 1, 1000],
  ['PAYMENT_WEBHOOK_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['PAYMENT_WEBHOOK_RATE_LIMIT_MAX', 1, 5000],
  ['PAYOUT_REQUEST_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['PAYOUT_REQUEST_RATE_LIMIT_MAX', 1, 1000],
  ['COUPON_VALIDATE_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['COUPON_VALIDATE_RATE_LIMIT_MAX', 1, 5000],
  ['COMMENT_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['COMMENT_RATE_LIMIT_MAX', 1, 1000],
  ['COMMENT_DUPLICATE_CACHE_MAX_ENTRIES', 100, 100000],
  ['GUEST_SESSION_ID_MAX_LENGTH', 32, 512],
  ['GUEST_PATH_MAX_LENGTH', 20, 1000],
  ['GUEST_USER_AGENT_MAX_LENGTH', 50, 1000],
  ['GUEST_MAX_PAGES_PER_SESSION', 1, 1000],
  ['GUEST_MAX_PAGE_DURATION_SECONDS', 1, 24 * 60 * 60],
  ['GUEST_TRACKING_QUERY_MAX_TIME_MS', 100, 30000],
  ['GUEST_CLEANUP_BATCH_LIMIT', 1, 1000],
  ['GUEST_CLEANUP_CONCURRENCY', 1, 50],
  ['CACHE_TTL_SECONDS', 1, 24 * 60 * 60],
  ['CACHE_MEMORY_MAX_ENTRIES', 100, 100000],
  ['CACHE_TTL_LIST_SECONDS', 1, 24 * 60 * 60],
  ['CACHE_TTL_DETAIL_SECONDS', 1, 24 * 60 * 60],
  ['CACHE_TTL_SEO_SECONDS', 1, 24 * 60 * 60],
  ['SEO_MAX_FEED_ITEMS', 1, 500],
  ['SEO_MAX_SITEMAP_ITEMS', 1, 5000],
  ['SEO_QUERY_MAX_TIME_MS', 100, 30000],
  ['SEO_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['SEO_RATE_LIMIT_MAX', 1, 10000],
  ['SEARCH_MAX_QUERY_LENGTH', 1, 500],
  ['SEARCH_MAX_LIMIT', 1, 500],
  ['SEARCH_MAX_PAGE', 1, 1000],
  ['SEARCH_QUERY_MAX_TIME_MS', 100, 30000],
  ['SEARCH_RATE_LIMIT_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['SEARCH_RATE_LIMIT_MAX', 1, 5000],
  ['QUEUE_JOB_BACKOFF_MS', 100, 60 * 60 * 1000],
  ['QUEUE_EMAIL_FAILED_JOB_RETENTION_SECONDS', 60, 24 * 60 * 60],
  ['QUEUE_EMAIL_FAILED_JOB_RETENTION_COUNT', 1, 5000],
  ['QUEUE_FALLBACK_JOB_DEDUPE_TTL_MS', 1000, 60 * 60 * 1000],
  ['QUEUE_FALLBACK_JOB_DEDUPE_MAX_ENTRIES', 100, 100000],
  ['QUEUE_REDIS_READY_TIMEOUT_MS', 1000, 60000],
  ['CHAT_REALTIME_REDIS_STARTUP_TIMEOUT_MS', 1000, 60000],
  ['QUEUE_SCHEDULER_COMMAND_TIMEOUT_MS', 1000, 60000],
  ['ALERT_MAX_MEMORY_MB', 1, 1048576],
  ['ALERT_MAX_AVG_RESPONSE_MS', 1, 300000],
  ['ALERT_MAX_P95_RESPONSE_MS', 1, 300000],
  ['ALERT_MAX_SLOW_REQUESTS', 1, 100000],
  ['ALERT_SLOW_REQUEST_MS', 1, 300000],
  ['ALERT_ACTIVE_USER_WINDOW_MS', 1000, 24 * 60 * 60 * 1000],
  ['ALERT_ROUTE_STATS_MAX_ENTRIES', 50, 10000],
  ['CHAT_OPERATIONAL_SAMPLE_LIMIT', 100, 10000],
  ['CHAT_OPERATIONAL_LOG_SLOW_MS', 100, 300000],
  ['CHAT_SOCKET_RECEIPT_ACK_TIMEOUT_MS', 500, 30000],
  ['CHAT_OPERATIONAL_BACKLOG_PROBE_INTERVAL_MS', 10000, 3600000],
  ['CHAT_OPERATIONAL_OUTBOX_BACKLOG_WARN', 1, 10000000],
  ['CHAT_OPERATIONAL_OUTBOX_OLDEST_WARN_MS', 1000, 86400000],
  ['CHAT_SYNC_EVIDENCE_MAX_RUN_MS', 10000, 3600000],
  ['CHAT_OPERATIONAL_EXPORT_INTERVAL_MS', 10000, 3600000],
  ['CHAT_OPERATIONAL_EXPORT_TIMEOUT_MS', 1000, 30000],
  ['CHAT_OPERATIONAL_ALERT_MIN_SAMPLES', 10, 10000],
  ['CHAT_ROLLOUT_PERCENT', 0, 100],
  ['BREVO_EMAIL_TIMEOUT_MS', 1000, 60000],
  ['BREVO_SMS_TIMEOUT_MS', 1000, 60000],
  ['OAUTH_PROVIDER_TIMEOUT_MS', 1000, 60000],
  ['RAZORPAY_PROVIDER_TIMEOUT_MS', 1000, 60000],
  ['LIVEKIT_PROVIDER_TIMEOUT_MS', 1000, 60000],
  ['WIDGET_PROVIDER_TIMEOUT_MS', 100, 30000],
  ['NEWS_WIDGET_CACHE_TTL_SECONDS', 30, 3600],
  ['WEATHER_WIDGET_CACHE_TTL_SECONDS', 30, 3600],
  ['CRICKET_WIDGET_CACHE_TTL_SECONDS', 30, 3600],
  ['AI_PROVIDER_TIMEOUT_MS', 100, 120000],
  ['AI_PROVIDER_MAX_RETRIES', 0, 5],
  ['MONGODB_MAX_POOL_SIZE', 1, 500],
  ['QUEUE_WORKER_MONGODB_MAX_POOL_SIZE', 1, 500],
  ['MONGODB_MIN_POOL_SIZE', 0, 100],
  ['MONGODB_MAX_IDLE_TIME_MS', 1000, 10 * 60 * 1000],
  ['MONGODB_WAIT_QUEUE_TIMEOUT_MS', 100, 60 * 1000],
  ['MONGODB_SERVER_SELECTION_TIMEOUT_MS', 1000, 60 * 1000],
  ['MONGODB_SOCKET_TIMEOUT_MS', 1000, 5 * 60 * 1000],
];

const NUMBER_RULES = [
  ['ALERT_MAX_ERROR_RATE_PERCENT', 0.1, 100],
];

const validateEnvironment = ({ profile = 'server', env = process.env } = {}) => {
  const errors = [];
  const warnings = [];
  const isProduction = env.NODE_ENV === 'production';
  const required = new Set(profile === 'worker' ? ['MONGODB_URI', 'JWT_SECRET', 'ENCRYPTION_KEY'] : CORE_REQUIRED);

  if (env.FINANCIAL_MONITOR_ENABLED !== undefined &&
      !['true', 'false'].includes(env.FINANCIAL_MONITOR_ENABLED)) {
    errors.push('FINANCIAL_MONITOR_ENABLED must be true or false');
  }
  if (env.FINANCIAL_MONITOR_ENABLED === 'true') {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(env.FINANCIAL_MONITOR_SCOPE || '')) {
      errors.push('FINANCIAL_MONITOR_SCOPE must identify the shared deployment');
    }
    if (!getValue(env, 'REDIS_URL') || env.QUEUE_ENABLED === 'false' ||
        env.QUEUE_START_WORKERS_IN_API !== 'false' || env.FINANCIAL_RECOVERY_ENABLED === 'false' ||
        env.OFFER_RECONCILIATION_ENABLED === 'false') {
      errors.push('Financial monitoring requires Redis, separate workers, recovery and reconciliation');
    }
  }

  if (isProduction) {
    PRODUCTION_REQUIRED.forEach((key) => required.add(key));
  }
  if (getValue(env, 'CHAT_PHASE2_SEARCH_ENABLED') === 'true') required.add('CHAT_SEARCH_HMAC_SECRET');
  if (getValue(env, 'CHAT_PHASE2_PUSH_ENABLED') === 'true') {
    const firebaseConfigured = Boolean(getValue(env, 'FIREBASE_PROJECT_ID'));
    const webPushConfigured = ['WEB_PUSH_VAPID_SUBJECT', 'WEB_PUSH_VAPID_PUBLIC_KEY', 'WEB_PUSH_VAPID_PRIVATE_KEY'].every(key => getValue(env, key));
    if (!firebaseConfigured && !webPushConfigured) errors.push('CHAT_PHASE2_PUSH_ENABLED requires FIREBASE_PROJECT_ID or a complete Web Push VAPID configuration');
  }
  if (getValue(env, 'CHAT_PHASE2_MEDIA_PIPELINE_ENABLED') === 'true') {
    ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET', 'CLAMAV_HOST'].forEach(key => required.add(key));
    if (getValue(env, 'CHAT_MEDIA_SCANNER_ENABLED') !== 'true') errors.push('CHAT_PHASE2_MEDIA_PIPELINE_ENABLED requires CHAT_MEDIA_SCANNER_ENABLED=true');
    if (getValue(env, 'CHAT_MEDIA_CLEANUP_ENABLED') !== 'true') errors.push('CHAT_PHASE2_MEDIA_PIPELINE_ENABLED requires CHAT_MEDIA_CLEANUP_ENABLED=true');
  }
  for (const flag of ['CHAT_PHASE2_SAVED_MEDIA_FORWARD_ENABLED', 'CHAT_PHASE2_DIRECT_MEDIA_FORWARD_ENABLED', 'CHAT_PHASE3_GROUP_MEDIA_FORWARD_ENABLED']) {
    if (getValue(env, flag) !== 'true') continue;
    for (const dependency of ['CHAT_PHASE2_CHAT_ORGANIZATION_ENABLED', 'CHAT_PHASE2_MESSAGE_LIFECYCLE_ENABLED',
      'CHAT_PHASE2_RICH_MESSAGES_ENABLED', 'CHAT_PHASE2_MEDIA_PIPELINE_ENABLED', 'CHAT_ORDERED_COMMANDS_ENABLED']) {
      if (getValue(env, dependency) !== 'true') errors.push(`${flag} requires ${dependency}=true`);
    }
  }
  if (getValue(env, 'CHAT_PHASE3_GROUP_MEDIA_FORWARD_ENABLED') === 'true') {
    for (const dependency of ['CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED', 'CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED',
      'CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED', 'CHAT_PHASE3_GROUP_SCALE_ENABLED']) {
      if (getValue(env, dependency) !== 'true') errors.push(`CHAT_PHASE3_GROUP_MEDIA_FORWARD_ENABLED requires ${dependency}=true`);
    }
    if (getValue(env, 'CHAT_OUTBOX_ENABLED') === 'false') errors.push('CHAT_PHASE3_GROUP_MEDIA_FORWARD_ENABLED requires the chat outbox');
  }
  if (getValue(env, 'CHAT_PHASE3_TOPIC_MEDIA_FORWARD_ENABLED') === 'true') {
    for (const dependency of ['CHAT_PHASE3_GROUP_MEDIA_FORWARD_ENABLED', 'CHAT_PHASE3_FORUM_TOPICS_ENABLED']) {
      if (getValue(env, dependency) !== 'true') errors.push(`CHAT_PHASE3_TOPIC_MEDIA_FORWARD_ENABLED requires ${dependency}=true`);
    }
  }
  if (
    getValue(env, 'CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED') === 'true'
    && getValue(env, 'CHAT_ORDERED_COMMANDS_ENABLED') !== 'true'
  ) {
    errors.push('CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED requires CHAT_ORDERED_COMMANDS_ENABLED=true');
  }
  if (
    getValue(env, 'CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED') === 'true'
    && getValue(env, 'CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED') !== 'true'
  ) {
    errors.push('CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED requires CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED=true');
  }
  if (
    getValue(env, 'CHAT_PHASE3_GROUP_INVITES_ENABLED') === 'true'
    && getValue(env, 'CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED') !== 'true'
  ) {
    errors.push('CHAT_PHASE3_GROUP_INVITES_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true');
  }
  if (
    getValue(env, 'CHAT_PHASE3_GROUP_DISCOVERY_ENABLED') === 'true'
    && getValue(env, 'CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED') !== 'true'
  ) {
    errors.push('CHAT_PHASE3_GROUP_DISCOVERY_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true');
  }
  if (
    getValue(env, 'CHAT_PHASE3_GROUP_AUDIT_ENABLED') === 'true'
    && getValue(env, 'CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED') !== 'true'
  ) {
    errors.push('CHAT_PHASE3_GROUP_AUDIT_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true');
  }
  if (
    getValue(env, 'CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED') === 'true'
    && getValue(env, 'CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED') !== 'true'
  ) {
    errors.push('CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true');
  }
  if (getValue(env, 'CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED') === 'true') {
    if (getValue(env, 'CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true');
    }
    required.add('CHAT_GROUP_POLICY_HMAC_SECRET');
  }
  if (getValue(env, 'CHAT_PHASE3_FORUM_TOPICS_ENABLED') === 'true') {
    if (getValue(env, 'CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE3_FORUM_TOPICS_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE2_SEARCH_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE3_FORUM_TOPICS_ENABLED requires CHAT_PHASE2_SEARCH_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE3_FORUM_TOPICS_ENABLED requires CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED=true');
    }
  }
  if (
    getValue(env, 'CHAT_PHASE3_GROUP_SCALE_ENABLED') === 'true'
    && getValue(env, 'CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED') !== 'true'
  ) {
    errors.push('CHAT_PHASE3_GROUP_SCALE_ENABLED requires CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED=true');
  }
  if (getValue(env, 'CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED') === 'true') {
    if (getValue(env, 'CHAT_ORDERED_COMMANDS_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED requires CHAT_ORDERED_COMMANDS_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED requires CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED=true');
    }
  }
  if (getValue(env, 'CHAT_PHASE4_CHANNEL_POSTS_ENABLED') === 'true') {
    if (getValue(env, 'CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE4_CHANNEL_POSTS_ENABLED requires CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE2_SEARCH_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE4_CHANNEL_POSTS_ENABLED requires CHAT_PHASE2_SEARCH_ENABLED=true');
    }
  }
  if (
    getValue(env, 'CHAT_PHASE4_CHANNEL_ENGAGEMENT_ENABLED') === 'true'
    && getValue(env, 'CHAT_PHASE4_CHANNEL_POSTS_ENABLED') !== 'true'
  ) {
    errors.push('CHAT_PHASE4_CHANNEL_ENGAGEMENT_ENABLED requires CHAT_PHASE4_CHANNEL_POSTS_ENABLED=true');
  }
  if (
    getValue(env, 'CHAT_PHASE4_CHANNEL_SCHEDULING_ENABLED') === 'true'
    && getValue(env, 'CHAT_PHASE4_CHANNEL_POSTS_ENABLED') !== 'true'
  ) {
    errors.push('CHAT_PHASE4_CHANNEL_SCHEDULING_ENABLED requires CHAT_PHASE4_CHANNEL_POSTS_ENABLED=true');
  }
  if (getValue(env, 'CHAT_PHASE4_CHANNEL_RICH_POSTS_ENABLED') === 'true') {
    if (getValue(env, 'CHAT_PHASE4_CHANNEL_POSTS_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE4_CHANNEL_RICH_POSTS_ENABLED requires CHAT_PHASE4_CHANNEL_POSTS_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE2_RICH_MESSAGES_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE4_CHANNEL_RICH_POSTS_ENABLED requires CHAT_PHASE2_RICH_MESSAGES_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE2_MEDIA_PIPELINE_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE4_CHANNEL_RICH_POSTS_ENABLED requires CHAT_PHASE2_MEDIA_PIPELINE_ENABLED=true');
    }
  }
  if (getValue(env, 'CHAT_PHASE4_CHANNEL_ACCESS_ENABLED') === 'true') {
    if (getValue(env, 'CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE4_CHANNEL_ACCESS_ENABLED requires CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE2_SEARCH_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE4_CHANNEL_ACCESS_ENABLED requires CHAT_PHASE2_SEARCH_ENABLED=true');
    }
  }
  if (getValue(env, 'CHAT_PHASE4_CHANNEL_DISCUSSIONS_ENABLED') === 'true') {
    if (getValue(env, 'CHAT_PHASE4_CHANNEL_POSTS_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE4_CHANNEL_DISCUSSIONS_ENABLED requires CHAT_PHASE4_CHANNEL_POSTS_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE4_CHANNEL_DISCUSSIONS_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true');
    }
  }
  if (getValue(env, 'CHAT_PHASE4_CHANNEL_ANALYTICS_ENABLED') === 'true') {
    for (const dependency of [
      'CHAT_PHASE4_CHANNEL_ENGAGEMENT_ENABLED',
      'CHAT_PHASE4_CHANNEL_RICH_POSTS_ENABLED',
      'CHAT_PHASE4_CHANNEL_ACCESS_ENABLED',
      'CHAT_PHASE4_CHANNEL_DISCUSSIONS_ENABLED',
    ]) {
      if (getValue(env, dependency) !== 'true') {
        errors.push(`CHAT_PHASE4_CHANNEL_ANALYTICS_ENABLED requires ${dependency}=true`);
      }
    }
  }
  if (getValue(env, 'CHAT_PHASE4_CHANNEL_MODERATION_ENABLED') === 'true') {
    for (const dependency of [
      'CHAT_PHASE4_CHANNEL_POSTS_ENABLED',
      'CHAT_PHASE4_CHANNEL_ACCESS_ENABLED',
    ]) {
      if (getValue(env, dependency) !== 'true') {
        errors.push(`CHAT_PHASE4_CHANNEL_MODERATION_ENABLED requires ${dependency}=true`);
      }
    }
  }
  if (
    getValue(env, 'CHAT_PHASE5_DIRECT_CALL_FOUNDATION_ENABLED') === 'true'
    && getValue(env, 'CHAT_ORDERED_COMMANDS_ENABLED') !== 'true'
  ) {
    errors.push('CHAT_PHASE5_DIRECT_CALL_FOUNDATION_ENABLED requires CHAT_ORDERED_COMMANDS_ENABLED=true');
  }
  if (
    isProduction
    && getValue(env, 'CHAT_PHASE5_DIRECT_CALL_FOUNDATION_ENABLED') === 'true'
  ) {
    required.add('REDIS_URL');
  }
  if (getValue(env, 'CHAT_PHASE5_DIRECT_CALL_RELAY_ENABLED') === 'true') {
    if (getValue(env, 'CHAT_PHASE5_DIRECT_CALL_FOUNDATION_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE5_DIRECT_CALL_RELAY_ENABLED requires CHAT_PHASE5_DIRECT_CALL_FOUNDATION_ENABLED=true');
    }
    required.add('TURN_STATIC_AUTH_SECRET');
    required.add('TURN_REGIONS_JSON');
    if (isProduction) required.add('REDIS_URL');
    const rawRegions = getValue(env, 'TURN_REGIONS_JSON');
    if (rawRegions) {
      try {
        const regions = JSON.parse(rawRegions);
        if (!Array.isArray(regions) || regions.length < 1 || regions.length > 8) {
          errors.push('TURN_REGIONS_JSON must contain 1-8 regions');
        } else if (regions.some(region => (
          !region
          || typeof region.id !== 'string'
          || !Array.isArray(region.turnUrls)
          || region.turnUrls.length < 1
        ))) {
          errors.push('TURN_REGIONS_JSON regions require id and non-empty turnUrls');
        }
      } catch {
        errors.push('TURN_REGIONS_JSON must be valid JSON');
      }
    }
  }
  if (
    getValue(env, 'CHAT_PHASE5_DIRECT_CALL_SAFETY_ENABLED') === 'true'
    && getValue(env, 'CHAT_PHASE5_DIRECT_CALL_FOUNDATION_ENABLED') !== 'true'
  ) {
    errors.push('CHAT_PHASE5_DIRECT_CALL_SAFETY_ENABLED requires CHAT_PHASE5_DIRECT_CALL_FOUNDATION_ENABLED=true');
  }
  if (getValue(env, 'CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED') === 'true') {
    if (getValue(env, 'CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED requires CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true');
    }
    required.add('LIVEKIT_API_KEY');
    required.add('LIVEKIT_API_SECRET');
    required.add('LIVEKIT_WS_URL');
  }
  if (
    getValue(env, 'CHAT_PHASE6_VOICE_CHAT_ENABLED') === 'true'
    && getValue(env, 'CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED') !== 'true'
  ) {
    errors.push('CHAT_PHASE6_VOICE_CHAT_ENABLED requires CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED=true');
  }
  if (
    getValue(env, 'CHAT_PHASE6_PROVIDER_RECONCILIATION_ENABLED') === 'true'
    && getValue(env, 'CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED') !== 'true'
  ) {
    errors.push('CHAT_PHASE6_PROVIDER_RECONCILIATION_ENABLED requires CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED=true');
  }
  if (getValue(env, 'CHAT_PHASE6_RECORDING_ENABLED') === 'true') {
    if (getValue(env, 'CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE6_RECORDING_ENABLED requires CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED=true');
    }
    for (const key of [
      'CHAT_GROUP_CALL_RECORDING_CONSENT_VERSION',
      'CHAT_GROUP_CALL_RECORDING_S3_BUCKET',
      'CHAT_GROUP_CALL_RECORDING_S3_REGION',
      'CHAT_GROUP_CALL_RECORDING_S3_ACCESS_KEY',
      'CHAT_GROUP_CALL_RECORDING_S3_SECRET_KEY',
    ]) {
      required.add(key);
    }
    if (
      getValue(env, 'CHAT_GROUP_CALL_RECORDING_PRIVATE_BUCKET_CONFIRMED')
      !== 'true'
    ) {
      errors.push('CHAT_PHASE6_RECORDING_ENABLED requires CHAT_GROUP_CALL_RECORDING_PRIVATE_BUCKET_CONFIRMED=true');
    }
    const recordingEndpoint = getValue(
      env,
      'CHAT_GROUP_CALL_RECORDING_S3_ENDPOINT'
    );
    if (recordingEndpoint) {
      const parsedEndpoint = parseUrl(recordingEndpoint);
      if (
        !parsedEndpoint
        || parsedEndpoint.protocol !== 'https:'
        || parsedEndpoint.username
        || parsedEndpoint.password
        || parsedEndpoint.search
        || parsedEndpoint.hash
        || (isProduction && isLocalHost(parsedEndpoint.hostname))
      ) {
        errors.push('CHAT_GROUP_CALL_RECORDING_S3_ENDPOINT must be an HTTPS origin without credentials, query, fragment, or production localhost');
      }
    }
  }
  if (getValue(env, 'CHAT_PHASE6_LIVE_STREAM_ENABLED') === 'true') {
    if (getValue(env, 'CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE6_LIVE_STREAM_ENABLED requires CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED=true');
    }
    required.add('LIVEKIT_API_KEY');
    required.add('LIVEKIT_API_SECRET');
    required.add('LIVEKIT_WS_URL');
    const verifiedSfuCapacity = parseInteger(
      getValue(env, 'CHAT_LIVE_STREAM_SFU_VERIFIED_VIEWER_CAPACITY')
    );
    if (
      verifiedSfuCapacity > 0
      && !/^[A-Za-z0-9][A-Za-z0-9_.:-]{7,159}$/.test(
        getValue(env, 'CHAT_LIVE_STREAM_SFU_CAPACITY_EVIDENCE_ID')
      )
    ) {
      errors.push('CHAT_LIVE_STREAM_SFU_VERIFIED_VIEWER_CAPACITY requires CHAT_LIVE_STREAM_SFU_CAPACITY_EVIDENCE_ID');
    }
  }
  if (getValue(env, 'CHAT_PHASE6_LIVE_STREAM_HLS_ENABLED') === 'true') {
    if (getValue(env, 'CHAT_PHASE6_LIVE_STREAM_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE6_LIVE_STREAM_HLS_ENABLED requires CHAT_PHASE6_LIVE_STREAM_ENABLED=true');
    }
    for (const key of [
      'CHAT_LIVE_STREAM_HLS_S3_BUCKET',
      'CHAT_LIVE_STREAM_HLS_S3_REGION',
      'CHAT_LIVE_STREAM_HLS_S3_ACCESS_KEY',
      'CHAT_LIVE_STREAM_HLS_S3_SECRET_KEY',
      'CHAT_LIVE_STREAM_HLS_CDN_BASE_URL',
      'CHAT_LIVE_STREAM_HLS_CDN_SIGNING_SECRET',
      'CHAT_LIVE_STREAM_HLS_CAPACITY_EVIDENCE_ID',
      'CHAT_LIVE_STREAM_HLS_VERIFIED_VIEWER_CAPACITY',
    ]) {
      required.add(key);
    }
    if (getValue(env, 'CHAT_LIVE_STREAM_HLS_PRIVATE_BUCKET_CONFIRMED') !== 'true') {
      errors.push('CHAT_PHASE6_LIVE_STREAM_HLS_ENABLED requires CHAT_LIVE_STREAM_HLS_PRIVATE_BUCKET_CONFIRMED=true');
    }
    if (getValue(env, 'CHAT_LIVE_STREAM_HLS_EDGE_ADMISSION_CONFIRMED') !== 'true') {
      errors.push('CHAT_PHASE6_LIVE_STREAM_HLS_ENABLED requires CHAT_LIVE_STREAM_HLS_EDGE_ADMISSION_CONFIRMED=true');
    }
    const verifiedHlsCapacity = parseInteger(
      getValue(env, 'CHAT_LIVE_STREAM_HLS_VERIFIED_VIEWER_CAPACITY')
    );
    if (!verifiedHlsCapacity || verifiedHlsCapacity < 1) {
      errors.push('CHAT_PHASE6_LIVE_STREAM_HLS_ENABLED requires a positive CHAT_LIVE_STREAM_HLS_VERIFIED_VIEWER_CAPACITY');
    }
    if (
      !/^[A-Za-z0-9][A-Za-z0-9_.:-]{7,159}$/.test(
        getValue(env, 'CHAT_LIVE_STREAM_HLS_CAPACITY_EVIDENCE_ID')
      )
    ) {
      errors.push('CHAT_LIVE_STREAM_HLS_CAPACITY_EVIDENCE_ID must identify reviewed capacity evidence');
    }
    for (const key of [
      'CHAT_LIVE_STREAM_HLS_S3_ENDPOINT',
      'CHAT_LIVE_STREAM_HLS_CDN_BASE_URL',
    ]) {
      const value = getValue(env, key);
      if (!value) continue;
      const parsed = parseUrl(value);
      if (
        !parsed
        || parsed.protocol !== 'https:'
        || parsed.username
        || parsed.password
        || parsed.search
        || parsed.hash
        || (isProduction && isLocalHost(parsed.hostname))
      ) {
        errors.push(`${key} must be an HTTPS URL without credentials, query, fragment, or production localhost`);
      }
    }
  }
  if (getValue(env, 'CHAT_PHASE7_BOT_FOUNDATION_ENABLED') === 'true') {
    required.add('CHAT_BOT_TOKEN_PEPPER');
    if (
      getValue(env, 'CHAT_BOT_TOKEN_PEPPER')
      && getValue(env, 'CHAT_BOT_TOKEN_PEPPER').length < MIN_SECRET_LENGTH
    ) {
      errors.push(`CHAT_BOT_TOKEN_PEPPER must be at least ${MIN_SECRET_LENGTH} characters`);
    }
    if (
      isProduction
      && getValue(env, 'CHAT_PHASE7_BOT_GOVERNANCE_ENABLED') !== 'true'
    ) {
      errors.push('CHAT_PHASE7_BOT_FOUNDATION_ENABLED requires CHAT_PHASE7_BOT_GOVERNANCE_ENABLED=true in production');
    }
  }
  if (
    getValue(env, 'CHAT_PHASE7_BOT_GOVERNANCE_ENABLED') === 'true'
    && getValue(env, 'CHAT_PHASE7_BOT_FOUNDATION_ENABLED') !== 'true'
  ) {
    errors.push('CHAT_PHASE7_BOT_GOVERNANCE_ENABLED requires CHAT_PHASE7_BOT_FOUNDATION_ENABLED=true');
  }
  if (
    getValue(env, 'CHAT_PHASE7_BOT_UPDATES_ENABLED') === 'true'
    && getValue(env, 'CHAT_PHASE7_BOT_FOUNDATION_ENABLED') !== 'true'
  ) {
    errors.push('CHAT_PHASE7_BOT_UPDATES_ENABLED requires CHAT_PHASE7_BOT_FOUNDATION_ENABLED=true');
  }
  if (getValue(env, 'CHAT_PHASE7_BOT_INTERACTIONS_ENABLED') === 'true') {
    if (getValue(env, 'CHAT_PHASE7_BOT_UPDATES_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE7_BOT_INTERACTIONS_ENABLED requires CHAT_PHASE7_BOT_UPDATES_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE7_BOT_INTERACTIONS_ENABLED requires CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE7_BOT_INTERACTIONS_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE3_GROUP_AUDIT_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE7_BOT_INTERACTIONS_ENABLED requires CHAT_PHASE3_GROUP_AUDIT_ENABLED=true');
    }
  }
  if (
    getValue(env, 'CHAT_PHASE7_BOT_ACTIONS_ENABLED') === 'true'
    && getValue(env, 'CHAT_PHASE7_BOT_INTERACTIONS_ENABLED') !== 'true'
  ) {
    errors.push('CHAT_PHASE7_BOT_ACTIONS_ENABLED requires CHAT_PHASE7_BOT_INTERACTIONS_ENABLED=true');
  }
  if (getValue(env, 'CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED') === 'true') {
    if (getValue(env, 'CHAT_PHASE7_BOT_ACTIONS_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED requires CHAT_PHASE7_BOT_ACTIONS_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE2_SEARCH_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED requires CHAT_PHASE2_SEARCH_ENABLED=true');
    }
  }
  if (
    getValue(env, 'CHAT_PHASE7_BOT_CALLBACKS_ENABLED') === 'true'
    && getValue(env, 'CHAT_PHASE7_BOT_ACTIONS_ENABLED') !== 'true'
  ) {
    errors.push('CHAT_PHASE7_BOT_CALLBACKS_ENABLED requires CHAT_PHASE7_BOT_ACTIONS_ENABLED=true');
  }
  if (getValue(env, 'CHAT_BOT_CALLBACK_EXPIRY_SECONDS')) {
    const callbackExpiry = Number(
      getValue(env, 'CHAT_BOT_CALLBACK_EXPIRY_SECONDS')
    );
    if (
      !Number.isSafeInteger(callbackExpiry)
      || callbackExpiry < 30
      || callbackExpiry > 3600
    ) {
      errors.push('CHAT_BOT_CALLBACK_EXPIRY_SECONDS must be an integer from 30 to 3600');
    }
  }
  if (
    getValue(env, 'CHAT_PHASE7_BOT_INLINE_MODE_ENABLED') === 'true'
    && getValue(env, 'CHAT_PHASE7_BOT_ACTIONS_ENABLED') !== 'true'
  ) {
    errors.push('CHAT_PHASE7_BOT_INLINE_MODE_ENABLED requires CHAT_PHASE7_BOT_ACTIONS_ENABLED=true');
  }
  if (getValue(env, 'CHAT_BOT_INLINE_QUERY_EXPIRY_SECONDS')) {
    const inlineExpiry = Number(
      getValue(env, 'CHAT_BOT_INLINE_QUERY_EXPIRY_SECONDS')
    );
    if (
      !Number.isSafeInteger(inlineExpiry)
      || inlineExpiry < 30
      || inlineExpiry > 900
    ) {
      errors.push('CHAT_BOT_INLINE_QUERY_EXPIRY_SECONDS must be an integer from 30 to 900');
    }
  }
  if (getValue(env, 'CHAT_PHASE7_BOT_POLLS_ENABLED') === 'true') {
    if (getValue(env, 'CHAT_PHASE7_BOT_ACTIONS_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE7_BOT_POLLS_ENABLED requires CHAT_PHASE7_BOT_ACTIONS_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE7_BOT_UPDATES_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE7_BOT_POLLS_ENABLED requires CHAT_PHASE7_BOT_UPDATES_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE2_RICH_MESSAGES_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE7_BOT_POLLS_ENABLED requires CHAT_PHASE2_RICH_MESSAGES_ENABLED=true');
    }
  }
  if (getValue(env, 'CHAT_PHASE7_BOT_MEDIA_ENABLED') === 'true') {
    if (getValue(env, 'CHAT_PHASE7_BOT_ACTIONS_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE7_BOT_MEDIA_ENABLED requires CHAT_PHASE7_BOT_ACTIONS_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE2_RICH_MESSAGES_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE7_BOT_MEDIA_ENABLED requires CHAT_PHASE2_RICH_MESSAGES_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE2_MEDIA_PIPELINE_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE7_BOT_MEDIA_ENABLED requires CHAT_PHASE2_MEDIA_PIPELINE_ENABLED=true');
    }
  }
  if (getValue(env, 'CHAT_PHASE7_BOT_STREAMING_DRAFTS_ENABLED') === 'true') {
    if (getValue(env, 'CHAT_PHASE7_BOT_ACTIONS_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE7_BOT_STREAMING_DRAFTS_ENABLED requires CHAT_PHASE7_BOT_ACTIONS_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE7_BOT_STREAMING_DRAFTS_ENABLED requires CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED=true');
    }
    if (getValue(env, 'CHAT_PHASE2_SEARCH_ENABLED') !== 'true') {
      errors.push('CHAT_PHASE7_BOT_STREAMING_DRAFTS_ENABLED requires CHAT_PHASE2_SEARCH_ENABLED=true');
    }
  }
  if (getValue(env, 'CHAT_BOT_STREAMING_DRAFT_EXPIRY_SECONDS')) {
    const draftExpiry = Number(
      getValue(env, 'CHAT_BOT_STREAMING_DRAFT_EXPIRY_SECONDS')
    );
    if (
      !Number.isSafeInteger(draftExpiry)
      || draftExpiry < 5
      || draftExpiry > 120
    ) {
      errors.push('CHAT_BOT_STREAMING_DRAFT_EXPIRY_SECONDS must be an integer from 5 to 120');
    }
  }
  const operationalTelemetryEnabled = getValue(
    env,
    'CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED'
  );
  const chatDeviceManagementEnabled = getValue(env, 'CHAT_PHASE9_DEVICE_MANAGEMENT_ENABLED');
  if (chatDeviceManagementEnabled && !['true', 'false'].includes(chatDeviceManagementEnabled)) {
    errors.push('CHAT_PHASE9_DEVICE_MANAGEMENT_ENABLED must be true or false');
  }
  if (
    operationalTelemetryEnabled
    && !['true', 'false'].includes(operationalTelemetryEnabled)
  ) {
    errors.push(
      'CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED must be true or false'
    );
  }
  const socketReceiptAckEnabled = getValue(
    env,
    'CHAT_SOCKET_RECEIPT_ACK_ENABLED'
  );
  if (
    socketReceiptAckEnabled
    && !['true', 'false'].includes(socketReceiptAckEnabled)
  ) {
    errors.push('CHAT_SOCKET_RECEIPT_ACK_ENABLED must be true or false');
  }
  if (
    socketReceiptAckEnabled === 'true'
    && operationalTelemetryEnabled !== 'true'
  ) {
    errors.push(
      'CHAT_SOCKET_RECEIPT_ACK_ENABLED requires CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED=true'
    );
  }
  const backlogProbeEnabled = getValue(
    env,
    'CHAT_PHASE9_BACKLOG_PROBE_ENABLED'
  );
  if (
    backlogProbeEnabled
    && !['true', 'false'].includes(backlogProbeEnabled)
  ) {
    errors.push('CHAT_PHASE9_BACKLOG_PROBE_ENABLED must be true or false');
  }
  if (
    backlogProbeEnabled === 'true'
    && operationalTelemetryEnabled !== 'true'
  ) {
    errors.push(
      'CHAT_PHASE9_BACKLOG_PROBE_ENABLED requires CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED=true'
    );
  }
  const pushBacklogProbeEnabled = getValue(env, 'CHAT_PHASE9_PUSH_BACKLOG_PROBE_ENABLED');
  if (pushBacklogProbeEnabled && !['true', 'false'].includes(pushBacklogProbeEnabled)) {
    errors.push('CHAT_PHASE9_PUSH_BACKLOG_PROBE_ENABLED must be true or false');
  }
  if (pushBacklogProbeEnabled === 'true') {
    if (operationalTelemetryEnabled !== 'true') errors.push('CHAT_PHASE9_PUSH_BACKLOG_PROBE_ENABLED requires CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED=true');
    if (getValue(env, 'CHAT_PHASE2_PUSH_ENABLED') !== 'true') errors.push('CHAT_PHASE9_PUSH_BACKLOG_PROBE_ENABLED requires CHAT_PHASE2_PUSH_ENABLED=true');
  }
  const syncCompletionEvidenceEnabled = getValue(
    env,
    'CHAT_PHASE9_SYNC_COMPLETION_EVIDENCE_ENABLED'
  );
  if (
    syncCompletionEvidenceEnabled
    && !['true', 'false'].includes(syncCompletionEvidenceEnabled)
  ) {
    errors.push(
      'CHAT_PHASE9_SYNC_COMPLETION_EVIDENCE_ENABLED must be true or false'
    );
  }
  if (
    syncCompletionEvidenceEnabled === 'true'
    && operationalTelemetryEnabled !== 'true'
  ) {
    errors.push(
      'CHAT_PHASE9_SYNC_COMPLETION_EVIDENCE_ENABLED requires CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED=true'
    );
  }
  const operationalExportEnabled = getValue(
    env,
    'CHAT_PHASE9_OPERATIONAL_EXPORT_ENABLED'
  );
  if (
    operationalExportEnabled
    && !['true', 'false'].includes(operationalExportEnabled)
  ) {
    errors.push(
      'CHAT_PHASE9_OPERATIONAL_EXPORT_ENABLED must be true or false'
    );
  }
  if (operationalExportEnabled === 'true') {
    if (operationalTelemetryEnabled !== 'true') {
      errors.push(
        'CHAT_PHASE9_OPERATIONAL_EXPORT_ENABLED requires CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED=true'
      );
    }
    const exportUrl = parseUrl(
      getValue(env, 'CHAT_OPERATIONAL_EXPORT_URL')
    );
    if (
      !exportUrl
      || exportUrl.protocol !== 'https:'
      || exportUrl.username
      || exportUrl.password
      || exportUrl.hash
      || (isProduction && isLocalHost(exportUrl.hostname))
    ) {
      errors.push(
        'CHAT_OPERATIONAL_EXPORT_URL must be a non-local HTTPS URL without credentials or fragment'
      );
    }
    if (
      getValue(env, 'CHAT_OPERATIONAL_EXPORT_BEARER_TOKEN').length
      < MIN_SECRET_LENGTH
    ) {
      errors.push(
        'CHAT_PHASE9_OPERATIONAL_EXPORT_ENABLED requires CHAT_OPERATIONAL_EXPORT_BEARER_TOKEN with at least 32 characters'
      );
    }
  }
  const stagedRolloutEnabled = getValue(
    env,
    'CHAT_PHASE9_STAGED_ROLLOUT_ENABLED'
  );
  if (
    stagedRolloutEnabled
    && !['true', 'false'].includes(stagedRolloutEnabled)
  ) {
    errors.push(
      'CHAT_PHASE9_STAGED_ROLLOUT_ENABLED must be true or false'
    );
  }
  const rolloutEmergencyPaused = getValue(
    env,
    'CHAT_ROLLOUT_EMERGENCY_PAUSED'
  );
  if (
    rolloutEmergencyPaused
    && !['true', 'false'].includes(rolloutEmergencyPaused)
  ) {
    errors.push('CHAT_ROLLOUT_EMERGENCY_PAUSED must be true or false');
  }
  const rolloutStage = getValue(env, 'CHAT_ROLLOUT_STAGE');
  if (
    rolloutStage
    && !['off', 'staff', 'trusted', 'percentage', 'full'].includes(
      rolloutStage
    )
  ) {
    errors.push(
      'CHAT_ROLLOUT_STAGE must be off, staff, trusted, percentage, or full'
    );
  }
  const trustedRolloutHashes = splitEnvList(
    getValue(env, 'CHAT_ROLLOUT_TRUSTED_SUBJECT_HASHES')
  );
  if (
    trustedRolloutHashes.some(hash => !/^[a-f0-9]{64}$/.test(hash))
  ) {
    errors.push(
      'CHAT_ROLLOUT_TRUSTED_SUBJECT_HASHES must contain only SHA-256 hashes'
    );
  }
  if (stagedRolloutEnabled === 'true') {
    if (!getValue(env, 'CHAT_ROLLOUT_HASH_SECRET')) {
      errors.push(
        'CHAT_PHASE9_STAGED_ROLLOUT_ENABLED requires CHAT_ROLLOUT_HASH_SECRET'
      );
    }
    if (!rolloutStage || rolloutStage === 'off') {
      errors.push(
        'CHAT_PHASE9_STAGED_ROLLOUT_ENABLED requires an active CHAT_ROLLOUT_STAGE'
      );
    }
    if (
      rolloutStage === 'percentage'
      && Number(getValue(env, 'CHAT_ROLLOUT_PERCENT')) <= 0
    ) {
      errors.push(
        'percentage rollout requires CHAT_ROLLOUT_PERCENT greater than 0'
      );
    }
  }

  required.forEach((key) => {
    const value = getValue(env, key);
    if (!value) {
      errors.push(`${key} is required`);
      return;
    }
    if (isProduction && isPlaceholderValue(value)) {
      errors.push(`${key} appears to contain a placeholder value`);
    }
  });

  SECRET_KEYS.forEach((key) => {
    const value = getValue(env, key);
    if (!value) return;
    if (value.length < MIN_SECRET_LENGTH) {
      errors.push(`${key} must be at least ${MIN_SECRET_LENGTH} characters`);
    }
    if (isProduction && isPlaceholderValue(value)) {
      errors.push(`${key} appears to contain a placeholder value`);
    }
  });

  DEDICATED_SECRET_KEYS.forEach((key) => {
    if (!getValue(env, key)) {
      const message = `${key} is not set; ${key} should not fall back to JWT_SECRET in production`;
      if (isProduction) errors.push(message);
      else warnings.push(message);
    }
  });

  if (getValue(env, 'PORT') && !isPositivePort(getValue(env, 'PORT'))) {
    errors.push('PORT must be an integer from 1 to 65535');
  }

  const mongoUrl = getValue(env, 'MONGODB_URI');
  const parsedMongoUrl = mongoUrl ? parseUrl(mongoUrl) : null;
  if (mongoUrl && !isMongoUrl(mongoUrl)) {
    errors.push('MONGODB_URI must be a valid mongodb:// or mongodb+srv:// URL');
  }
  if (isProduction && parsedMongoUrl && isLocalHost(parsedMongoUrl.hostname)) {
    errors.push('MONGODB_URI must not point to localhost in production');
  }

  ['REDIS_URL', 'RATE_LIMIT_REDIS_URL'].forEach((key) => {
    const value = getValue(env, key);
    if (!value) return;
    const parsed = parseUrl(value);
    if (!isRedisUrl(value)) {
      errors.push(`${key} must be a valid redis:// or rediss:// URL`);
      return;
    }
    if (isProduction && parsed && isLocalHost(parsed.hostname)) {
      errors.push(`${key} must not point to localhost in production`);
    }
  });

  SIZE_RULES.forEach(([key, minBytes, maxBytes]) => {
    const value = getValue(env, key);
    if (!value) return;
    const bytes = parseByteSize(value);
    if (bytes === null || bytes < minBytes || bytes > maxBytes) {
      errors.push(`${key} must be a body-size value from ${minBytes} to ${maxBytes} bytes`);
    }
  });

  INTEGER_RULES.forEach(([key, min, max]) => {
    const value = getValue(env, key);
    if (!value) return;
    const parsed = parseInteger(value);
    if (parsed === null || parsed < min || parsed > max) {
      errors.push(`${key} must be an integer from ${min} to ${max}`);
    }
  });

  NUMBER_RULES.forEach(([key, min, max]) => {
    const value = getValue(env, key);
    if (!value) return;
    const parsed = parseNumber(value);
    if (parsed === null || parsed < min || parsed > max) {
      errors.push(`${key} must be a number from ${min} to ${max}`);
    }
  });

  ['FRONTEND_URL', 'FRONTEND_URL_PROD', 'PUBLIC_SITE_URL', 'BACKEND_PUBLIC_URL'].forEach((key) => {
    const value = getValue(env, key);
    if (value && !isHttpUrl(value)) {
      errors.push(`${key} must be a valid http(s) URL`);
      return;
    }
    const parsed = value ? parseUrl(value) : null;
    if (isProduction && parsed) {
      if (parsed.protocol !== 'https:') {
        errors.push(`${key} must use https in production`);
      }
      if (isLocalHost(parsed.hostname)) {
        errors.push(`${key} must not point to localhost in production`);
      }
    }
  });

  if (getValue(env, 'LIVEKIT_WS_URL') && !isWebSocketUrl(getValue(env, 'LIVEKIT_WS_URL'))) {
    errors.push('LIVEKIT_WS_URL must be a valid ws(s) URL');
  }

  ['REMOVE_BG_API_URL', 'REMOVE_BG_ACCOUNT_URL', 'BG_REMOVER_URL'].forEach((key) => {
    const value = getValue(env, key);
    if (!value) return;
    if (!isHttpUrl(value)) {
      errors.push(`${key} must be a valid http(s) URL`);
      return;
    }
    const parsed = parseUrl(value);
    if (isProduction && parsed && isLocalHost(parsed.hostname)) {
      errors.push(`${key} must not point to localhost in production`);
    }
  });

  const backgroundRemovalEnabled = getValue(env, 'BACKGROUND_REMOVAL_ENABLED').toLowerCase();
  if (backgroundRemovalEnabled && !['true', 'false'].includes(backgroundRemovalEnabled)) {
    errors.push('BACKGROUND_REMOVAL_ENABLED must be true or false');
  }

  const backgroundRemovalProvider = getValue(env, 'BACKGROUND_REMOVAL_PROVIDER').toLowerCase();
  if (backgroundRemovalProvider && !BACKGROUND_REMOVAL_PROVIDERS.has(backgroundRemovalProvider)) {
    errors.push('BACKGROUND_REMOVAL_PROVIDER must be one of: removebg, service');
  }

  if (backgroundRemovalEnabled === 'true') {
    const provider = backgroundRemovalProvider || 'removebg';
    if (provider === 'removebg' && !getValue(env, 'REMOVE_BG_API_KEY')) {
      errors.push('REMOVE_BG_API_KEY is required when BACKGROUND_REMOVAL_ENABLED=true and provider is removebg');
    }
    if (provider === 'service') {
      if (!getValue(env, 'BG_REMOVER_URL')) {
        errors.push('BG_REMOVER_URL is required when BACKGROUND_REMOVAL_ENABLED=true and provider is service');
      }
      if (!getValue(env, 'BG_REMOVER_API_KEY')) {
        errors.push('BG_REMOVER_API_KEY is required when BACKGROUND_REMOVAL_ENABLED=true and provider is service');
      }
    }
  }

  splitEnvList(getValue(env, 'CORS_ALLOWED_ORIGINS')).forEach((origin) => {
    const parsed = parseUrl(origin);
    if (!parsed || !isAllowedCorsProtocol(parsed.protocol) || !parsed.host) {
      errors.push(`CORS_ALLOWED_ORIGINS contains an invalid origin: ${origin}`);
      return;
    }

    if (isProduction && parsed.protocol === 'http:') {
      errors.push(`CORS_ALLOWED_ORIGINS origin must use https in production: ${origin}`);
    }

    if (isProduction && parsed.protocol !== 'capacitor:' && isLocalHost(parsed.hostname)) {
      errors.push(`CORS_ALLOWED_ORIGINS must not include localhost web origins in production: ${origin}`);
    }
  });

  if (isProduction) {
    CSP_EXTENSION_KEYS.forEach((key) => {
      splitEnvList(getValue(env, key)).forEach((source) => {
        const sourceError = getProductionCspSourceError(key, source);
        if (sourceError) {
          errors.push(`${key} source "${source}" ${sourceError}`);
        }
      });
    });
  }

  const publicUploadPath = resolveRuntimePath(getValue(env, 'PUBLIC_UPLOAD_DIR') || 'uploads');
  PRIVATE_UPLOAD_TEMP_DIR_RULES.forEach(([key, fallback]) => {
    const tempPath = resolveRuntimePath(getValue(env, key) || fallback);
    if (isSameOrChildPath(tempPath, publicUploadPath)) {
      errors.push(`${key} must not resolve inside PUBLIC_UPLOAD_DIR; keep private upload temp files outside publicly served /uploads`);
    }
  });

  if (isProduction && getValue(env, 'EXPOSE_INTERNAL_ERRORS') === 'true') {
    errors.push('EXPOSE_INTERNAL_ERRORS must not be true in production');
  }

  if (isProduction && getValue(env, 'ZOHO_OAUTH_SETUP_ENABLED') === 'true') {
    errors.push('ZOHO_OAUTH_SETUP_ENABLED must not be true in production');
  }

  if (isProduction && getValue(env, 'RATE_LIMIT_FAIL_OPEN') === 'true') {
    errors.push('RATE_LIMIT_FAIL_OPEN must not be true in production');
  }

  if (isProduction && env.QUEUE_ENABLED === 'false') {
    errors.push('QUEUE_ENABLED must not be false in production');
  }

  if (isProduction && !getValue(env, 'REDIS_URL')) {
    errors.push('REDIS_URL is required in production');
  }

  if (isProduction && !getValue(env, 'RATE_LIMIT_REDIS_URL') && !getValue(env, 'REDIS_URL')) {
    errors.push('RATE_LIMIT_REDIS_URL or REDIS_URL is required for production rate limiting');
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
};

const formatEnvironmentReport = (result) => {
  const lines = [];
  if (result.errors.length) {
    lines.push('Environment validation failed:');
    result.errors.forEach((error) => lines.push(`- ${error}`));
  }
  if (result.warnings.length) {
    lines.push('Environment validation warnings:');
    result.warnings.forEach((warning) => lines.push(`- ${warning}`));
  }
  return lines.join('\n');
};

const assertValidEnvironment = (options) => {
  const result = validateEnvironment(options);
  if (!result.ok) {
    throw new Error(formatEnvironmentReport(result));
  }
  if (result.warnings.length && process.env.NODE_ENV !== 'test') {
    console.warn(formatEnvironmentReport({ errors: [], warnings: result.warnings }));
  }
  return result;
};

module.exports = {
  assertValidEnvironment,
  formatEnvironmentReport,
  validateEnvironment,
};
