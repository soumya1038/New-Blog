const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotApiIdempotencyRecord = require('../models/BotApiIdempotencyRecord');
const BotDirectChat = require('../models/BotDirectChat');
const BotInstallation = require('../models/BotInstallation');
const BotTokenCredential = require('../models/BotTokenCredential');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationTopic = require('../models/ConversationTopic');
const Message = require('../models/Message');
const { encrypt, decrypt } = require('../utils/encryption');
const { isChatPhase7FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  encryptBotReplyMarkup,
  hasCallbackButtons,
  materializeBotReplyMarkup,
  normalizeBotReplyMarkup,
  replyMarkupForDelivery,
} = require('../utils/botReplyMarkup');
const { validateTextMessageContent } = require('../utils/messageValidation');
const {
  allocateConversationSequence,
} = require('./conversationFoundationService');
const {
  upsertMessageSearchIndex,
} = require('./chatSearchIndexService');
const {
  botError,
  retentionDate,
  runBotTransaction,
} = require('./botFoundationService');
const {
  assertBotTargetAllowed,
} = require('./botGovernanceService');

const requireFeature = () => {
  if (!isChatPhase7FeatureEnabled('botActions')) {
    throw botError(404, 'Bot actions are not enabled', 'FEATURE_DISABLED');
  }
};
const normalizeObjectId = (value, label) => {
  if (!mongoose.isValidObjectId(value)) {
    throw botError(400, `Invalid ${label}`, 'BOT_ACTION_TARGET_INVALID');
  }
  return new mongoose.Types.ObjectId(String(value));
};
const normalizeIdempotencyKey = value => {
  const key = String(value || '').trim();
  if (
    !key
    || key.length > 160
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(key)
  ) {
    throw botError(
      400,
      'A valid Idempotency-Key header is required',
      'BOT_IDEMPOTENCY_KEY_INVALID'
    );
  }
  return key;
};
const hashIdempotencyKey = ({ botId, method, key }) => crypto
  .createHmac('sha256', getActionHmacSecret())
  .update(`${botId}:${method}:${key}`, 'utf8')
  .digest('hex');
const getActionHmacSecret = () => {
  const secret = String(process.env.CHAT_BOT_TOKEN_PEPPER || '');
  if (secret.length < 32) {
    throw botError(
      503,
      'Bot action hashing is not configured',
      'BOT_ACTION_HASH_NOT_CONFIGURED'
    );
  }
  return secret;
};
const hashActionRequest = ({ botId, method, requestShape }) => crypto
  .createHmac('sha256', getActionHmacSecret())
  .update(
    `bot-action-request:v1:${botId}:${method}:${JSON.stringify(requestShape)}`,
    'utf8'
  )
  .digest('hex');
const getExpiry = conversation => {
  if (
    conversation.retention?.mode === 'auto_delete'
    && Number(conversation.retention?.seconds) > 0
  ) {
    return new Date(
      Date.now() + Number(conversation.retention.seconds) * 1000
    );
  }
  return null;
};
const serializeBotMessage = message => ({
  message_id: String(message._id),
  conversation_id: String(message.conversation),
  sequence: message.sequence,
  topic_id: message.topic ? String(message.topic) : null,
  topic_key: message.topicKey || null,
  topic_sequence: message.topicSequence || null,
  sender: {
    type: 'bot',
    bot_id: message.botAuthor.botId,
    username: message.botAuthor.username,
    display_name: message.botAuthor.displayName,
    verification_status: message.botAuthor.verificationStatus,
    automated: true,
  },
  type: message.type,
  text: message.encrypted ? decrypt(message.content) : message.content,
  reply_markup: replyMarkupForDelivery(message.botReplyMarkupEncrypted),
  created_at: message.createdAt,
});
const validateCredentialInTransaction = async ({
  credentialId,
  botId,
  session,
}) => {
  const credential = await BotTokenCredential.findOne({
    _id: credentialId,
    bot: botId,
    status: 'active',
    expiresAt: { $gt: new Date() },
    scopes: 'messages:write',
  }).session(session);
  if (!credential) {
    throw botError(401, 'Bot credential is no longer authorized', 'BOT_TOKEN_INVALID');
  }
  return credential;
};

