const express = require('express');
const mongoose = require('mongoose');
const crypto = require('crypto');
const fs = require('fs');
const cors = require('cors');
const compression = require('compression');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const mongoSanitize = require('express-mongo-sanitize');
require('dotenv').config({ path: path.join(__dirname, '.env') });
require('dotenv').config();

// Fail fast instead of hanging 10s when MongoDB is offline in preview environments
mongoose.set('bufferCommands', false);

const isAiStudioContainer =
  process.env.DISABLE_HMR === 'true' ||
  Boolean(process.env.APP_URL && /\.run\.app/i.test(process.env.APP_URL));
const isPreviewMode = isAiStudioContainer || process.env.NODE_ENV !== 'production';
const hasConfiguredMongoUri = Boolean(String(process.env.MONGODB_URI || '').trim());

if (isPreviewMode) {
  if (!process.env.PORT) process.env.PORT = '3000';
  if (!process.env.FRONTEND_URL) process.env.FRONTEND_URL = process.env.APP_URL || 'http://localhost:3000';
  if (!process.env.PUBLIC_SITE_URL) process.env.PUBLIC_SITE_URL = process.env.FRONTEND_URL;
  if (!process.env.BACKEND_PUBLIC_URL) process.env.BACKEND_PUBLIC_URL = process.env.APP_URL || 'http://localhost:3000';
  if (!process.env.JWT_EXPIRE) process.env.JWT_EXPIRE = '7d';
  if (!process.env.JWT_SECRET || String(process.env.JWT_SECRET).trim().length < 32) {
    process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  }
  if (!process.env.ENCRYPTION_KEY || String(process.env.ENCRYPTION_KEY).trim().length < 32) {
    process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
  }
  if (!process.env.MONGODB_URI) process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/lekhon_preview';
  if (!process.env.REDIS_URL && process.env.QUEUE_ENABLED === undefined) {
    process.env.QUEUE_ENABLED = 'false';
  }
  if (
    String(process.env.BACKGROUND_REMOVAL_ENABLED || '').toLowerCase() === 'true' &&
    (String(process.env.BACKGROUND_REMOVAL_PROVIDER || 'removebg').toLowerCase() === 'removebg') &&
    !String(process.env.REMOVE_BG_API_KEY || '').trim()
  ) {
    console.warn('[AI Studio] Disabling BACKGROUND_REMOVAL_ENABLED because REMOVE_BG_API_KEY is not set.');
    process.env.BACKGROUND_REMOVAL_ENABLED = 'false';
  }
}

const { assertValidEnvironment } = require('./utils/envValidation');

try {
  assertValidEnvironment({ profile: 'server' });
} catch (envError) {
  if (!isPreviewMode) {
    throw envError;
  }
  console.warn('[AI Studio] Environment validation warning (continuing in preview mode):\n' + envError.message);
}

