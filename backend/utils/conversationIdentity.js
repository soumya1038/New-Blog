const crypto = require('crypto');
const mongoose = require('mongoose');

const normalizeObjectId = (value, label = 'identifier') => {
  const normalized = String(value?._id || value || '').trim().toLowerCase();
  if (!mongoose.isValidObjectId(normalized)) {
    const error = new Error(`Invalid ${label}`);
    error.statusCode = 400;
    throw error;
  }
  return normalized;
};

const hashIdentityParts = (namespace, parts) => crypto
  .createHash('sha256')
  .update([namespace, ...parts].join(':'), 'utf8')
  .digest('hex');

const buildDirectConversationKey = (leftUserId, rightUserId) => {
  const participants = [
    normalizeObjectId(leftUserId, 'direct participant'),
    normalizeObjectId(rightUserId, 'direct participant'),
  ].sort();

  if (participants[0] === participants[1]) {
    const error = new Error('Direct conversations require two different users');
    error.statusCode = 400;
    throw error;
  }

  return `direct:v1:${hashIdentityParts('direct:v1', participants)}`;
};

const buildSavedConversationKey = (userId) => {
  const normalizedUserId = normalizeObjectId(userId, 'saved-message owner');
  return `saved:v1:${hashIdentityParts('saved:v1', [normalizedUserId])}`;
};

const buildBotConversationKey = (botId, userId) => {
  const normalizedBotId = normalizeObjectId(botId, 'bot participant');
  const normalizedUserId = normalizeObjectId(userId, 'bot chat user');
  return `bot:v1:${hashIdentityParts('bot:v1', [
    normalizedBotId,
    normalizedUserId,
  ])}`;
};

module.exports = {
  buildBotConversationKey,
  buildDirectConversationKey,
  buildSavedConversationKey,
  normalizeObjectId,
};
