const {
  authenticateBotToken,
} = require('../services/botFoundationService');
const {
  consumeBotQuota,
} = require('../services/botQuotaService');

const requireBotScopes = (...requiredScopes) => async (req, res, next) => {
  try {
    const { bot, credential } = await authenticateBotToken({
      authorization: req.headers.authorization,
      requiredScopes,
    });
    req.bot = bot;
    req.botCredential = credential;
    next();
  } catch (error) {
    res.status(error.statusCode || 401).json({
      success: false,
      message: error.statusCode && error.statusCode < 500
        ? error.message
        : 'Bot authentication failed',
      code: error.code || 'BOT_AUTHENTICATION_FAILED',
    });
  }
};

const requireBotQuota = ({
  method,
  quotaType = 'requests',
}) => async (req, res, next) => {
  try {
    if (!req.bot) {
      return res.status(500).json({
        ok: false,
        error: {
          code: 'BOT_QUOTA_AUTH_ORDER_INVALID',
          message: 'Bot quota authentication order is invalid',
        },
      });
    }
    const quota = await consumeBotQuota({
      bot: req.bot,
      method,
      quotaType,
    });
    res.set({
      'X-Bot-RateLimit-Limit': String(quota.limit),
      'X-Bot-RateLimit-Remaining': String(quota.remaining),
      'X-Bot-RateLimit-Reset': String(quota.retryAfterSeconds),
      'X-Bot-RateLimit-Scope': quota.quotaType,
      'X-Bot-RateLimit-Store': quota.distributed ? 'distributed' : 'local',
    });
    return next();
  } catch (error) {
    const statusCode = error.statusCode || 503;
    if (error.retryAfterSeconds) {
      res.set('Retry-After', String(error.retryAfterSeconds));
    }
    return res.status(statusCode).json({
      ok: false,
      error: {
        code: error.code || 'BOT_QUOTA_UNAVAILABLE',
        message: statusCode >= 500
          ? 'Bot quota service is unavailable'
          : error.message,
        ...(error.retryAfterSeconds
          ? { retry_after: error.retryAfterSeconds }
          : {}),
      },
    });
  }
};

module.exports = {
  requireBotQuota,
  requireBotScopes,
};