const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const blogRoutes = require('./routes/blogRoutes');
const articleRoutes = require('./routes/articleRoutes');
const shortRoutes = require('./routes/shortRoutes');
const commentRoutes = require('./routes/commentRoutes');
const socialRoutes = require('./routes/socialRoutes');
const apiRoutes = require('./routes/apiRoutes');
const aiRoutes = require('./routes/aiRoutes');
const adminRoutes = require('./routes/adminRoutes');
const guestRoutes = require('./routes/guestRoutes');
const messageRoutes = require('./routes/messageRoutes');
const voiceRoutes = require('./routes/voiceRoutes');
const fileRoutes = require('./routes/fileRoutes');
const groupRoutes = require('./routes/groupRoutes');
const callRoutes = require('./routes/callRoutes');
const livekitRoutes = require('./routes/livekit');
const draftRoutes = require('./routes/draftRoutes');
const chatbotRoutes = require('./routes/chatbot');
const seoRoutes = require('./routes/seoRoutes');
const searchRoutes = require('./routes/searchRoutes');
const templatePresetRoutes = require('./routes/templatePresetRoutes');
const widgetRoutes = require('./routes/widgetRoutes');
const sellerRoutes = require('./routes/sellerRoutes');
const productRoutes = require('./routes/productRoutes');
const catalogPilotRoutes = require('./routes/catalogPilotRoutes');
const orderRoutes = require('./routes/orderRoutes');
const orderReturnRoutes = require('./routes/orderReturnRoutes');
const paymentRoutes = require('./routes/paymentRoutes');
const couponRoutes = require('./routes/couponRoutes');
const earningsRoutes = require('./routes/earningsRoutes');
const priceChangeRoutes = require('./routes/priceChangeRoutes');
const systemRoutes = require('./routes/systemRoutes');
const supportRoutes = require('./routes/supportRoutes');
const { errorHandler } = require('./middleware/errorHandler');
const { systemMonitor, getMetrics } = require('./middleware/monitoring');
const { startDatabaseMonitor } = require('./utils/dbMonitor');
const { initializeCacheStore } = require('./utils/cacheStore');
const { ensureSearchIndexes } = require('./utils/searchIndexBootstrap');
const { initSentry, attachSentryErrorHandler } = require('./utils/sentry');
const { createRedisRateLimitStore } = require('./utils/redisRateLimitStore');
const chatSocket = require('./socket/chatSocket');
const { cleanupOldNotifications } = require('./controllers/socialController');
const cleanupExpiredStatuses = require('./utils/statusCleanup');
const cleanupExpiredMessages = require('./jobs/cleanupExpiredMessages');
const publishScheduledContent = require('./jobs/publishScheduledContent');
const cleanupExpiredGuests = require('./jobs/cleanupExpiredGuests');
const { startPendingPaymentExpiryJob } = require('./jobs/expirePendingPayments');
const { startCheckoutExpiry } = require('./services/catalogCheckoutService');
const { startBackInStockAlerts } = require('./services/backInStockAlerts');
const { getBackgroundQueueStatus, initializeBackgroundQueues } = require('./jobs/queueService');
const { logWarn } = require('./utils/safeErrorLog');

const app = express();
const server = http.createServer(app);
app.set('trust proxy', process.env.NODE_ENV === 'production' ? 1 : 0);
const zohoOAuthSetupEnabled = process.env.ZOHO_OAUTH_SETUP_ENABLED === 'true' && process.env.NODE_ENV !== 'production';
initSentry({ app });

initializeCacheStore().catch((error) => {
  console.warn('[cache] Initialization warning:', error?.message || error);
});
const splitEnvList = (value = '') =>
  String(value || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

const normalizeCorsOrigin = (value = '') => {
  const trimmed = String(value || '').trim();
  if (!trimmed) return '';

  try {
    const parsed = new URL(trimmed);
    if (!['http:', 'https:', 'capacitor:'].includes(parsed.protocol)) return '';
    if (!parsed.host) return '';
    return `${parsed.protocol}//${parsed.host}`;
  } catch (error) {
    return '';
  }
};

const compactUnique = (values = []) => [...new Set(values.filter(Boolean))];

const configuredOrigins = [
  process.env.APP_URL,
  process.env.FRONTEND_URL,
  process.env.FRONTEND_URL_PROD,
  process.env.PUBLIC_SITE_URL,
  process.env.BACKEND_PUBLIC_URL,
  ...splitEnvList(process.env.CORS_ALLOWED_ORIGINS),
];

const developmentOrigins = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://192.168.0.101:3000',
  'http://localhost:5000',
  'https://localhost',
  'capacitor://localhost',
];

const allowedOrigins = compactUnique([
  ...configuredOrigins,
  ...(process.env.NODE_ENV === 'production' ? [] : developmentOrigins),
].map(normalizeCorsOrigin));

const allowedOriginSet = new Set(allowedOrigins);

const corsOrigin = (origin, callback) => {
  if (!origin) return callback(null, true);

  const normalized = normalizeCorsOrigin(origin);
  if (normalized && allowedOriginSet.has(normalized)) {
    return callback(null, true);
  }
  if (isPreviewMode && normalized && /\.run\.app$/i.test(new URL(normalized).hostname)) {
    return callback(null, true);
  }

  return callback(null, false);
};

const toWebSocketOrigin = (origin = '') => {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol === 'https:') return `wss://${parsed.host}`;
    if (parsed.protocol === 'http:') return `ws://${parsed.host}`;
  } catch (error) {
    return '';
  }
  return '';
};

