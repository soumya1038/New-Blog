const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotCallbackQuery = require('../models/BotCallbackQuery');
const BotDirectChat = require('../models/BotDirectChat');
const BotInstallation = require('../models/BotInstallation');
const BotTokenCredential = require('../models/BotTokenCredential');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const { decrypt, encrypt } = require('../utils/encryption');
const {
  findCallbackButton,
} = require('../utils/botReplyMarkup');
const { isChatPhase7FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  buildBotScopedUserId,
} = require('../utils/botPseudonymousIdentity');
const {
  normalizeObjectId,
} = require('../utils/conversationIdentity');
const {
  botError,
  retentionDate,
  runBotTransaction,
} = require('./botFoundationService');
const {
  enqueueBotUpdateInTransaction,
} = require('./botUpdateService');
const {
  assertBotTargetAllowed,
} = require('./botGovernanceService');

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const requireFeature = () => {
  if (!isChatPhase7FeatureEnabled('botCallbacks')) {
    throw botError(404, 'Bot callbacks are not enabled', 'FEATURE_DISABLED');
  }
};
const callbackExpirySeconds = () => {
  const parsed = Number(process.env.CHAT_BOT_CALLBACK_EXPIRY_SECONDS);
  if (!Number.isSafeInteger(parsed)) return 600;
  return Math.max(30, Math.min(3600, parsed));
};
const callbackHmacSecret = () => {
  const secret = String(process.env.CHAT_BOT_TOKEN_PEPPER || '');
  if (secret.length < 32) {
    throw botError(
      503,
      'Bot callback hashing is not configured',
      'BOT_CALLBACK_HASH_NOT_CONFIGURED'
    );
  }
  return secret;
};
const normalizeClientInteractionId = value => {
  const id = String(value || '').trim();
  if (
    !id
    || id.length > 160
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id)
  ) {
    throw botError(
      400,
      'A valid client interaction identifier is required',
      'BOT_CALLBACK_INTERACTION_ID_INVALID'
    );
  }
  return id;
};
const normalizeButtonId = value => {
  const id = String(value || '').trim().toLowerCase();
  if (!UUID_PATTERN.test(id)) {
    throw botError(400, 'Invalid callback button', 'BOT_CALLBACK_BUTTON_INVALID');
  }
  return id;
};
const hashClientInteraction = ({
  actorUserId,
  messageId,
  clientInteractionId,
}) => crypto
  .createHmac('sha256', callbackHmacSecret())
  .update(
    `bot-callback-interaction:v1:${actorUserId}:${messageId}:${clientInteractionId}`,
    'utf8'
  )
  .digest('hex');
