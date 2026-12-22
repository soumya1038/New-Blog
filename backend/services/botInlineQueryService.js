const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotInlineQuery = require('../models/BotInlineQuery');
const BotTokenCredential = require('../models/BotTokenCredential');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ConversationTopic = require('../models/ConversationTopic');
const Message = require('../models/Message');
const User = require('../models/User');
const { decrypt, encrypt } = require('../utils/encryption');
const {
  encryptBotReplyMarkup,
  hasCallbackButtons,
  materializeBotReplyMarkup,
  normalizeBotReplyMarkup,
  replyMarkupForDelivery,
} = require('../utils/botReplyMarkup');
const {
  buildBotScopedUserId,
} = require('../utils/botPseudonymousIdentity');
const { isChatPhase7FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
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
  enforceGroupSendPolicy,
  writeGroupPolicyIncident,
} = require('./groupAntiAbuseService');
const {
  runGroupCommandGate,
} = require('./groupCommandGateService');
const {
  assertMembershipPermission,
} = require('./groupModerationService');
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
const RESULT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const SUPPORTED_CONTEXT_TYPES = Object.freeze([
  'direct',
  'group',
  'forum',
  'saved',
]);
const requireFeature = () => {
  if (!isChatPhase7FeatureEnabled('botInlineMode')) {
    throw botError(404, 'Bot inline mode is not enabled', 'FEATURE_DISABLED');
  }
};
const inlineExpirySeconds = () => {
  const parsed = Number(process.env.CHAT_BOT_INLINE_QUERY_EXPIRY_SECONDS);
  if (!Number.isSafeInteger(parsed)) return 300;
  return Math.max(30, Math.min(900, parsed));
};
const hmacSecret = () => {
  const value = String(process.env.CHAT_BOT_TOKEN_PEPPER || '');
  if (value.length < 32) {
    throw botError(
      503,
      'Bot inline hashing is not configured',
      'BOT_INLINE_HASH_NOT_CONFIGURED'
    );
  }
  return value;
};
const keyedHash = value => crypto
  .createHmac('sha256', hmacSecret())
  .update(String(value), 'utf8')
  .digest('hex');