const livekitWsOrigin = (() => {
  const wsUrl = String(process.env.LIVEKIT_WS_URL || '').trim();
  if (!wsUrl) return '';
  try {
    const parsed = new URL(wsUrl);
    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') return '';
    return `${parsed.protocol}//${parsed.host}`;
  } catch (error) {
    return '';
  }
})();

const livekitHttpOrigin = livekitWsOrigin
  ? livekitWsOrigin.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:')
  : '';

const cspDirectives = {
  defaultSrc: ["'self'"],
  baseUri: ["'self'"],
  objectSrc: ["'none'"],
  frameAncestors: isPreviewMode ? ["'self'", 'https:', 'http:'] : ["'none'"],
  formAction: ["'self'"],
  scriptSrc: ["'self'", ...(isPreviewMode ? ["'unsafe-inline'"] : []), ...allowedOrigins, 'https://checkout.razorpay.com', 'https://telegram.org'],
  scriptSrcAttr: ["'none'"],
  styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
  fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
  imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
  mediaSrc: ["'self'", 'data:', 'blob:', 'https:'],
  frameSrc: [
    "'self'",
    'https://checkout.razorpay.com',
    'https://api.razorpay.com',
    'https://www.youtube.com',
    'https://www.youtube-nocookie.com',
    'https://player.vimeo.com',
    'https://oauth.telegram.org',
    'https://telegram.org',
  ],
  connectSrc: [
    "'self'",
    ...(isPreviewMode ? ['https:', 'wss:', 'ws:'] : []),
    ...allowedOrigins,
    ...allowedOrigins.map(toWebSocketOrigin).filter(Boolean),
    livekitHttpOrigin,
    livekitWsOrigin,
    'https://checkout.razorpay.com',
    'https://api.razorpay.com',
    ...splitEnvList(process.env.CSP_CONNECT_SRC),
  ].filter(Boolean),
  manifestSrc: ["'self'"],
  workerSrc: ["'self'", 'blob:'],
  upgradeInsecureRequests: null,
};

['SCRIPT', 'STYLE', 'IMG', 'MEDIA', 'FRAME', 'FONT'].forEach((type) => {
  const key = `${type.toLowerCase()}Src`;
  const envKey = `CSP_${type}_SRC`;
  cspDirectives[key] = [...cspDirectives[key], ...splitEnvList(process.env[envKey])];
});

const toPositiveInt = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    credentials: true
  }
});

const jsonBodyLimit = process.env.REQUEST_JSON_LIMIT || '1mb';
const urlencodedBodyLimit = process.env.REQUEST_URLENCODED_LIMIT || '256kb';
const webhookRawBodyLimit = process.env.WEBHOOK_RAW_BODY_LIMIT || '128kb';
const urlencodedParameterLimit = toPositiveInt(process.env.REQUEST_URLENCODED_PARAMETER_LIMIT, 1000);
const publicUploadsPath = path.resolve(process.env.PUBLIC_UPLOAD_DIR || path.join(__dirname, 'uploads'));

// Middleware
app.use(cors({ 
  origin: corsOrigin,
  credentials: true 
}));
app.use('/api/payments/webhook/razorpay', express.raw({ type: 'application/json', limit: webhookRawBodyLimit }));
app.use('/api/catalog-pilot/webhooks/razorpay', express.raw({ type: 'application/json', limit: webhookRawBodyLimit, inflate: false }));
app.use(express.json({ limit: jsonBodyLimit }));
app.use(express.urlencoded({
  extended: true,
  limit: urlencodedBodyLimit,
  parameterLimit: urlencodedParameterLimit
}));
app.use(compression());

const exposeInternalErrors = process.env.EXPOSE_INTERNAL_ERRORS === 'true';
const genericServerErrorMessage = 'Internal server error';

const sanitizeServerErrorBody = (body) => {
  if (exposeInternalErrors || body === undefined || body === null) return body;

  if (Buffer.isBuffer(body)) return Buffer.from(genericServerErrorMessage);
  if (typeof body === 'string') return genericServerErrorMessage;

  if (typeof body === 'object') {
    const sanitized = Array.isArray(body) ? [...body] : { ...body };
    if ('message' in sanitized) sanitized.message = genericServerErrorMessage;
    if ('error' in sanitized) {
      if (typeof sanitized.error === 'string') sanitized.error = genericServerErrorMessage;
      else delete sanitized.error;
    }
    delete sanitized.stack;
    delete sanitized.details;
    if (!('message' in sanitized) && !('error' in sanitized)) {
      sanitized.message = genericServerErrorMessage;
    }
    return sanitized;
  }

  return genericServerErrorMessage;
};