const normalizeAnswerText = value => {
  if (value === undefined || value === null || value === '') return '';
  const text = String(value).trim();
  if (!text || text.length > 200 || /[\0]/.test(text)) {
    throw botError(
      400,
      'Callback answer text must be 200 characters or fewer',
      'BOT_CALLBACK_ANSWER_INVALID'
    );
  }
  return text;
};
const serializeCallback = query => ({
  callback_query_id: query.callbackQueryId,
  conversation_id: String(query.conversation),
  message_id: String(query.message),
  button_id: query.buttonId,
  status: (
    query.status === 'pending'
    && query.expiresAt <= new Date()
  ) ? 'expired' : query.status,
  expires_at: query.expiresAt,
  answered_at: query.answeredAt,
});
const validateActorAccess = async ({
  conversation,
  message,
  actorUserId,
  session,
}) => {
  if (['group', 'forum'].includes(conversation.type)) {
    const [membership, installation] = await Promise.all([
      ConversationMember.findOne({
        conversation: conversation._id,
        user: actorUserId,
        status: 'active',
      }).session(session),
      BotInstallation.findOne({
        bot: message.botSender || message.viaBot,
        conversation: conversation._id,
        status: 'active',
      }).session(session),
    ]);
    if (
      !membership
      || (message.senderType === 'bot' && !installation)
    ) {
      throw botError(
        403,
        'Callback is not available in this conversation',
        'BOT_CALLBACK_NOT_AUTHORIZED'
      );
    }
    return {
      directChat: null,
      installation,
      actorProjection: {
        user_id: String(actorUserId),
      },
    };
  }
  if (['direct', 'saved'].includes(conversation.type)) {
    const membership = await ConversationMember.findOne({
      conversation: conversation._id,
      user: actorUserId,
      status: 'active',
    }).session(session);
    if (!membership) {
      throw botError(
        403,
        'Callback is not available in this conversation',
        'BOT_CALLBACK_NOT_AUTHORIZED'
      );
    }
    return {
      directChat: null,
      installation: null,
      actorProjection: {
        bot_scoped_user_id: buildBotScopedUserId({
          botId: String(message.botSender || message.viaBot),
          userId: actorUserId,
        }),
      },
    };
  }
  if (conversation.type === 'bot') {
    const directChat = await BotDirectChat.findOne({
      bot: message.botSender,
      conversation: conversation._id,
      user: actorUserId,
      status: 'active',
    })
      .select('+user')
      .session(session);
    if (!directChat) {
      throw botError(
        403,
        'Direct bot callback is not available',
        'BOT_CALLBACK_NOT_AUTHORIZED'
      );
    }
    return {
      directChat,
      installation: null,
      actorProjection: {
        chat_scoped_id: directChat.chatId,
      },
    };
  }
  throw botError(
    400,
    'Callbacks are supported only in bot and group chats',
    'BOT_CALLBACK_CONVERSATION_INVALID'
  );
};
const submitBotCallback = async ({
  messageId,
  actorUserId,
  buttonId,
  clientInteractionId,
}) => {
  requireFeature();
  const normalizedMessageId = new mongoose.Types.ObjectId(
    normalizeObjectId(messageId, 'message')
  );
  const normalizedActorId = new mongoose.Types.ObjectId(
    normalizeObjectId(actorUserId, 'user')
  );
  const normalizedButtonId = normalizeButtonId(buttonId);
  const normalizedClientId = normalizeClientInteractionId(
    clientInteractionId
  );
  const interactionHash = hashClientInteraction({
    actorUserId: normalizedActorId,
    messageId: normalizedMessageId,
    clientInteractionId: normalizedClientId,
  });
  return runBotTransaction(async session => {
    const existing = await BotCallbackQuery.findOne({
      actorUser: normalizedActorId,
      message: normalizedMessageId,
      clientInteractionHash: interactionHash,
    })
      .select('+actorUser +clientInteractionHash')
      .session(session);
    if (existing) {
      if (existing.buttonId !== normalizedButtonId) {
        throw botError(
          409,
          'Client interaction identifier was used for another button',
          'BOT_CALLBACK_IDEMPOTENCY_CONFLICT'
        );
      }
      return {
        callback: serializeCallback(existing),
        idempotentReplay: true,
      };
    }
    const message = await Message.findOne({
      _id: normalizedMessageId,
      $or: [
        { senderType: 'bot' },
        { viaBot: { $type: 'objectId' } },
      ],
      deletedForEveryone: { $ne: true },
    })
      .select('+botReplyMarkupEncrypted')
      .session(session);
    const effectiveBotId = message?.botSender || message?.viaBot;
    if (!message?.conversation || !effectiveBotId) {
      throw botError(404, 'Callback message not found', 'BOT_CALLBACK_NOT_FOUND');
    }
    const button = findCallbackButton({
      encrypted: message.botReplyMarkupEncrypted,
      buttonId: normalizedButtonId,
    });
    if (!button) {
      throw botError(
        404,
        'Callback button is no longer available',
        'BOT_CALLBACK_BUTTON_NOT_FOUND'
      );
    }
    const [bot, conversation] = await Promise.all([
      BotAccount.findOne({
        _id: effectiveBotId,
        status: 'active',
        allowedScopes: {
          $all: ['updates:read', 'callbacks:answer'],
        },
      }).session(session),
      Conversation.findOne({
        _id: message.conversation,
        status: 'active',
      }).session(session),
    ]);
    if (!bot || !conversation) {
      throw botError(409, 'Callback is unavailable', 'BOT_CALLBACK_UNAVAILABLE');
    }
    const access = await validateActorAccess({
      conversation,
      message,
      actorUserId: normalizedActorId,
      session,
    });
    await assertBotTargetAllowed({
      bot,
      userId: normalizedActorId,
      conversationId: conversation._id,
      conversationType: conversation.type,
      session,
    });
    const now = new Date();
    const [query] = await BotCallbackQuery.create([{
      callbackQueryId: crypto.randomUUID(),
      bot: bot._id,
      conversation: conversation._id,
      message: message._id,
      directChat: access.directChat?._id || null,
      installation: access.installation?._id || null,
      actorUser: normalizedActorId,
      buttonId: normalizedButtonId,
      callbackDataEncrypted: encrypt(button.callback_data),
      clientInteractionHash: interactionHash,
      expiresAt: new Date(
        now.getTime() + callbackExpirySeconds() * 1000
      ),
      retentionReviewAt: retentionDate(),
    }], { session });
    await enqueueBotUpdateInTransaction({
      bot,
      type: 'callback_query.received',
      sourceEventId: `callback-query:${query.callbackQueryId}`,
      sourceConversation: conversation._id,
      payload: {
        callback_query_id: query.callbackQueryId,
        conversation_id: String(conversation._id),
        conversation_type: conversation.type === 'bot'
          ? 'private'
          : conversation.type,
        message_id: String(message._id),
        button_id: normalizedButtonId,
        data: button.callback_data,
        from: access.actorProjection,
        expires_at: query.expiresAt,
      },
      session,
    });
    return {
      callback: serializeCallback(query),
      idempotentReplay: false,
    };
  });
};
const validateAnswerCredential = async ({
  botId,
  credentialId,
  session,
}) => {
  const [bot, credential] = await Promise.all([
    BotAccount.findOne({
      _id: botId,
      status: 'active',
      allowedScopes: 'callbacks:answer',
    }).session(session),
    BotTokenCredential.findOne({
      _id: credentialId,
      bot: botId,
      status: 'active',
      expiresAt: { $gt: new Date() },
      scopes: 'callbacks:answer',
    }).session(session),
  ]);
  if (!bot || !credential) {
    throw botError(
      401,
      'Bot callback credential is no longer authorized',
      'BOT_TOKEN_INVALID'
    );
  }
  return bot;
};
const answerBotCallback = async ({
  bot,
  credential,
  callbackQueryId,
  text = '',
  showAlert = false,
}) => {
  requireFeature();
  const id = String(callbackQueryId || '').trim().toLowerCase();
  if (!UUID_PATTERN.test(id)) {
    throw botError(
      400,
      'Invalid callback query identifier',
      'BOT_CALLBACK_QUERY_INVALID'
    );
  }
  const answerText = normalizeAnswerText(text);
  const alert = showAlert === true;
  return runBotTransaction(async session => {
    const currentBot = await validateAnswerCredential({
      botId: bot._id,
      credentialId: credential._id,
      session,
    });
    const query = await BotCallbackQuery.findOne({
      bot: currentBot._id,
      callbackQueryId: id,
    })
      .select('+actorUser +answerTextEncrypted')
      .session(session);
    if (!query) {
      throw botError(404, 'Callback query not found', 'BOT_CALLBACK_NOT_FOUND');
    }
    const conversation = await Conversation.findById(
      query.conversation
    ).session(session);
    if (!conversation) {
      throw botError(
        409,
        'Callback conversation is unavailable',
        'BOT_CALLBACK_UNAVAILABLE'
      );
    }
    await assertBotTargetAllowed({
      bot: currentBot,
      userId: query.actorUser,
      conversationId: conversation._id,
      conversationType: conversation.type,
      session,
    });
    if (query.status === 'answered') {
      const existingText = query.answerTextEncrypted
        ? decrypt(query.answerTextEncrypted)
        : '';
      if (existingText !== answerText || query.showAlert !== alert) {
        throw botError(
          409,
          'Callback query was answered differently',
          'BOT_CALLBACK_ANSWER_CONFLICT'
        );
      }
      return {
        callback: serializeCallback(query),
        idempotentReplay: true,
      };
    }
    if (query.status === 'expired' || query.expiresAt <= new Date()) {
      await BotCallbackQuery.updateOne(
        { _id: query._id, status: 'pending' },
        { $set: { status: 'expired' } },
        { session }
      );
      throw botError(
        409,
        'Callback query expired',
        'BOT_CALLBACK_EXPIRED'
      );
    }
    const answered = await BotCallbackQuery.findOneAndUpdate(
      {
        _id: query._id,
        status: 'pending',
      },
      {
        $set: {
          status: 'answered',
          answerTextEncrypted: answerText ? encrypt(answerText) : null,
          showAlert: alert,
          answeredAt: new Date(),
        },
      },
      { returnDocument: 'after', session }
    ).select('+actorUser +answerTextEncrypted');
    if (!answered) {
      throw botError(
        409,
        'Callback query changed',
        'BOT_CALLBACK_STATE_CONFLICT'
      );
    }
    await ChatOutboxEvent.create([{
      eventId: crypto.randomUUID(),
      aggregateType: 'message',
      aggregateId: query.message,
      conversation: query.conversation,
      audienceType: 'explicit',
      eventType: 'bot.callback_answered',
      payload: {
        callbackQueryId: query.callbackQueryId,
        conversationId: query.conversation,
        messageId: query.message,
        audienceUserIds: [String(query.actorUser)],
        status: 'answered',
        showAlert: alert,
      },
    }], { session });
    return {
      callback: serializeCallback(answered),
      idempotentReplay: false,
    };
  });
};
const getBotCallback = async ({
  callbackQueryId,
  actorUserId,
}) => {
  requireFeature();
  const normalizedActorId = new mongoose.Types.ObjectId(
    normalizeObjectId(actorUserId, 'user')
  );
  const query = await BotCallbackQuery.findOne({
    callbackQueryId: String(callbackQueryId || '').trim().toLowerCase(),
    actorUser: normalizedActorId,
  })
    .select('+actorUser +answerTextEncrypted')
    .lean();
  if (!query) {
    throw botError(404, 'Callback query not found', 'BOT_CALLBACK_NOT_FOUND');
  }
  const expired = query.status === 'pending' && query.expiresAt <= new Date();
  if (expired) {
    await BotCallbackQuery.updateOne(
      { _id: query._id, status: 'pending' },
      { $set: { status: 'expired' } }
    );
    query.status = 'expired';
  }
  return {
    ...serializeCallback(query),
    answer_text: query.status === 'answered' && query.answerTextEncrypted
      ? decrypt(query.answerTextEncrypted)
      : null,
    show_alert: query.status === 'answered'
      ? Boolean(query.showAlert)
      : false,
  };
};
const removeUserBotCallbackData = async ({ userId }) => {
  const result = await BotCallbackQuery.deleteMany({
    actorUser: new mongoose.Types.ObjectId(
      normalizeObjectId(userId, 'user')
    ),
  });
  return { removedCallbacks: result.deletedCount || 0 };
};

module.exports = {
  answerBotCallback,
  getBotCallback,
  removeUserBotCallbackData,
  submitBotCallback,
};