const normalizeUsername = value => {
  const username = String(value || '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9_]{1,26}bot$/.test(username)) {
    throw botError(400, 'Invalid bot username', 'BOT_USERNAME_INVALID');
  }
  return username;
};
const normalizeQueryText = value => {
  if (typeof value !== 'string') {
    throw botError(400, 'Inline query must be text', 'BOT_INLINE_QUERY_INVALID');
  }
  const query = value.trim();
  if (query.length > 256 || /[\0]/.test(query)) {
    throw botError(
      400,
      'Inline query must be 256 characters or fewer',
      'BOT_INLINE_QUERY_INVALID'
    );
  }
  return query;
};
const normalizeOffset = value => {
  if (value === undefined || value === null || value === '') return '';
  const offset = String(value).trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(offset)) {
    throw botError(400, 'Invalid inline query offset', 'BOT_INLINE_OFFSET_INVALID');
  }
  return offset;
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
      'BOT_INLINE_INTERACTION_ID_INVALID'
    );
  }
  return id;
};
const normalizeClientMessageId = value => {
  const id = String(value || '').trim();
  if (
    !id
    || id.length > 160
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id)
  ) {
    throw botError(
      400,
      'A valid client message identifier is required',
      'BOT_INLINE_CLIENT_MESSAGE_ID_INVALID'
    );
  }
  return id;
};
const normalizeTopicKey = value => {
  if (value === undefined || value === null || value === '') return '';
  const key = String(value).trim().toLowerCase();
  if (!/^[a-f0-9-]{36}$/.test(key)) {
    throw botError(400, 'Invalid inline topic', 'BOT_INLINE_TOPIC_INVALID');
  }
  return key;
};
const normalizeResultText = value => {
  const validation = validateTextMessageContent(value);
  if (validation.error) {
    throw botError(
      400,
      validation.error,
      'BOT_INLINE_RESULT_CONTENT_INVALID'
    );
  }
  return validation.value;
};
const normalizeResultLabel = (value, field, maximum, required = false) => {
  const label = String(value || '').trim();
  if ((required && !label) || label.length > maximum || /[\0]/.test(label)) {
    throw botError(
      400,
      `Inline result ${field} is invalid`,
      'BOT_INLINE_RESULTS_INVALID'
    );
  }
  return label;
};
const normalizeInlineResults = (values, bot) => {
  if (!Array.isArray(values) || values.length > 50) {
    throw botError(
      400,
      'Inline results must contain at most 50 items',
      'BOT_INLINE_RESULTS_INVALID'
    );
  }
  const seen = new Set();
  return values.map(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw botError(400, 'Inline result must be an object', 'BOT_INLINE_RESULTS_INVALID');
    }
    const id = String(value.id || '').trim();
    if (!RESULT_ID_PATTERN.test(id) || seen.has(id)) {
      throw botError(400, 'Inline result IDs must be unique', 'BOT_INLINE_RESULTS_INVALID');
    }
    seen.add(id);
    const type = String(value.type || 'article').trim().toLowerCase();
    if (type !== 'article') {
      throw botError(
        400,
        'Only article/text inline results are enabled',
        'BOT_INLINE_RESULT_TYPE_UNSUPPORTED'
      );
    }
    const normalizedMarkup = normalizeBotReplyMarkup(value.reply_markup);
    if (
      normalizedMarkup
      && normalizedMarkup.type !== 'inline_keyboard'
    ) {
      throw botError(
        400,
        'Inline results support inline keyboards only',
        'BOT_INLINE_RESULT_MARKUP_INVALID'
      );
    }
    if (
      hasCallbackButtons(normalizedMarkup)
      && !bot.allowedScopes.includes('callbacks:answer')
    ) {
      throw botError(
        403,
        'Bot callback scope is required for result callback buttons',
        'BOT_CALLBACK_SCOPE_REQUIRED'
      );
    }
    return {
      id,
      type: 'article',
      title: normalizeResultLabel(value.title, 'title', 80, true),
      description: normalizeResultLabel(
        value.description,
        'description',
        200
      ),
      message_text: normalizeResultText(value.message_text),
      reply_markup: normalizedMarkup,
    };
  });
};
const materializeInlineResults = results => results.map(result => ({
  ...result,
  reply_markup: materializeBotReplyMarkup(result.reply_markup),
}));
const serializeInlineResults = results => results.map(result => ({
  id: result.id,
  type: result.type,
  title: result.title,
  description: result.description || null,
  message_text: result.message_text,
  reply_markup: result.reply_markup
    ? replyMarkupForDelivery(
      encryptBotReplyMarkup(result.reply_markup)
    )
    : null,
}));
const serializeInlineQuery = (query, results = null) => ({
  inline_query_id: query.inlineQueryId,
  bot_id: String(query.bot),
  context_conversation_id: String(query.contextConversation),
  context_topic_id: query.contextTopic
    ? String(query.contextTopic)
    : null,
  status: (
    ['pending', 'answered'].includes(query.status)
    && query.expiresAt <= new Date()
  ) ? 'expired' : query.status,
  next_offset: query.nextOffset || null,
  cache_time_seconds: query.cacheTimeSeconds,
  is_personal: true,
  results,
  selected_result_id: query.selectedResultId || null,
  selected_message_id: query.selectedMessage
    ? String(query.selectedMessage)
    : null,
  expires_at: query.expiresAt,
  answered_at: query.answeredAt,
  selected_at: query.selectedAt,
});
const validateContext = async ({
  conversationId,
  topicKey,
  actorUserId,
  session,
}) => {
  const conversation = await Conversation.findOne({
    _id: new mongoose.Types.ObjectId(
      normalizeObjectId(conversationId, 'conversation')
    ),
    status: 'active',
    type: { $in: SUPPORTED_CONTEXT_TYPES },
  }).session(session);
  if (!conversation) {
    throw botError(
      404,
      'Inline context conversation not found',
      'BOT_INLINE_CONTEXT_NOT_FOUND'
    );
  }
  const membership = await ConversationMember.findOne({
    conversation: conversation._id,
    user: actorUserId,
    status: 'active',
  }).session(session);
  if (!membership) {
    throw botError(
      403,
      'Inline mode is not available in this conversation',
      'BOT_INLINE_CONTEXT_NOT_AUTHORIZED'
    );
  }
  let topic = null;
  const normalizedTopicKey = normalizeTopicKey(topicKey);
  if (conversation.type === 'forum') {
    if (!normalizedTopicKey) {
      throw botError(
        400,
        'Forum inline mode requires a topic',
        'BOT_INLINE_TOPIC_REQUIRED'
      );
    }
    topic = await ConversationTopic.findOne({
      conversation: conversation._id,
      key: normalizedTopicKey,
      status: 'open',
    }).session(session);
    if (!topic) {
      throw botError(404, 'Inline topic not found', 'BOT_INLINE_TOPIC_NOT_FOUND');
    }
  } else if (normalizedTopicKey) {
    throw botError(
      400,
      'Topic is not valid for this conversation',
      'BOT_INLINE_TOPIC_INVALID'
    );
  }
  if (['group', 'forum'].includes(conversation.type)) {
    assertMembershipPermission({
      membership,
      permission: 'sendMessages',
    });
  }
  return { conversation, membership, topic };
};
const submitBotInlineQuery = async ({
  username,
  actorUserId,
  contextConversationId,
  contextTopicKey = '',
  query,
  offset = '',
  clientInteractionId,
}) => {
  requireFeature();
  const normalizedActorId = new mongoose.Types.ObjectId(
    normalizeObjectId(actorUserId, 'user')
  );
  const normalizedUsername = normalizeUsername(username);
  const normalizedQuery = normalizeQueryText(query);
  const normalizedOffset = normalizeOffset(offset);
  const normalizedClientId = normalizeClientInteractionId(
    clientInteractionId
  );
  const interactionHash = keyedHash(
    `inline-interaction:v1:${normalizedUsername}:${normalizedActorId}:${normalizedClientId}`
  );
  return runBotTransaction(async session => {
    const [bot, user] = await Promise.all([
      BotAccount.findOne({
        username: normalizedUsername,
        status: 'active',
        allowedScopes: {
          $all: ['updates:read', 'inline:query'],
        },
      }).session(session),
      User.findOne({
        _id: normalizedActorId,
        isActive: true,
        isGuest: { $ne: true },
      }).session(session),
    ]);
    if (!bot) throw botError(404, 'Inline bot not found', 'BOT_NOT_FOUND');
    if (!user) throw botError(404, 'User not found', 'BOT_INLINE_USER_NOT_FOUND');
    const context = await validateContext({
      conversationId: contextConversationId,
      topicKey: contextTopicKey,
      actorUserId: normalizedActorId,
      session,
    });
    await assertBotTargetAllowed({
      bot,
      userId: normalizedActorId,
      conversationId: context.conversation._id,
      conversationType: context.conversation.type,
      session,
    });
    const existing = await BotInlineQuery.findOne({
      bot: bot._id,
      actorUser: normalizedActorId,
      clientInteractionHash: interactionHash,
    })
      .select('+actorUser +queryEncrypted +clientInteractionHash')
      .session(session);
    if (existing) {
      const same = (
        decrypt(existing.queryEncrypted) === normalizedQuery
        && existing.offset === normalizedOffset
        && String(existing.contextConversation) ===
          String(context.conversation._id)
        && String(existing.contextTopic || '') ===
          String(context.topic?._id || '')
      );
      if (!same) {
        throw botError(
          409,
          'Client interaction identifier was used for another inline query',
          'BOT_INLINE_IDEMPOTENCY_CONFLICT'
        );
      }
      return {
        inlineQuery: serializeInlineQuery(existing),
        idempotentReplay: true,
      };
    }
    const now = new Date();
    const [inlineQuery] = await BotInlineQuery.create([{
      inlineQueryId: crypto.randomUUID(),
      bot: bot._id,
      actorUser: normalizedActorId,
      contextConversation: context.conversation._id,
      contextTopic: context.topic?._id || null,
      queryEncrypted: encrypt(normalizedQuery),
      offset: normalizedOffset,
      clientInteractionHash: interactionHash,
      expiresAt: new Date(
        now.getTime() + inlineExpirySeconds() * 1000
      ),
      retentionReviewAt: retentionDate(),
    }], { session });
    await enqueueBotUpdateInTransaction({
      bot,
      type: 'inline_query.received',
      sourceEventId: `inline-query:${inlineQuery.inlineQueryId}`,
      sourceConversation: context.conversation._id,
      payload: {
        inline_query_id: inlineQuery.inlineQueryId,
        from: {
          bot_scoped_user_id: buildBotScopedUserId({
            botId: bot.botId,
            userId: normalizedActorId,
          }),
        },
        context: {
          conversation_id: String(context.conversation._id),
          conversation_type: context.conversation.type,
          topic_id: context.topic?._id
            ? String(context.topic._id)
            : null,
          topic_key: context.topic?.key || null,
        },
        query: normalizedQuery,
        offset: normalizedOffset,
        expires_at: inlineQuery.expiresAt,
      },
      session,
    });
    return {
      inlineQuery: serializeInlineQuery(inlineQuery),
      idempotentReplay: false,
    };
  });
};
const validateInlineCredential = async ({
  botId,
  credentialId,
  session,
}) => {
  const [bot, credential] = await Promise.all([
    BotAccount.findOne({
      _id: botId,
      status: 'active',
      allowedScopes: 'inline:query',
    }).session(session),
    BotTokenCredential.findOne({
      _id: credentialId,
      bot: botId,
      status: 'active',
      expiresAt: { $gt: new Date() },
      scopes: 'inline:query',
    }).session(session),
  ]);
  if (!bot || !credential) {
    throw botError(
      401,
      'Bot inline credential is no longer authorized',
      'BOT_TOKEN_INVALID'
    );
  }
  return bot;
};
const answerBotInlineQuery = async ({
  bot,
  credential,
  inlineQueryId,
  results,
  nextOffset = '',
  cacheTimeSeconds = 0,
  isPersonal = true,
}) => {
  requireFeature();
  const id = String(inlineQueryId || '').trim().toLowerCase();
  if (!UUID_PATTERN.test(id)) {
    throw botError(400, 'Invalid inline query identifier', 'BOT_INLINE_QUERY_ID_INVALID');
  }
  const normalizedOffset = normalizeOffset(nextOffset);
  const cacheTime = Number(cacheTimeSeconds);
  if (!Number.isSafeInteger(cacheTime) || cacheTime < 0 || cacheTime > 300) {
    throw botError(
      400,
      'Inline cache time must be 0-300 seconds',
      'BOT_INLINE_CACHE_INVALID'
    );
  }
  if (isPersonal !== true) {
    throw botError(
      400,
      'Shared inline result caching is not enabled',
      'BOT_INLINE_SHARED_CACHE_DISABLED'
    );
  }
  return runBotTransaction(async session => {
    const currentBot = await validateInlineCredential({
      botId: bot._id,
      credentialId: credential._id,
      session,
    });
    const normalizedResults = normalizeInlineResults(results, currentBot);
    const canonicalResults = JSON.stringify(normalizedResults);
    const resultHash = keyedHash(
      `inline-results:v1:${currentBot.botId}:${id}:${canonicalResults}`
    );
    const query = await BotInlineQuery.findOne({
      bot: currentBot._id,
      inlineQueryId: id,
    })
      .select('+actorUser +resultsEncrypted +resultSetHash')
      .session(session);
    if (!query) {
      throw botError(404, 'Inline query not found', 'BOT_INLINE_QUERY_NOT_FOUND');
    }
    const contextConversation = await Conversation.findById(
      query.contextConversation
    ).session(session);
    if (!contextConversation) {
      throw botError(
        409,
        'Inline query context is unavailable',
        'BOT_INLINE_CONTEXT_NOT_FOUND'
      );
    }
    await assertBotTargetAllowed({
      bot: currentBot,
      userId: query.actorUser,
      conversationId: contextConversation._id,
      conversationType: contextConversation.type,
      session,
    });
    if (query.status === 'answered') {
      if (
        query.resultSetHash !== resultHash
        || query.nextOffset !== normalizedOffset
        || query.cacheTimeSeconds !== cacheTime
      ) {
        throw botError(
          409,
          'Inline query was answered differently',
          'BOT_INLINE_ANSWER_CONFLICT'
        );
      }
      const storedResults = loadInlineResults(query);
      return {
        inlineQuery: serializeInlineQuery(
          query,
          serializeInlineResults(storedResults)
        ),
        idempotentReplay: true,
      };
    }
    if (query.status !== 'pending' || query.expiresAt <= new Date()) {
      await BotInlineQuery.updateOne(
        { _id: query._id, status: 'pending' },
        { $set: { status: 'expired' } },
        { session }
      );
      throw botError(409, 'Inline query expired', 'BOT_INLINE_QUERY_EXPIRED');
    }
    const materializedResults = materializeInlineResults(normalizedResults);
    const serializedResults = JSON.stringify(materializedResults);
    const answered = await BotInlineQuery.findOneAndUpdate(
      { _id: query._id, status: 'pending' },
      {
        $set: {
          status: 'answered',
          resultsEncrypted: encrypt(serializedResults),
          resultSetHash: resultHash,
          nextOffset: normalizedOffset,
          cacheTimeSeconds: cacheTime,
          isPersonal: true,
          answeredAt: new Date(),
        },
      },
      { returnDocument: 'after', session }
    )
      .select('+actorUser +resultsEncrypted +resultSetHash');
    if (!answered) {
      throw botError(
        409,
        'Inline query changed',
        'BOT_INLINE_STATE_CONFLICT'
      );
    }
    await ChatOutboxEvent.create([{
      eventId: crypto.randomUUID(),
      aggregateType: 'bot',
      aggregateId: query._id,
      conversation: query.contextConversation,
      audienceType: 'explicit',
      eventType: 'bot.inline_query_answered',
      payload: {
        inlineQueryId: query.inlineQueryId,
        conversationId: query.contextConversation,
        audienceUserIds: [String(query.actorUser)],
        status: 'answered',
      },
    }], { session });
    return {
      inlineQuery: serializeInlineQuery(
        answered,
        serializeInlineResults(materializedResults)
      ),
      idempotentReplay: false,
    };
  });
};
const loadInlineResults = query => {
  if (!query.resultsEncrypted) return [];
  try {
    return JSON.parse(decrypt(query.resultsEncrypted));
  } catch {
    throw botError(
      500,
      'Stored inline results are invalid',
      'BOT_INLINE_RESULTS_CORRUPT'
    );
  }
};
const getBotInlineQuery = async ({
  inlineQueryId,
  actorUserId,
}) => {
  requireFeature();
  const query = await BotInlineQuery.findOne({
    inlineQueryId: String(inlineQueryId || '').trim().toLowerCase(),
    actorUser: new mongoose.Types.ObjectId(
      normalizeObjectId(actorUserId, 'user')
    ),
  })
    .select('+actorUser +queryEncrypted +resultsEncrypted')
    .lean();
  if (!query) {
    throw botError(404, 'Inline query not found', 'BOT_INLINE_QUERY_NOT_FOUND');
  }
  if (
    ['pending', 'answered'].includes(query.status)
    && query.expiresAt <= new Date()
  ) {
    await BotInlineQuery.updateOne(
      { _id: query._id, status: query.status },
      { $set: { status: 'expired' } }
    );
    query.status = 'expired';
  }
  const results = ['answered', 'selected'].includes(query.status)
    ? serializeInlineResults(loadInlineResults(query))
    : null;
  return {
    ...serializeInlineQuery(query, results),
    query: decrypt(query.queryEncrypted),
  };
};
const getMessageExpiry = conversation => (
  conversation.retention?.mode === 'auto_delete'
  && Number(conversation.retention?.seconds) > 0
)
  ? new Date(
    Date.now() + Number(conversation.retention.seconds) * 1000
  )
  : null;