app.use((req, res, next) => {
  const originalJson = res.json.bind(res);
  const originalSend = res.send.bind(res);
  let sendingJson = false;

  res.json = (body) => {
    sendingJson = true;
    try {
      return originalJson(res.statusCode >= 500 ? sanitizeServerErrorBody(body) : body);
    } finally {
      sendingJson = false;
    }
  };
  res.send = (body) => {
    if (sendingJson) return originalSend(body);
    return originalSend(res.statusCode >= 500 ? sanitizeServerErrorBody(body) : body);
  };

  next();
});

// Security middleware
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: cspDirectives,
    },
    frameguard: isPreviewMode ? false : { action: 'sameorigin' },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    hsts:
      process.env.NODE_ENV === 'production'
        ? { maxAge: 60 * 60 * 24 * 180, includeSubDomains: true, preload: false }
        : false
  })
);
app.use(mongoSanitize());

const toNonNegativeInt = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

const authRateLimitWindowMs = toPositiveInt(process.env.AUTH_RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000);
const authRateLimitMax = toPositiveInt(process.env.AUTH_RATE_LIMIT_MAX, 12);
const apiRateLimitWindowMs = toPositiveInt(process.env.API_RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000);
const rateLimitFailOpen =
  process.env.NODE_ENV !== 'production' && process.env.RATE_LIMIT_FAIL_OPEN === 'true';

const getRetryAfterSeconds = (req, fallbackMs) => {
  const resetTime = req.rateLimit?.resetTime;
  const resetMs = resetTime instanceof Date ? resetTime.getTime() : Number(resetTime);
  const resetSeconds = Number.isFinite(resetMs) ? Math.ceil((resetMs - Date.now()) / 1000) : 0;
  return Math.max(1, resetSeconds || Math.ceil(fallbackMs / 1000));
};

const createRateLimitHandler = (message, fallbackMs) => (req, res) => {
  const retryAfterSeconds = getRetryAfterSeconds(req, fallbackMs);
  res.set('Retry-After', String(retryAfterSeconds));
  return res.status(429).json({
    success: false,
    message,
    retryAfterSeconds
  });
};

const createLimiterOptions = ({ windowMs, max, message, prefix }) => {
  const store = createRedisRateLimitStore({ prefix, windowMs });
  return {
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    passOnStoreError: Boolean(store) && rateLimitFailOpen,
    handler: createRateLimitHandler(message, windowMs),
    ...(store ? { store } : {})
  };
};

const authLimiter = rateLimit({
  ...createLimiterOptions({
    windowMs: authRateLimitWindowMs,
    max: authRateLimitMax,
    message: 'Too many authentication attempts. Please try again later.',
    prefix: 'auth'
  })
});

const authLimiterExceptSessionHydration = (req, res, next) => {
  if (req.method === 'GET' && req.path === '/me') {
    return next();
  }

  return authLimiter(req, res, next);
};

const apiLimiter = rateLimit({
  ...createLimiterOptions({
    windowMs: apiRateLimitWindowMs,
    max: toPositiveInt(process.env.API_RATE_LIMIT_MAX, 180),
    message: 'Too many requests. Please wait a moment and try again.',
    prefix: 'api'
  })
});

const realtimeLimiter = rateLimit({
  ...createLimiterOptions({
    windowMs: apiRateLimitWindowMs,
    max: toPositiveInt(process.env.REALTIME_API_RATE_LIMIT_MAX, 1200),
    message: 'Chat is receiving too many requests. Please wait a moment and try again.',
    prefix: 'realtime'
  })
});

const voiceUploadLimiter = rateLimit({
  ...createLimiterOptions({
    windowMs: apiRateLimitWindowMs,
    max: toPositiveInt(process.env.VOICE_UPLOAD_RATE_LIMIT_MAX, 60),
    message: 'Too many voice messages. Please wait a moment and try again.',
    prefix: 'voice'
  })
});

