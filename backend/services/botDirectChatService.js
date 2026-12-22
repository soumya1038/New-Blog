const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotApiIdempotencyRecord = require('../models/BotApiIdempotencyRecord');
const BotCallbackQuery = require('../models/BotCallbackQuery');
const BotDraftMutation = require('../models/BotDraftMutation');
const BotInlineQuery = require('../models/BotInlineQuery');
const BotMediaGroup = require('../models/BotMediaGroup');
const BotMessageDraft = require('../models/BotMessageDraft');
const BotDirectChat = require('../models/BotDirectChat');
const BotUpdate = require('../models/BotUpdate');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const ChatPushDelivery = require('../models/ChatPushDelivery');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const MessagePollVote = require('../models/MessagePollVote');
const ReadCursor = require('../models/ReadCursor');
const SyncEvent = require('../models/SyncEvent');
const User = require('../models/User');
const { decrypt, encrypt } = require('../utils/encryption');
const { isChatPhase7FeatureEnabled } = require('../utils/chatFeatureFlags');
const { instrumentChatOperation } = require('../utils/chatOperationalTelemetry');
const {
  replyMarkupForDelivery,
} = require('../utils/botReplyMarkup');
const {
  buildBotConversationKey,
  normalizeObjectId,
} = require('../utils/conversationIdentity');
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
  enqueueBotUpdateInTransaction,
} = require('./botUpdateService');
const {
  assertBotTargetAllowed,
} = require('./botGovernanceService');