const validateDirectParticipants = async ({
  conversation,
  actorUserId,
  session,
}) => {
  const members = await ConversationMember.find({
    conversation: conversation._id,
    status: 'active',
  }).session(session);
  if (
    members.length !== 2
    || !members.some(member => String(member.user) === String(actorUserId))
  ) {
    throw botError(
      403,
      'Direct inline target is unavailable',
      'BOT_INLINE_TARGET_NOT_AUTHORIZED'
    );
  }
  const receiverId = members.find(
    member => String(member.user) !== String(actorUserId)
  ).user;
  const [sender, receiver] = await Promise.all([
    User.findOne({
      _id: actorUserId,
      isActive: true,
    }).select('_id blockedUsers suspendedUntil').session(session),
    User.findOne({
      _id: receiverId,
      isActive: true,
    }).select('_id blockedUsers suspendedUntil').session(session),
  ]);
  const now = new Date();
  if (
    !sender
    || !receiver
    || (sender.suspendedUntil && sender.suspendedUntil > now)
    || (receiver.suspendedUntil && receiver.suspendedUntil > now)
    || sender.blockedUsers?.some(id => String(id) === String(receiverId))
    || receiver.blockedUsers?.some(id => String(id) === String(actorUserId))
  ) {
    throw botError(
      403,
      'Direct inline target is unavailable',
      'BOT_INLINE_TARGET_NOT_AUTHORIZED'
    );
  }
  return receiverId;
};
const serializeSelectedMessage = message => ({
  message_id: String(message._id),
  conversation_id: String(message.conversation),
  sequence: message.sequence,
  topic_id: message.topic ? String(message.topic) : null,
  topic_key: message.topicKey || null,
  topic_sequence: message.topicSequence || null,
  sender: {
    type: 'user',
    user_id: String(message.sender),
    automated: false,
  },
  via_bot: {
    bot_id: message.viaBotAuthor.botId,
    username: message.viaBotAuthor.username,
    display_name: message.viaBotAuthor.displayName,
    verification_status: message.viaBotAuthor.verificationStatus,
    automated: true,
  },
  inline_result_id: message.inlineResultId,
  text: message.encrypted ? decrypt(message.content) : message.content,
  reply_markup: replyMarkupForDelivery(message.botReplyMarkupEncrypted),
  created_at: message.createdAt,
});
const selectBotInlineResult = async ({
  inlineQueryId,
  actorUserId,
  resultId,
  clientMessageId,
}) => {
  requireFeature();
  const normalizedActorId = new mongoose.Types.ObjectId(
    normalizeObjectId(actorUserId, 'user')
  );
  const id = String(inlineQueryId || '').trim().toLowerCase();
  if (!UUID_PATTERN.test(id)) {
    throw botError(400, 'Invalid inline query identifier', 'BOT_INLINE_QUERY_ID_INVALID');
  }
  const normalizedResultId = String(resultId || '').trim();
  if (!RESULT_ID_PATTERN.test(normalizedResultId)) {
    throw botError(400, 'Invalid inline result', 'BOT_INLINE_RESULT_INVALID');
  }
  const safeClientMessageId = normalizeClientMessageId(clientMessageId);
  const selectionHash = keyedHash(
    `inline-selection:v1:${id}:${normalizedActorId}:${normalizedResultId}:${safeClientMessageId}`
  );
  const preview = await BotInlineQuery.findOne({
    inlineQueryId: id,
    actorUser: normalizedActorId,
  })
    .select('+actorUser contextConversation')
    .lean();
  if (!preview) {
    throw botError(404, 'Inline query not found', 'BOT_INLINE_QUERY_NOT_FOUND');
  }
  const previewConversation = await Conversation.findById(
    preview.contextConversation
  ).select('type legacyGroup').lean();
  const execute = () => runBotTransaction(async session => {
    const query = await BotInlineQuery.findOne({
      inlineQueryId: id,
      actorUser: normalizedActorId,
    })
      .select(
        '+actorUser +resultsEncrypted +selectionClientMessageIdHash'
      )
      .session(session);
    if (!query) {
      throw botError(404, 'Inline query not found', 'BOT_INLINE_QUERY_NOT_FOUND');
    }
    if (query.status === 'selected') {
      if (
        query.selectedResultId !== normalizedResultId
        || query.selectionClientMessageIdHash !== selectionHash
      ) {
        throw botError(
          409,
          'Inline query already selected another result',
          'BOT_INLINE_SELECTION_CONFLICT'
        );
      }
      const existingMessage = await Message.findById(
        query.selectedMessage
      )
        .select('+botReplyMarkupEncrypted')
        .session(session);
      if (!existingMessage) {
        throw botError(
          409,
          'Selected inline message requires repair',
          'BOT_INLINE_SELECTED_MESSAGE_MISSING'
        );
      }
      return {
        message: serializeSelectedMessage(existingMessage),
        idempotentReplay: true,
      };
    }
    if (query.status !== 'answered' || query.expiresAt <= new Date()) {
      if (query.expiresAt <= new Date()) {
        await BotInlineQuery.updateOne(
          { _id: query._id, status: query.status },
          { $set: { status: 'expired' } },
          { session }
        );
      }
      throw botError(
        409,
        'Inline query cannot be selected',
        'BOT_INLINE_SELECTION_UNAVAILABLE'
      );
    }
    const results = loadInlineResults(query);
    const result = results.find(item => item.id === normalizedResultId);
    if (!result) {
      throw botError(404, 'Inline result not found', 'BOT_INLINE_RESULT_NOT_FOUND');
    }
    const [bot, conversation, membership, actor] = await Promise.all([
      BotAccount.findOne({
        _id: query.bot,
        status: 'active',
        allowedScopes: 'inline:query',
      }).session(session),
      Conversation.findOne({
        _id: query.contextConversation,
        status: 'active',
        type: { $in: SUPPORTED_CONTEXT_TYPES },
      }).session(session),
      ConversationMember.findOne({
        conversation: query.contextConversation,
        user: normalizedActorId,
        status: 'active',
      }).session(session),
      User.findOne({
        _id: normalizedActorId,
        isActive: true,
        isGuest: { $ne: true },
      }).session(session),
    ]);
    if (!bot || !conversation || !membership || !actor) {
      throw botError(
        403,
        'Inline result target is unavailable',
        'BOT_INLINE_TARGET_NOT_AUTHORIZED'
      );
    }
    let receiver = null;
    let group = null;
    let topic = null;
    let topicSequence = null;
    let antiAbuse = null;
    if (conversation.type === 'direct') {
      receiver = await validateDirectParticipants({
        conversation,
        actorUserId: normalizedActorId,
        session,
      });
    } else if (conversation.type === 'saved') {
      if (String(conversation.owner) !== String(normalizedActorId)) {
        throw botError(
          403,
          'Saved inline target is unavailable',
          'BOT_INLINE_TARGET_NOT_AUTHORIZED'
        );
      }
    } else {
      assertMembershipPermission({
        membership,
        permission: 'sendMessages',
      });
      if (
        conversation.settings?.onlyAdminsCanSend
        && !['owner', 'admin'].includes(membership.role)
      ) {
        throw botError(
          403,
          'Only administrators can send here',
          'BOT_INLINE_TARGET_NOT_AUTHORIZED'
        );
      }
      group = conversation.legacyGroup;
      if (!group) {
        throw botError(
          409,
          'Group inline target requires repair',
          'BOT_INLINE_TARGET_INVALID'
        );
      }
      antiAbuse = await enforceGroupSendPolicy({
        conversation,
        membership,
        senderId: normalizedActorId,
        content: result.message_text,
        contentKind: 'text',
        session,
      });
      if (conversation.type === 'forum') {
        topic = await ConversationTopic.findOne({
          _id: query.contextTopic,
          conversation: conversation._id,
          status: 'open',
        }).session(session);
        if (
          !topic
          || (
            topic.postingRole === 'admin'
            && !['owner', 'admin'].includes(membership.role)
          )
        ) {
          throw botError(
            403,
            'Inline topic is unavailable',
            'BOT_INLINE_TOPIC_NOT_AUTHORIZED'
          );
        }
        topic = await ConversationTopic.findOneAndUpdate(
          { _id: topic._id, status: 'open' },
          {
            $inc: { lastSequence: 1, messageCount: 1 },
            $set: { lastMessageAt: new Date() },
          },
          { returnDocument: 'after', session }
        );
        topicSequence = topic.lastSequence;
      }
    }
    const existingMessage = await Message.findOne({
      conversation: conversation._id,
      sender: normalizedActorId,
      clientMessageId: safeClientMessageId,
    })
      .select('+botReplyMarkupEncrypted')
      .session(session);
    if (existingMessage) {
      if (
        String(existingMessage.viaBot || '') !== String(bot._id)
        || existingMessage.inlineResultId !== normalizedResultId
      ) {
        throw botError(
          409,
          'Client message identifier was used for another message',
          'BOT_INLINE_MESSAGE_IDEMPOTENCY_CONFLICT'
        );
      }
      await BotInlineQuery.updateOne(
        { _id: query._id, status: 'answered' },
        {
          $set: {
            status: 'selected',
            selectedResultId: normalizedResultId,
            selectedMessage: existingMessage._id,
            selectionClientMessageIdHash: selectionHash,
            selectedAt: new Date(),
          },
        },
        { session }
      );
      return {
        message: serializeSelectedMessage(existingMessage),
        idempotentReplay: true,
      };
    }
    const sequence = await allocateConversationSequence({
      conversationId: conversation._id,
      session,
    });
    const [message] = await Message.create([{
      sender: normalizedActorId,
      senderType: 'user',
      receiver,
      group,
      conversation: conversation._id,
      sequence,
      topic: topic?._id || null,
      topicKey: topic?.key || '',
      topicSequence,
      clientMessageId: safeClientMessageId,
      type: 'text',
      content: encrypt(result.message_text),
      encrypted: true,
      viaBot: bot._id,
      viaBotAuthor: {
        botId: bot.botId,
        username: bot.username,
        displayName: bot.displayName,
        verificationStatus: bot.verificationStatus,
        automated: true,
      },
      inlineResultId: result.id,
      botReplyMarkupEncrypted: encryptBotReplyMarkup(
        result.reply_markup
      ),
      botReplyMarkupVersion: result.reply_markup ? 1 : null,
      version: 0,
      expiresAt: getMessageExpiry(conversation),
    }], { session });
    await upsertMessageSearchIndex({
      message,
      content: result.message_text,
      session,
    });
    if (antiAbuse) {
      await writeGroupPolicyIncident({
        conversationId: conversation._id,
        groupId: group,
        messageId: message._id,
        senderId: normalizedActorId,
        enforcement: antiAbuse,
        session,
      });
    }
    const audienceType = ['group', 'forum'].includes(conversation.type)
      ? 'active_conversation_members'
      : 'explicit';
    const audienceUserIds = conversation.type === 'direct'
      ? [String(normalizedActorId), String(receiver)]
      : (conversation.type === 'saved'
        ? [String(normalizedActorId)]
        : null);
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
        actorType: 'user',
        viaBotId: bot.botId,
        inlineResultId: result.id,
        ...(audienceUserIds ? { audienceUserIds } : {}),
        version: 0,
      },
    }], { session });
    const selected = await BotInlineQuery.updateOne(
      { _id: query._id, status: 'answered' },
      {
        $set: {
          status: 'selected',
          selectedResultId: result.id,
          selectedMessage: message._id,
          selectionClientMessageIdHash: selectionHash,
          selectedAt: new Date(),
        },
      },
      { session }
    );
    if (selected.modifiedCount !== 1) {
      throw botError(
        409,
        'Inline query selection changed',
        'BOT_INLINE_SELECTION_CONFLICT'
      );
    }
    return {
      message: serializeSelectedMessage(message),
      idempotentReplay: false,
    };
  });
  if (
    previewConversation
    && ['group', 'forum'].includes(previewConversation.type)
    && previewConversation.legacyGroup
  ) {
    return runGroupCommandGate({
      groupId: previewConversation.legacyGroup,
      work: execute,
    });
  }
  return execute();
};
const removeUserBotInlineData = async ({ userId }) => {
  const result = await BotInlineQuery.deleteMany({
    actorUser: new mongoose.Types.ObjectId(
      normalizeObjectId(userId, 'user')
    ),
  });
  return { removedInlineQueries: result.deletedCount || 0 };
};

module.exports = {
  answerBotInlineQuery,
  getBotInlineQuery,
  removeUserBotInlineData,
  selectBotInlineResult,
  submitBotInlineQuery,
};