app.use(systemMonitor);
app.use('/uploads', express.static(publicUploadsPath, {
  dotfiles: 'deny',
  fallthrough: false,
  immutable: false,
  maxAge: '1h',
  setHeaders: (res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      "sandbox; default-src 'none'; img-src 'self' data: blob:; media-src 'self' data: blob:; object-src 'none'; script-src 'none'; style-src 'none'; base-uri 'none'; form-action 'none'"
    );
  }
}));

// Resolve built frontend static directory (supports both monorepo redirect/build and backend/build)
const frontendBuildCandidates = [
  path.join(__dirname, '..', 'redirect', 'build'),
  path.join(__dirname, 'build'),
];
const frontendBuildPath = frontendBuildCandidates.find((candidate) =>
  fs.existsSync(path.join(candidate, 'index.html'))
);

if (frontendBuildPath) {
  app.use((req, res, next) => {
    if (req.path.toLowerCase().endsWith('.map')) {
      return res.status(404).send('Not found');
    }
    return next();
  });
  app.use(express.static(frontendBuildPath, {
    dotfiles: 'deny',
    index: false,
    fallthrough: true,
    immutable: false,
    maxAge: '1h',
    setHeaders: (res, filePath) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const fileName = path.basename(filePath).toLowerCase();
      if (['asset-manifest.json', 'manifest.json', 'service-worker.js'].includes(fileName)) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    }
  }));
  console.log('✅ Serving static files from:', frontendBuildPath);
}

// Test routes
app.get('/api', (req, res) => {
  res.send('✅ API is running!');
});

if (process.env.NODE_ENV !== 'production') {
  app.get('/api/test', (req, res) => {
    res.json({ success: true, message: 'Backend is working!', timestamp: new Date() });
  });
}

// Public health endpoints for uptime probes and platform monitors
app.get('/health', (req, res) => {
  const commit = process.env.RENDER_GIT_COMMIT;
  res.status(200).json({
    status: 'ok',
    service: 'lekhon-backend',
    ...(/^[a-f0-9]{40}$/.test(commit) && { commit }),
    timestamp: new Date().toISOString()
  });
});

app.get('/ready', (req, res) => {
  const metrics = getMetrics();
  const queue = getBackgroundQueueStatus();
  const isReady = metrics.database === 'connected' && queue.ready;

  res.status(isReady ? 200 : 503).json({
    status: isReady ? 'ready' : 'not-ready',
    service: 'lekhon-backend',
    timestamp: new Date().toISOString(),
    checks: {
      database: metrics.database,
      queue: queue.ready ? 'ready' : queue.redisStatus
    }
  });
});

// SEO + crawler routes
app.use('/', seoRoutes);

// Graceful offline-database fallback for preview mode when MongoDB is not connected
app.use('/api', (req, res, next) => {
  if (mongoose.connection.readyState === 1) return next();
  if (req.path === '/' || req.path === '' || req.path === '/test' || req.path.startsWith('/widgets')) {
    return next();
  }
  if (req.path === '/auth/me') {
    return res.status(401).json({ success: false, message: 'Not authenticated' });
  }
  if (req.method === 'POST' && (req.path === '/guest/track' || req.path.endsWith('/click'))) {
    return res.status(200).json({ success: true, offlinePreview: true });
  }
  if (req.method === 'GET') {
    const p = req.path;
    if (p.startsWith('/blogs')) {
      return res.json({ success: true, offlinePreview: true, blogs: [], pagination: { total: 0, page: 1, pages: 1 } });
    }
    if (p.startsWith('/articles')) {
      return res.json({ success: true, offlinePreview: true, articles: [], pagination: { total: 0, page: 1, pages: 1 } });
    }
    if (p.startsWith('/shorts')) {
      return res.json({ success: true, offlinePreview: true, shorts: [], pagination: { total: 0, page: 1, pages: 1 } });
    }
    if (p.startsWith('/marketplace/wishlist')) {
      return res.json({ success: true, offlinePreview: true, wishlist: [], items: [] });
    }
    if (p.startsWith('/marketplace/cart')) {
      return res.json({ success: true, offlinePreview: true, cart: { items: [] }, items: [] });
    }
    if (p.startsWith('/marketplace/suggestions')) {
      return res.json({ success: true, offlinePreview: true, suggestions: [] });
    }
    if (p.startsWith('/marketplace/personalization')) {
      return res.json({ success: true, offlinePreview: true, categories: [], tags: [], recommendations: [] });
    }
    if (p.startsWith('/marketplace')) {
      return res.json({ success: true, offlinePreview: true, products: [], total: 0, page: 1, pages: 1 });
    }
    if (p.startsWith('/users/statuses')) {
      return res.json({ success: true, offlinePreview: true, statuses: [], preferences: {} });
    }
    if (p.startsWith('/social/notifications')) {
      return res.json({ success: true, offlinePreview: true, notifications: [], unreadCount: 0 });
    }
    if (p.startsWith('/search')) {
      return res.json({ success: true, offlinePreview: true, results: [], blogs: [], articles: [], shorts: [], users: [], products: [] });
    }
    if (p.startsWith('/comments')) {
      return res.json({ success: true, offlinePreview: true, comments: [] });
    }
    return res.json({ success: true, offlinePreview: true, data: [], items: [] });
  }
  return res.status(503).json({
    success: false,
    offlinePreview: true,
    message: 'Database is offline in preview mode. Configure MONGODB_URI to enable write operations.'
  });
});