const sendBotTextMessage = async ({
  bot,
  credential,
  idempotencyKey,
  conversationId,
  topicId = null,
  text,
  replyMarkup = null,
}) => {
  requireFeature();
  const safeKey = normalizeIdempotencyKey(idempotencyKey);
  const safeConversationId = normalizeObjectId(conversationId, 'conversation');
  const safeTopicId = topicId
    ? normalizeObjectId(topicId, 'topic')
    : null;
  const validation = validateTextMessageContent(text);
  if (validation.error) {
    throw botError(400, validation.error, 'BOT_MESSAGE_CONTENT_INVALID');
  }
  const normalizedReplyMarkup = normalizeBotReplyMarkup(replyMarkup);
  const requestShape = {
    conversationId: String(safeConversationId),
    topicId: safeTopicId ? String(safeTopicId) : null,
    text: validation.value,
    replyMarkup: normalizedReplyMarkup,
  };
  const requestHash = hashActionRequest({
    botId: bot.botId,
    method: 'send_message',
    requestShape,
  });
  const keyHash = hashIdempotencyKey({
    botId: bot.botId,
    method: 'send_message',
    key: safeKey,
  });
  return runBotTransaction(async session => {
    const currentBot = await BotAccount.findOne({
      _id: bot._id,
      status: 'active',
      allowedScopes: 'messages:write',
    }).session(session);
    if (!currentBot) {
      throw botError(403, 'Bot is not authorized to send messages', 'BOT_ACTION_SCOPE_REQUIRED');
    }
    if (
      hasCallbackButtons(normalizedReplyMarkup)
      && !currentBot.allowedScopes.includes('callbacks:answer')
    ) {
      throw botError(
        403,
        'Bot callback scope is required for callback buttons',
        'BOT_CALLBACK_SCOPE_REQUIRED'
      );
    }
    const currentCredential = await validateCredentialInTransaction({
      credentialId: credential._id,
      botId: currentBot._id,
      session,
    });
    const existingReceipt = await BotApiIdempotencyRecord.findOne({
      bot: currentBot._id,
      method: 'send_message',
      idempotencyKeyHash: keyHash,
    }).session(session);
    if (existingReceipt && existingReceipt.requestHash !== requestHash) {
      throw botError(409, 'Idempotency key was used for a different request', 'BOT_IDEMPOTENCY_CONFLICT');
    }
    const conversation = await Conversation.findOne({
      _id: safeConversationId,
      status: 'active',
      type: { $in: ['group', 'forum', 'bot'] },
    }).session(session);
    if (!conversation) {
      throw botError(404, 'Conversation not found', 'BOT_ACTION_TARGET_INVALID');
    }
    let installation = null;
    let directChat = null;
    let audienceType = 'active_conversation_members';
    let audienceUserIds = null;
    if (conversation.type === 'bot') {
      if (
        !isChatPhase7FeatureEnabled('botDirectChats')
        || safeTopicId
      ) {
        throw botError(
          403,
          'Direct bot chat is unavailable',
          'BOT_DIRECT_CHAT_SEND_NOT_ALLOWED'
        );
      }
      directChat = await BotDirectChat.findOne({
        bot: currentBot._id,
        conversation: conversation._id,
        status: 'active',
      })
        .select('+user')
        .session(session);
      if (!directChat) {
        throw botError(
          403,
          'Direct bot chat is not active',
          'BOT_DIRECT_CHAT_SEND_NOT_ALLOWED'
        );
      }
      audienceType = 'explicit';
      audienceUserIds = [String(directChat.user)];
    } else {
      if (!currentBot.allowedScopes.includes('groups:write')) {
        throw botError(
          403,
          'Bot is not authorized to send group messages',
          'BOT_ACTION_SCOPE_REQUIRED'
        );
      }
      installation = await BotInstallation.findOne({
        bot: currentBot._id,
        conversation: conversation._id,
        status: 'active',
        'permissions.sendMessages': true,
      }).session(session);
      if (!installation) {
        throw botError(
          403,
          'Bot does not have send permission in this group',
          'BOT_INSTALLATION_SEND_PERMISSION_REQUIRED'
        );
      }
    }
    await assertBotTargetAllowed({
      bot: currentBot,
      userId: directChat?.user || null,
      conversationId: conversation._id,
      conversationType: conversation.type,
      session,
    });
    let topic = null;
    let topicSequence = null;
    if (safeTopicId) {
      const topicQuery = {
        _id: safeTopicId,
        conversation: conversation._id,
        status: 'open',
        ...(installation.permissions.manageMessages ? {} : { postingRole: 'member' }),
      };
      topic = existingReceipt
        ? await ConversationTopic.findOne(topicQuery).session(session)
        : await ConversationTopic.findOneAndUpdate(topicQuery, {
          $inc: { lastSequence: 1, messageCount: 1 },
          $set: { lastMessageAt: new Date() },
        }, { returnDocument: 'after', session });
      if (!topic) {
        throw botError(
          403,
          'Bot cannot post in this topic',
          'BOT_TOPIC_SEND_PERMISSION_REQUIRED'
        );
      }
      topicSequence = topic.lastSequence;
    }
    if (existingReceipt) {
      const existingMessage = await Message.findOne({
        _id: existingReceipt.resource,
        conversation: conversation._id,
        topic: safeTopicId,
        botSender: currentBot._id,
        senderType: 'bot',
        type: 'text',
        deletedForEveryone: { $ne: true },
      }).select('+botReplyMarkupEncrypted').session(session);
      if (!existingMessage) {
        throw botError(409, 'Idempotent bot message is unavailable', 'BOT_IDEMPOTENCY_RESOURCE_MISSING');
      }
      return { message: serializeBotMessage(existingMessage), idempotentReplay: true };
    }
    const sequence = await allocateConversationSequence({
      conversationId: conversation._id,
      session,
    });
    const storedReplyMarkup = materializeBotReplyMarkup(
      normalizedReplyMarkup
    );
    const storedClientId = `bot:${currentBot.botId}:${keyHash.slice(0, 64)}`;
    const [message] = await Message.create([{
      sender: null,
      senderType: 'bot',
      botSender: currentBot._id,
      botAuthor: {
        botId: currentBot.botId,
        username: currentBot.username,
        displayName: currentBot.displayName,
        verificationStatus: currentBot.verificationStatus,
        automated: true,
      },
      group: installation?.legacyGroup || null,
      conversation: conversation._id,
      sequence,
      topic: topic?._id || null,
      topicKey: topic?.key || '',
      topicSequence,
      clientMessageId: storedClientId,
      type: 'text',
      content: encrypt(validation.value),
      encrypted: true,
      botReplyMarkupEncrypted: encryptBotReplyMarkup(storedReplyMarkup),
      botReplyMarkupVersion: storedReplyMarkup ? 1 : null,
      version: 0,
      expiresAt: getExpiry(conversation),
    }], { session });
    await upsertMessageSearchIndex({
      message,
      content: validation.value,
      session,
    });
    await ChatOutboxEvent.create([{
      eventId: crypto.randomUUID(),
      aggregateType: 'message',
      aggregateId: message._id,
      conversation: conversation._id,
      conversationSequence: sequence,
      audienceType,
      eventType: 'message.created',
      payload: {
        messageId: message._id,
        conversationId: conversation._id,
        sequence,
        topicKey: topic?.key || '',
        topicSequence,
        actorType: 'bot',
        botId: currentBot.botId,
        hasReplyMarkup: Boolean(storedReplyMarkup),
        ...(audienceUserIds ? { audienceUserIds } : {}),
        version: 0,
      },
    }], { session });
    if (directChat) {
      await BotDirectChat.updateOne(
        { _id: directChat._id, status: 'active' },
        { $set: { lastBotMessageAt: message.createdAt } },
        { session }
      );
    }
    await BotApiIdempotencyRecord.create([{
      recordId: crypto.randomUUID(),
      bot: currentBot._id,
      method: 'send_message',
      idempotencyKeyHash: keyHash,
      requestHash,
      tokenCredential: currentCredential._id,
      resourceType: 'message',
      resource: message._id,
      retentionReviewAt: retentionDate(),
    }], { session });
    return {
      message: serializeBotMessage(message),
      idempotentReplay: false,
    };
  });
};

module.exports = {
  sendBotTextMessage,
  hashActionRequest,
  hashIdempotencyKey,
  normalizeIdempotencyKey,
};