const requireFeature = () => {
  if (!isChatPhase7FeatureEnabled('botDirectChats')) {
    throw botError(404, 'Direct bot chats are not enabled', 'FEATURE_DISABLED');
  }
};
const normalizeUsername = value => {
  const username = String(value || '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9_]{1,26}bot$/.test(username)) {
    throw botError(400, 'Invalid bot username', 'BOT_USERNAME_INVALID');
  }
  return username;
};
const normalizeStartParameter = value => {
  if (value === undefined || value === null || value === '') return '';
  const parameter = String(value).trim();
  if (
    !parameter
    || parameter.length > 64
    || !/^[A-Za-z0-9_-]+$/.test(parameter)
  ) {
    throw botError(
      400,
      'Start parameter must be 1-64 base64url characters',
      'BOT_START_PARAMETER_INVALID'
    );
  }
  return parameter;
};
const normalizeClientMessageId = value => {
  const clientMessageId = String(value || '').trim();
  if (
    !clientMessageId
    || clientMessageId.length > 160
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(clientMessageId)
  ) {
    throw botError(
      400,
      'A valid client message identifier is required',
      'BOT_CHAT_CLIENT_MESSAGE_ID_INVALID'
    );
  }
  return clientMessageId;
};
const normalizeLimit = value => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return 50;
  return Math.min(100, parsed);
};
const normalizeBeforeSequence = value => {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw botError(400, 'Invalid message cursor', 'BOT_CHAT_CURSOR_INVALID');
  }
  return parsed;
};
const serializePublicBot = bot => ({
  bot_id: bot.botId,
  username: bot.username,
  display_name: bot.displayName,
  description: bot.description,
  verification_status: bot.verificationStatus,
  automated: true,
});
const serializeChat = (chat, bot) => ({
  chat_id: chat.chatId,
  conversation_id: String(chat.conversation),
  status: chat.status,
  version: chat.version,
  bot: serializePublicBot(bot),
  started_at: chat.startedAt,
  stopped_at: chat.stoppedAt,
  updated_at: chat.updatedAt,
});
const publicRichPayload = message => {
  if (!message.richPayload) return null;
  const payload = JSON.parse(
    message.encrypted ? decrypt(message.richPayload) : message.richPayload
  );
  if (message.type === 'poll' && payload.quiz) {
    const { correctOptionIndex, explanation, ...publicPayload } = payload;
    return publicPayload;
  }
  return payload;
};
const serializeMessage = message => ({
  message_id: String(message._id),
  conversation_id: String(message.conversation),
  sequence: message.sequence,
  sender: message.senderType === 'bot'
    ? {
      type: 'bot',
      bot_id: message.botAuthor.botId,
      username: message.botAuthor.username,
      display_name: message.botAuthor.displayName,
      verification_status: message.botAuthor.verificationStatus,
      automated: true,
    }
    : {
      type: 'user',
      user_id: String(message.sender?._id || message.sender),
      username: message.sender?.username || null,
      display_name: message.sender?.fullName || message.sender?.name || null,
      automated: false,
    },
  type: message.type,
  text: message.encrypted ? decrypt(message.content) : message.content,
  rich_payload: publicRichPayload(message),
  poll_closed_at: message.pollClosedAt || null,
  reply_markup: replyMarkupForDelivery(message.botReplyMarkupEncrypted),
  created_at: message.createdAt,
});
const loadPublicBot = async ({ username, userId }) => {
  const bot = await BotAccount.findOne({
    username: normalizeUsername(username),
    status: 'active',
    allowedScopes: 'updates:read',
  });
  if (!bot) throw botError(404, 'Active bot not found', 'BOT_NOT_FOUND');
  await assertBotTargetAllowed({
    bot,
    userId,
    conversationType: 'bot',
  });
  return bot;
};
const resolveBotDeepLink = async ({
  username,
  userId,
  startParameter = '',
}) => {
  requireFeature();
  const parameter = normalizeStartParameter(startParameter);
  const bot = await loadPublicBot({ username, userId });
  const query = parameter
    ? `?start=${encodeURIComponent(parameter)}`
    : '';
  return {
    bot: serializePublicBot(bot),
    start_parameter: parameter || null,
    app_path: `/bot/${encodeURIComponent(bot.username)}${query}`,
    requires_user_confirmation: true,
  };
};
const ensureDirectChatInTransaction = async ({
  bot,
  user,
  session,
}) => {
  const directKey = buildBotConversationKey(bot._id, user._id);
  let conversation = await Conversation.findOne({
    directKey,
    type: 'bot',
  }).session(session);
  if (!conversation) {
    [conversation] = await Conversation.create([{
      type: 'bot',
      status: 'active',
      title: bot.displayName,
      description: '',
      createdBy: user._id,
      owner: user._id,
      directKey,
      visibility: 'private',
      settings: {
        botId: bot.botId,
      },
    }], { session });
  } else if (conversation.status !== 'active') {
    conversation = await Conversation.findOneAndUpdate(
      { _id: conversation._id },
      {
        $set: {
          status: 'active',
          deletedAt: null,
          title: bot.displayName,
        },
      },
      { returnDocument: 'after', session }
    );
  }
  await ConversationMember.findOneAndUpdate(
    {
      conversation: conversation._id,
      user: user._id,
    },
    {
      $set: {
        role: 'member',
        status: 'active',
        leftAt: null,
      },
      $setOnInsert: {
        joinedAt: new Date(),
        historyStartSequence: 0,
      },
    },
    {
      upsert: true,
      returnDocument: 'after',
      session,
      setDefaultsOnInsert: true,
    }
  );
  let chat = await BotDirectChat.findOne({
    bot: bot._id,
    user: user._id,
  })
    .select('+user')
    .session(session);
  if (!chat) {
    [chat] = await BotDirectChat.create([{
      chatId: crypto.randomUUID(),
      bot: bot._id,
      user: user._id,
      conversation: conversation._id,
      status: 'active',
      retentionReviewAt: retentionDate(),
    }], { session });
  } else if (chat.status !== 'active') {
    chat = await BotDirectChat.findOneAndUpdate(
      { _id: chat._id, version: chat.version },
      {
        $set: {
          status: 'active',
          stoppedAt: null,
          startedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    ).select('+user');
    if (!chat) {
      throw botError(
        409,
        'Bot chat changed',
        'BOT_DIRECT_CHAT_VERSION_CONFLICT'
      );
    }
  }
  return { chat, conversation };
};
const sendUserMessageInTransaction = async ({
  bot,
  chat,
  conversation,
  user,
  text,
  clientMessageId,
  updateType = 'message.created',
  command = null,
  commandArguments = '',
  session,
}) => {
  const existing = await Message.findOne({
    conversation: conversation._id,
    sender: user._id,
    clientMessageId,
  }).session(session);
  if (existing) {
    const existingText = existing.encrypted
      ? decrypt(existing.content)
      : existing.content;
    if (existingText !== text) {
      throw botError(
        409,
        'Client message identifier was used for a different request',
        'BOT_CHAT_IDEMPOTENCY_CONFLICT'
      );
    }
    return {
      message: existing,
      idempotentReplay: true,
    };
  }
  const sequence = await allocateConversationSequence({
    conversationId: conversation._id,
    session,
  });
  const [message] = await Message.create([{
    sender: user._id,
    senderType: 'user',
    receiver: null,
    group: null,
    conversation: conversation._id,
    sequence,
    clientMessageId,
    type: 'text',
    content: encrypt(text),
    encrypted: true,
    version: 0,
  }], { session });
  await upsertMessageSearchIndex({
    message,
    content: text,
    session,
  });
  await ChatOutboxEvent.create([{
    eventId: crypto.randomUUID(),
    aggregateType: 'message',
    aggregateId: message._id,
    conversation: conversation._id,
    conversationSequence: sequence,
    audienceType: 'explicit',
    eventType: 'message.created',
    payload: {
      messageId: message._id,
      conversationId: conversation._id,
      sequence,
      audienceUserIds: [String(user._id)],
      actorType: 'user',
      version: 0,
    },
  }], { session });
  await enqueueBotUpdateInTransaction({
    bot,
    type: updateType,
    sourceEventId: `message:${message._id}:${updateType}`,
    sourceConversation: conversation._id,
    payload: {
      message_id: String(message._id),
      chat_id: chat.chatId,
      conversation_id: String(conversation._id),
      conversation_type: 'private',
      from: {
        type: 'user',
        chat_scoped_id: chat.chatId,
      },
      text,
      ...(command
        ? {
          command,
          arguments: commandArguments,
          command_scope: 'direct',
        }
        : {}),
      created_at: message.createdAt,
    },
    session,
  });
  await BotDirectChat.updateOne(
    { _id: chat._id, status: 'active' },
    { $set: { lastUserMessageAt: message.createdAt } },
    { session }
  );
  return {
    message,
    idempotentReplay: false,
  };
};
const startBotDirectChat = async ({
  username,
  userId,
  startParameter = '',
  clientMessageId,
}) => {
  requireFeature();
  const parameter = normalizeStartParameter(startParameter);
  const safeClientId = normalizeClientMessageId(clientMessageId);
  const normalizedUserId = new mongoose.Types.ObjectId(
    normalizeObjectId(userId, 'user')
  );
  return runBotTransaction(async session => {
    const [bot, user] = await Promise.all([
      BotAccount.findOne({
        username: normalizeUsername(username),
        status: 'active',
        allowedScopes: 'updates:read',
      }).session(session),
      User.findOne({
        _id: normalizedUserId,
        isActive: true,
        isGuest: { $ne: true },
      }).session(session),
    ]);
    if (!bot) throw botError(404, 'Active bot not found', 'BOT_NOT_FOUND');
    if (!user) throw botError(404, 'User not found', 'BOT_CHAT_USER_NOT_FOUND');
    await assertBotTargetAllowed({
      bot,
      userId: normalizedUserId,
      conversationType: 'bot',
      session,
    });
    const { chat, conversation } = await ensureDirectChatInTransaction({
      bot,
      user,
      session,
    });
    const text = parameter ? `/start ${parameter}` : '/start';
    const result = await sendUserMessageInTransaction({
      bot,
      chat,
      conversation,
      user,
      text,
      clientMessageId: safeClientId,
      updateType: 'command.received',
      command: 'start',
      commandArguments: parameter,
      session,
    });
    return {
      chat: serializeChat(chat, bot),
      message: serializeMessage(result.message),
      idempotentReplay: result.idempotentReplay,
    };
  });
};
const sendUserBotTextMessage = async ({
  chatId,
  userId,
  text,
  clientMessageId,
}) => {
  requireFeature();
  const validation = validateTextMessageContent(text);
  if (validation.error) {
    throw botError(
      400,
      validation.error,
      'BOT_CHAT_MESSAGE_CONTENT_INVALID'
    );
  }
  const safeClientId = normalizeClientMessageId(clientMessageId);
  const normalizedUserId = new mongoose.Types.ObjectId(
    normalizeObjectId(userId, 'user')
  );
  return runBotTransaction(async session => {
    const chat = await BotDirectChat.findOne({
      chatId: String(chatId || '').trim().toLowerCase(),
      user: normalizedUserId,
      status: 'active',
    })
      .select('+user')
      .session(session);
    if (!chat) {
      throw botError(404, 'Active bot chat not found', 'BOT_DIRECT_CHAT_NOT_FOUND');
    }
    const [bot, conversation, user] = await Promise.all([
      BotAccount.findOne({
        _id: chat.bot,
        status: 'active',
        allowedScopes: 'updates:read',
      }).session(session),
      Conversation.findOne({
        _id: chat.conversation,
        type: 'bot',
        status: 'active',
      }).session(session),
      User.findOne({
        _id: normalizedUserId,
        isActive: true,
        isGuest: { $ne: true },
      }).session(session),
    ]);
    if (!bot || !conversation || !user) {
      throw botError(409, 'Bot chat is unavailable', 'BOT_DIRECT_CHAT_UNAVAILABLE');
    }
    await assertBotTargetAllowed({
      bot,
      userId: normalizedUserId,
      conversationId: conversation._id,
      conversationType: conversation.type,
      session,
    });
    const result = await sendUserMessageInTransaction({
      bot,
      chat,
      conversation,
      user,
      text: validation.value,
      clientMessageId: safeClientId,
      session,
    });
    return {
      message: serializeMessage(result.message),
      idempotentReplay: result.idempotentReplay,
    };
  });
};
const listBotDirectMessagesCore = async ({
  chatId,
  userId,
  beforeSequence,
  limit,
}) => {
  requireFeature();
  const normalizedUserId = new mongoose.Types.ObjectId(
    normalizeObjectId(userId, 'user')
  );
  const before = normalizeBeforeSequence(beforeSequence);
  const safeLimit = normalizeLimit(limit);
  const chat = await BotDirectChat.findOne({
    chatId: String(chatId || '').trim().toLowerCase(),
    user: normalizedUserId,
  })
    .select('+user')
    .populate('bot');
  if (!chat) {
    throw botError(404, 'Bot chat not found', 'BOT_DIRECT_CHAT_NOT_FOUND');
  }
  const rows = await Message.find({
    conversation: chat.conversation,
    ...(before ? { sequence: { $lt: before } } : {}),
    deletedForEveryone: { $ne: true },
    deletedBy: { $ne: normalizedUserId },
  })
    .select('+botReplyMarkupEncrypted')
    .populate('sender', 'username name fullName profileImage')
    .sort({ sequence: -1, _id: -1 })
    .limit(safeLimit + 1);
  const hasMore = rows.length > safeLimit;
  const page = (hasMore ? rows.slice(0, safeLimit) : rows).reverse();
  return {
    chat: serializeChat(chat, chat.bot),
    messages: page.map(serializeMessage),
    pagination: {
      limit: safeLimit,
      has_more: hasMore,
      next_before_sequence: hasMore && page.length
        ? page[0].sequence
        : null,
    },
  };
};
const listBotDirectMessages = instrumentChatOperation({
  service: 'bots',
  operationFromArgs: ({ beforeSequence } = {}) => (
    beforeSequence == null || beforeSequence === ''
      ? 'bot_history_first_page'
      : 'bot_history_continuation_page'
  ),
}, listBotDirectMessagesCore);

const stopBotDirectChat = async ({
  chatId,
  userId,
  expectedVersion,
}) => {
  requireFeature();
  const version = Number(expectedVersion);
  if (!Number.isSafeInteger(version) || version < 0) {
    throw botError(400, 'A non-negative version is required', 'INVALID_VERSION');
  }
  const normalizedUserId = new mongoose.Types.ObjectId(
    normalizeObjectId(userId, 'user')
  );
  return runBotTransaction(async session => {
    const chat = await BotDirectChat.findOne({
      chatId: String(chatId || '').trim().toLowerCase(),
      user: normalizedUserId,
    })
      .select('+user')
      .session(session);
    if (!chat) {
      throw botError(404, 'Bot chat not found', 'BOT_DIRECT_CHAT_NOT_FOUND');
    }
    if (chat.status === 'stopped') return { ...serializeChat(chat, await BotAccount.findById(chat.bot).session(session)), idempotentReplay: true };
    const updated = await BotDirectChat.findOneAndUpdate(
      {
        _id: chat._id,
        status: 'active',
        version,
      },
      {
        $set: {
          status: 'stopped',
          stoppedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    );
    if (!updated) {
      throw botError(
        409,
        'Bot chat changed',
        'BOT_DIRECT_CHAT_VERSION_CONFLICT'
      );
    }
    const bot = await BotAccount.findById(chat.bot).session(session);
    if (bot?.status === 'active') {
      await enqueueBotUpdateInTransaction({
        bot,
        type: 'membership.changed',
        sourceEventId: `direct-chat:${chat.chatId}:v${updated.version}`,
        sourceConversation: chat.conversation,
        payload: {
          chat_id: chat.chatId,
          conversation_id: String(chat.conversation),
          conversation_type: 'private',
          status: 'stopped',
          version: updated.version,
        },
        session,
      });
    }
    await ConversationMember.updateOne(
      {
        conversation: chat.conversation,
        user: normalizedUserId,
        status: 'active',
      },
      {
        $set: {
          status: 'left',
          leftAt: new Date(),
        },
      },
      { session }
    );
    await ChatOutboxEvent.create([{
      eventId: crypto.randomUUID(),
      aggregateType: 'membership',
      aggregateId: chat._id,
      conversation: chat.conversation,
      audienceType: 'explicit',
      eventType: 'bot_chat.stopped',
      payload: {
        conversationId: chat.conversation,
        chatId: chat.chatId,
        audienceUserIds: [String(normalizedUserId)],
        version: updated.version,
      },
    }], { session });
    return {
      ...serializeChat(updated, bot),
      idempotentReplay: false,
    };
  });
};
const removeUserBotDirectChatData = async ({ userId }) => {
  const normalizedUserId = new mongoose.Types.ObjectId(
    normalizeObjectId(userId, 'user')
  );
  const chats = await BotDirectChat.find({
    user: normalizedUserId,
  })
    .select('+user conversation bot')
    .lean();
  if (!chats.length) return { removedChats: 0 };
  const conversationIds = chats.map(chat => chat.conversation);
  const messages = await Message.find({
    conversation: { $in: conversationIds },
  }).select('_id').lean();
  const messageIds = messages.map(message => message._id);
  const outbox = await ChatOutboxEvent.find({
    conversation: { $in: conversationIds },
  }).select('_id').lean();
  const outboxIds = outbox.map(event => event._id);
  const drafts = await BotMessageDraft.find({
    conversation: { $in: conversationIds },
  }).select('_id').lean();
  const draftIds = drafts.map(draft => draft._id);
  await Promise.all([
    BotUpdate.deleteMany({
      sourceConversation: { $in: conversationIds },
    }),
    BotCallbackQuery.deleteMany({
      conversation: { $in: conversationIds },
    }),
    BotInlineQuery.deleteMany({
      contextConversation: { $in: conversationIds },
    }),
    BotMediaGroup.deleteMany({
      conversation: { $in: conversationIds },
    }),
    BotDraftMutation.deleteMany({
      draft: { $in: draftIds },
    }),
    BotMessageDraft.deleteMany({
      _id: { $in: draftIds },
    }),
    BotApiIdempotencyRecord.deleteMany({
      resource: { $in: messageIds },
    }),
    MessagePollVote.deleteMany({
      message: { $in: messageIds },
    }),
    ChatMediaAsset.updateMany(
      {
        conversation: { $in: conversationIds },
        $or: [
          { message: { $in: messageIds } },
          { message: null },
        ],
      },
      {
        $unset: {
          message: '',
          linkedAt: '',
        },
      }
    ),
    ChatMessageSearchIndex.deleteMany({
      conversation: { $in: conversationIds },
    }),
    SyncEvent.deleteMany({
      sourceOutboxEvent: { $in: outboxIds },
    }),
    ChatPushDelivery.deleteMany({
      sourceOutboxEvent: { $in: outboxIds },
    }),
    ReadCursor.deleteMany({
      conversation: { $in: conversationIds },
    }),
    ConversationMember.deleteMany({
      conversation: { $in: conversationIds },
    }),
  ]);
  await Promise.all([
    Message.deleteMany({
      conversation: { $in: conversationIds },
    }),
    ChatOutboxEvent.deleteMany({
      _id: { $in: outboxIds },
    }),
    BotDirectChat.deleteMany({
      _id: { $in: chats.map(chat => chat._id) },
    }),
  ]);
  await Conversation.deleteMany({
    _id: { $in: conversationIds },
    type: 'bot',
  });
  return { removedChats: chats.length };
};

module.exports = {
  listBotDirectMessages,
  normalizeStartParameter,
  removeUserBotDirectChatData,
  resolveBotDeepLink,
  sendUserBotTextMessage,
  startBotDirectChat,
  stopBotDirectChat,
};