// Routes
if (zohoOAuthSetupEnabled) {
  app.use('/api/auth/zoho', authLimiter, require('./routes/zohoAuth'));
}
app.use('/api/auth', authLimiterExceptSessionHydration, authRoutes);
app.use('/api/users', apiLimiter, userRoutes);
app.use('/api/blogs', apiLimiter, blogRoutes);
app.use('/api/articles', apiLimiter, articleRoutes);
app.use('/api/shorts', apiLimiter, shortRoutes);
app.use('/api/comments', apiLimiter, commentRoutes);
app.use('/api/social', apiLimiter, socialRoutes);
app.use('/api/external', apiLimiter, apiRoutes);
app.use('/api/ai', apiLimiter, aiRoutes);
app.use('/api/admin', apiLimiter, adminRoutes);
app.use('/api/guest', apiLimiter, guestRoutes);
app.use('/api/messages', realtimeLimiter, messageRoutes);
app.use('/api/voice', voiceUploadLimiter, voiceRoutes);
app.use('/api/files', apiLimiter, fileRoutes);
app.use('/api/groups', realtimeLimiter, groupRoutes);
app.use('/api/calls', realtimeLimiter, callRoutes);
app.use('/api/livekit', realtimeLimiter, livekitRoutes);
app.use('/api/drafts', apiLimiter, draftRoutes);
app.use('/api/chatbot', apiLimiter, chatbotRoutes);
app.use('/api/search', apiLimiter, searchRoutes);
app.use('/api/template-presets', apiLimiter, templatePresetRoutes);
app.use('/api/widgets', apiLimiter, widgetRoutes);
app.use('/api/system', apiLimiter, systemRoutes);
app.use('/api/support', apiLimiter, supportRoutes);
app.use('/api/seller', apiLimiter, sellerRoutes);
app.use('/api/seller', apiLimiter, earningsRoutes);
app.use('/api/marketplace', apiLimiter, productRoutes);
app.use('/api/catalog-pilot', apiLimiter, catalogPilotRoutes);
app.use('/api/orders', apiLimiter, orderRoutes);
app.use('/api/order-returns', apiLimiter, orderReturnRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/coupons', apiLimiter, couponRoutes);
app.use('/api/price-changes', apiLimiter, priceChangeRoutes);

app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    message: 'API endpoint not found'
  });
});

// SPA fallback - MUST be AFTER all API routes
app.get('*', (req, res) => {
  const activeBuildPath = frontendBuildPath || frontendBuildCandidates.find((candidate) =>
    fs.existsSync(path.join(candidate, 'index.html'))
  );
  if (activeBuildPath) {
    const indexPath = path.join(activeBuildPath, 'index.html');
    if (fs.existsSync(indexPath)) {
      return res.sendFile(indexPath);
    }
  }
  if (process.env.NODE_ENV === 'production') {
    console.error('❌ Frontend build not found in redirect/build or backend/build');
    return res.status(500).send('Frontend build not found. Please check build logs.');
  }
  return res.send('✅ Server is running in development mode!');
});

