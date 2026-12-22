const crypto = require('crypto');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const { isChatPhase2FeatureEnabled } = require('../utils/chatFeatureFlags');

const MAX_INDEX_TOKENS = 256;
const normalizeSearchText = value => String(value || '').normalize('NFKC').toLocaleLowerCase('en-US').replace(/[^\p{L}\p{N}_]+/gu, ' ').replace(/\s+/g, ' ').trim();
const wordsForIndex = value => normalizeSearchText(value).split(' ').filter(word => word.length >= 2).slice(0, 64);
const getSecret = () => {
  const secret = String(process.env.CHAT_SEARCH_HMAC_SECRET || '');
  if (secret.length < 32) throw Object.assign(new Error('CHAT_SEARCH_HMAC_SECRET must contain at least 32 characters'), { code: 'CHAT_SEARCH_SECRET_MISSING' });
  return secret;
};
const hashToken = token => crypto.createHmac('sha256', getSecret()).update(`chat-search:v1:${token}`).digest('base64url');
const buildMessageTokenHashes = content => [...new Set(wordsForIndex(content).flatMap(word => {
  const bounded = word.slice(0, 40);
  const prefixes = [];
  for (let length = 2; length <= bounded.length; length += 1) prefixes.push(bounded.slice(0, length));
  return prefixes.map(hashToken);
}))].slice(0, MAX_INDEX_TOKENS);
const buildQueryTokenHashes = query => {
  const words = wordsForIndex(query);
  if (!words.length || words.length > 8) return [];
  return [...new Set(words.map(word => hashToken(word.slice(0, 40))))];
};
const searchableMessageText = ({ type = 'text', content = '', caption = '', fileName = '', richPayload = null }) => {
  const strings = [];
  const visit = (value, depth = 0) => {
    if (strings.join(' ').length >= 4096 || depth > 4 || value == null) return;
    if (typeof value === 'string') { strings.push(value.slice(0, 1024)); return; }
    if (Array.isArray(value)) { value.slice(0, 32).forEach(item => visit(item, depth + 1)); return; }
    if (typeof value === 'object') Object.values(value).slice(0, 32).forEach(item => visit(item, depth + 1));
  };
  visit(content); visit(caption); visit(fileName); visit(richPayload);
  return `${type} ${strings.join(' ')}`.slice(0, 4096);
};

const upsertMessageSearchIndex = async ({ message, content, session = null }) => {
  if (!isChatPhase2FeatureEnabled('search')) return null;
  const tokenHashes = buildMessageTokenHashes(content);
  if (!tokenHashes.length) {
    await ChatMessageSearchIndex.deleteOne({ message: message._id }).session(session);
    return null;
  }
  return ChatMessageSearchIndex.findOneAndUpdate(
    { message: message._id },
    {
      $set: {
        conversation: message.conversation,
        sender: message.sender || null,
        senderType: message.senderType || 'user',
        botSender: message.botSender || null,
        messageType: message.type || 'text',
        sequence: message.sequence,
        topicKey: message.topicKey || '',
        tokenHashes,
        messageCreatedAt: message.createdAt || new Date(),
      },
    },
    { upsert: true, returnDocument: 'after', session, setDefaultsOnInsert: true }
  );
};

module.exports = { normalizeSearchText, buildMessageTokenHashes, buildQueryTokenHashes, searchableMessageText, upsertMessageSearchIndex };
