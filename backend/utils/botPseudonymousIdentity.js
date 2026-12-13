const crypto = require('crypto');

const getSecret = () => {
  const secret = String(process.env.CHAT_BOT_TOKEN_PEPPER || '');
  if (secret.length < 32) {
    throw Object.assign(
      new Error('Bot pseudonymous identity hashing is not configured'),
      {
        statusCode: 503,
        code: 'BOT_PSEUDONYMOUS_ID_NOT_CONFIGURED',
      }
    );
  }
  return secret;
};
const buildBotScopedUserId = ({ botId, userId }) => crypto
  .createHmac('sha256', getSecret())
  .update(`bot-scoped-user:v1:${botId}:${userId}`, 'utf8')
  .digest('base64url')
  .slice(0, 32);

module.exports = {
  buildBotScopedUserId,
};