// Error handler
attachSentryErrorHandler(app);
app.use(errorHandler);

// Initialize Socket.io
const onlineUsers = new Map();
app.set('onlineUsers', onlineUsers);
chatSocket(io, onlineUsers);

// Make io accessible globally for notifications
app.set('io', io);

const listenPort = toPositiveInt(process.env.PORT, 3000);
let backgroundJobsStarted = false;

const startBackgroundServices = async () => {
  if (backgroundJobsStarted) return;
  backgroundJobsStarted = true;

  try {
    await ensureSearchIndexes();
  } catch (indexError) {
    console.warn('[search] Failed to ensure text indexes:', indexError?.message || indexError);
  }

  try {
    await initializeBackgroundQueues({ startWorkers: process.env.QUEUE_START_WORKERS_IN_API !== 'false' });
  } catch (queueError) {
    if (process.env.NODE_ENV === 'production') throw queueError;
    console.warn('[queue] Failed to initialize background queues:', queueError?.message || queueError);
  }

  try {
    const { scheduleJob } = require('./jobs/autoCompleteOrders');
    await scheduleJob();
  } catch (scheduleError) {
    logWarn('[autoCompleteOrders] Failed to initialize scheduler:', scheduleError);
    if (process.env.NODE_ENV === 'production') throw scheduleError;
  }

  startPendingPaymentExpiryJob();
  startCheckoutExpiry();
  startBackInStockAlerts(io);

  // Auto-cleanup old notifications every hour
  setInterval(cleanupOldNotifications, 60 * 60 * 1000);
  cleanupOldNotifications();
  console.log('✅ Notification auto-cleanup scheduled');

  // Auto-cleanup expired statuses every hour
  setInterval(cleanupExpiredStatuses, 60 * 60 * 1000);
  cleanupExpiredStatuses();
  console.log('✅ Status auto-cleanup scheduled');

  // Start Cloudinary cleanup cron job
  cleanupExpiredMessages();
  console.log('✅ Message Cloudinary cleanup scheduled');

  // Start scheduled content publish job
  publishScheduledContent(io);
  console.log('✅ Scheduled content publish job started');

  // Start guest user cleanup job
  cleanupExpiredGuests();
  console.log('✅ Guest user cleanup job started');

  // Start database size monitor
  startDatabaseMonitor();
};

// MongoDB connection
const mongoConnectionOptions = {
  maxPoolSize: toPositiveInt(process.env.MONGODB_MAX_POOL_SIZE, 80),
  minPoolSize: toNonNegativeInt(process.env.MONGODB_MIN_POOL_SIZE, 0),
  maxIdleTimeMS: toPositiveInt(process.env.MONGODB_MAX_IDLE_TIME_MS, 60 * 1000),
  waitQueueTimeoutMS: toPositiveInt(process.env.MONGODB_WAIT_QUEUE_TIMEOUT_MS, 10 * 1000),
  serverSelectionTimeoutMS: toPositiveInt(
    process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
    hasConfiguredMongoUri ? 10 * 1000 : 2500
  ),
  socketTimeoutMS: toPositiveInt(process.env.MONGODB_SOCKET_TIMEOUT_MS, 45 * 1000)
};

// Start HTTP server immediately so frontend preview and health endpoints are reachable even if MongoDB is offline
server.listen(listenPort, '0.0.0.0', () => {
  console.log(`✅ Server running on port ${listenPort}`);
  console.log(`✅ Server accessible at http://0.0.0.0:${listenPort}`);
  console.log('✅ Socket.io initialized');
});

mongoose.connect(process.env.MONGODB_URI, mongoConnectionOptions)
  .then(async () => {
    console.log('✅ MongoDB connected');
    await startBackgroundServices();
  })
  .catch((err) => {
    if (!isPreviewMode) {
      console.error('❌ MongoDB connection error:', err);
      process.exit(1);
    }
    console.warn('[AI Studio] MongoDB not connected — running in preview mode with offline fallback:', err?.message || err);
  });



