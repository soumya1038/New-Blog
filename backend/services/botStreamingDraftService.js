const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotDirectChat = require('../models/BotDirectChat');
const BotDraftMutation = require('../models/BotDraftMutation');
const BotMessageDraft = require('../models/BotMessageDraft');
const BotTokenCredential = require('../models/BotTokenCredential');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const User = require('../models/User');
const { decrypt, encrypt } = require('../utils/encryption');
const { isChatPhase7FeatureEnabled } = require('../utils/chatFeatureFlags');
const { validateTextMessageContent } = require('../utils/messageValidation');
const {
  allocateConversationSequence,
} = require('./conversationFoundationService');
const {
  upsertMessageSearchIndex,
} = require('./chatSearchIndexService');
const {
  hashActionRequest,
  hashIdempotencyKey,
  normalizeIdempotencyKey,
} = require('./botActionService');
const {
  botError,
  retentionDate,
  runBotTransaction,
} = require('./botFoundationService');
const {
  assertBotTargetAllowed,
} = require('./botGovernanceService');

const DRAFT_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const requireFeature = () => {
  if (!isChatPhase7FeatureEnabled('botStreamingDrafts')) {
    throw botError(
      404,
      'Bot streaming drafts are not enabled',
      'FEATURE_DISABLED'
    );
  }
};
const expirySeconds = () => {
  const value = Number(process.env.CHAT_BOT_STREAMING_DRAFT_EXPIRY_SECONDS);
  if (!Number.isSafeInteger(value)) return 30;
  return Math.max(5, Math.min(120, value));
};
const messageExpiry = conversation => (
  conversation.retention?.mode === 'auto_delete'
  && Number(conversation.retention?.seconds) > 0
)
  ? new Date(
    Date.now() + Number(conversation.retention.seconds) * 1000
  )
  : null;
const normalizeObjectId = (value, label) => {
  if (!mongoose.isValidObjectId(value)) {
    throw botError(400, `Invalid ${label}`, 'BOT_DRAFT_TARGET_INVALID');
  }
  return new mongoose.Types.ObjectId(String(value));
};
const normalizeDraftKey = value => {
  const key = String(value || '').trim();
  if (!DRAFT_KEY_PATTERN.test(key)) {
    throw botError(
      400,
      'Draft key must contain 1-64 safe characters',
      'BOT_DRAFT_KEY_INVALID'
    );
  }
  return key;
};
const normalizeExpectedVersion = (value, { allowNull = false } = {}) => {
  if ((value === undefined || value === null) && allowNull) return null;
  const version = Number(value);
  if (!Number.isSafeInteger(version) || version < 1) {
    throw botError(
      400,
      'A positive expected draft version is required',
      'BOT_DRAFT_VERSION_INVALID'
    );
  }
  return version;
};
const draftKeyHash = ({ botId, conversationId, key }) =>
  hashActionRequest({
    botId,
    method: 'message_draft_key',
    requestShape: {
      conversationId: String(conversationId),
      key,
    },
  });
const contentHash = ({ botId, draftId, text }) =>
  hashActionRequest({
    botId,
    method: 'message_draft_content',
    requestShape: { draftId, text },
  });
const validateCredential = async ({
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
    throw botError(
      401,
      'Bot credential is no longer authorized for drafts',
      'BOT_TOKEN_INVALID'
    );
  }
  return credential;
};
const resolveContext = async ({
  botId,
  credentialId,
  conversationId,
  session,
}) => {
  const [bot, credential, conversation] = await Promise.all([
    BotAccount.findOne({
      _id: botId,
      status: 'active',
      allowedScopes: 'messages:write',
    }).session(session),
    validateCredential({ credentialId, botId, session }),
    Conversation.findOne({
      _id: conversationId,
      type: 'bot',
      status: 'active',
    }).session(session),
  ]);
  if (!bot) {
    throw botError(
      403,
      'Bot is not authorized to stream drafts',
      'BOT_ACTION_SCOPE_REQUIRED'
    );
  }
  if (!conversation) {
    throw botError(
      404,
      'Direct bot conversation not found',
      'BOT_DRAFT_TARGET_INVALID'
    );
  }
  const directChat = await BotDirectChat.findOne({
    bot: bot._id,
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
  await assertBotTargetAllowed({
    bot,
    userId: directChat.user,
    conversationId: conversation._id,
    conversationType: conversation.type,
    session,
  });
  return { bot, credential, conversation, directChat };
};
const serializeDraft = ({
  draft,
  status = null,
  version = null,
  expiresAt = null,
  includeText = false,
}) => {
  const effectiveStatus = status || (
    draft.status === 'active'
    && draft.expiresAt <= new Date()
      ? 'expired'
      : draft.status
  );
  return {
    draft_id: draft.draftId,
    conversation_id: String(draft.conversation),
    status: effectiveStatus,
    version: version || draft.version,
    expires_at: expiresAt || draft.expiresAt,
    final_message_id: (
      effectiveStatus === 'finalized'
      && draft.finalMessage
    )
      ? String(draft.finalMessage)
      : null,
    ...(includeText && effectiveStatus === 'active'
      ? { text: decrypt(draft.textEncrypted) }
      : {}),
  };
};
const serializeFinalMessage = message => ({
  message_id: String(message._id),
  conversation_id: String(message.conversation),
  sequence: message.sequence,
  sender: {
    type: 'bot',
    bot_id: message.botAuthor.botId,
    username: message.botAuthor.username,
    display_name: message.botAuthor.displayName,
    verification_status: message.botAuthor.verificationStatus,
    automated: true,
  },
  type: 'text',
  text: message.encrypted ? decrypt(message.content) : message.content,
  created_at: message.createdAt,
});
const findReplay = async ({
  botId,
  keyHash,
  requestHash,
  operation,
  session,
}) => {
  const mutation = await BotDraftMutation.findOne({
    bot: botId,
    idempotencyKeyHash: keyHash,
  })
    .select('+idempotencyKeyHash +requestHash')
    .session(session);
  if (!mutation) return null;
  if (
    mutation.requestHash !== requestHash
    || mutation.operation !== operation
  ) {
    throw botError(
      409,
      'Idempotency key was used for another draft mutation',
      'BOT_IDEMPOTENCY_CONFLICT'
    );
  }
  const draft = await BotMessageDraft.findById(mutation.draft)
    .select('+textEncrypted +audienceUser +developerKeyHash')
    .session(session);
  if (!draft) {
    throw botError(
      409,
      'Idempotent draft mutation requires repair',
      'BOT_DRAFT_RESOURCE_MISSING'
    );
  }
  let message = null;
  if (mutation.resourceMessage) {
    message = await Message.findById(mutation.resourceMessage).session(session);
    if (!message) {
      throw botError(
        409,
        'Finalized draft message requires repair',
        'BOT_DRAFT_RESOURCE_MISSING'
      );
    }
  }
  return {
    draft: serializeDraft({
      draft,
      status: mutation.resultStatus,
      version: mutation.resultVersion,
      expiresAt: mutation.resultExpiresAt,
    }),
    message: message ? serializeFinalMessage(message) : null,
    idempotentReplay: true,
  };
};
const createDraftOutbox = async ({
  draft,
  eventType,
  status,
  session,
}) => ChatOutboxEvent.create([{
  eventId: crypto.randomUUID(),
  aggregateType: 'bot',
  aggregateId: draft._id,
  conversation: draft.conversation,
  audienceType: 'explicit',
  eventType,
  payload: {
    draftId: draft.draftId,
    conversationId: draft.conversation,
    audienceUserIds: [String(draft.audienceUser)],
    status,
    version: draft.version,
    expiresAt: draft.expiresAt,
  },
}], { session });
const writeMutation = async ({
  context,
  draft,
  operation,
  keyHash,
  requestHash,
  message = null,
  session,
}) => BotDraftMutation.create([{
  mutationId: crypto.randomUUID(),
  bot: context.bot._id,
  draft: draft._id,
  operation,
  idempotencyKeyHash: keyHash,
  requestHash,
  resultStatus: draft.status,
  resultVersion: draft.version,
  resultExpiresAt: draft.expiresAt,
  resourceMessage: message?._id || null,
  retentionReviewAt: retentionDate(),
}], { session });

const updateBotStreamingDraft = async ({
  bot,
  credential,
  idempotencyKey,
  developerDraftKey,
  conversationId,
  text,
  expectedVersion = null,
}) => {
  requireFeature();
  const safeKey = normalizeIdempotencyKey(idempotencyKey);
  const safeDraftKey = normalizeDraftKey(developerDraftKey);
  const safeConversationId = normalizeObjectId(conversationId, 'conversation');
  const version = normalizeExpectedVersion(expectedVersion, {
    allowNull: true,
  });
  const validation = validateTextMessageContent(text);
  if (validation.error) {
    throw botError(400, validation.error, 'BOT_DRAFT_CONTENT_INVALID');
  }
  const developerKeyHash = draftKeyHash({
    botId: bot.botId,
    conversationId: safeConversationId,
    key: safeDraftKey,
  });
  const requestShape = {
    conversationId: String(safeConversationId),
    developerKeyHash,
    text: validation.value,
    expectedVersion: version,
  };
  const requestHash = hashActionRequest({
    botId: bot.botId,
    method: 'update_message_draft',
    requestShape,
  });
  const keyHash = hashIdempotencyKey({
    botId: bot.botId,
    method: 'update_message_draft',
    key: safeKey,
  });
  return runBotTransaction(async session => {
    const context = await resolveContext({
      botId: bot._id,
      credentialId: credential._id,
      conversationId: safeConversationId,
      session,
    });
    const replay = await findReplay({
      botId: context.bot._id,
      keyHash,
      requestHash,
      operation: 'update',
      session,
    });
    if (replay) return replay;
    let draft = await BotMessageDraft.findOne({
      bot: context.bot._id,
      conversation: context.conversation._id,
      developerKeyHash,
    })
      .select('+textEncrypted +audienceUser +developerKeyHash +contentHash')
      .session(session);
    const nextExpiry = new Date(Date.now() + expirySeconds() * 1000);
    if (!draft) {
      if (version !== null) {
        throw botError(
          409,
          'Draft does not exist at the expected version',
          'BOT_DRAFT_VERSION_CONFLICT'
        );
      }
      const newDraftId = crypto.randomUUID();
      [draft] = await BotMessageDraft.create([{
        draftId: newDraftId,
        bot: context.bot._id,
        directChat: context.directChat._id,
        conversation: context.conversation._id,
        audienceUser: context.directChat.user,
        developerKeyHash,
        textEncrypted: encrypt(validation.value),
        contentHash: contentHash({
          botId: context.bot.botId,
          draftId: newDraftId,
          text: validation.value,
        }),
        status: 'active',
        version: 1,
        expiresAt: nextExpiry,
        retentionReviewAt: retentionDate(),
      }], { session });
    } else {
      if (
        draft.status !== 'active'
        || draft.expiresAt <= new Date()
      ) {
        throw botError(
          409,
          'Draft is no longer active',
          'BOT_DRAFT_UNAVAILABLE'
        );
      }
      if (version === null || draft.version !== version) {
        throw botError(
          409,
          'Draft changed before this update',
          'BOT_DRAFT_VERSION_CONFLICT'
        );
      }
      draft = await BotMessageDraft.findOneAndUpdate(
        {
          _id: draft._id,
          status: 'active',
          version,
          expiresAt: { $gt: new Date() },
        },
        {
          $set: {
            textEncrypted: encrypt(validation.value),
            contentHash: contentHash({
              botId: context.bot.botId,
              draftId: draft.draftId,
              text: validation.value,
            }),
            expiresAt: nextExpiry,
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session }
      )
        .select('+textEncrypted +audienceUser +developerKeyHash +contentHash');
      if (!draft) {
        throw botError(
          409,
          'Draft changed before this update',
          'BOT_DRAFT_VERSION_CONFLICT'
        );
      }
    }
    await createDraftOutbox({
      draft,
      eventType: 'bot.message_draft_changed',
      status: 'active',
      session,
    });
    await writeMutation({
      context,
      draft,
      operation: 'update',
      keyHash,
      requestHash,
      session,
    });
    return {
      draft: serializeDraft({ draft }),
      message: null,
      idempotentReplay: false,
    };
  });
};
const finalizeBotStreamingDraft = async ({
  bot,
  credential,
  idempotencyKey,
  developerDraftKey,
  conversationId,
  expectedVersion,
  text,
}) => {
  requireFeature();
  const safeKey = normalizeIdempotencyKey(idempotencyKey);
  const safeDraftKey = normalizeDraftKey(developerDraftKey);
  const safeConversationId = normalizeObjectId(conversationId, 'conversation');
  const version = normalizeExpectedVersion(expectedVersion);
  let finalText = null;
  if (text !== undefined && text !== null) {
    const validation = validateTextMessageContent(text);
    if (validation.error) {
      throw botError(400, validation.error, 'BOT_DRAFT_CONTENT_INVALID');
    }
    finalText = validation.value;
  }
  const developerKeyHash = draftKeyHash({
    botId: bot.botId,
    conversationId: safeConversationId,
    key: safeDraftKey,
  });
  const requestShape = {
    conversationId: String(safeConversationId),
    developerKeyHash,
    expectedVersion: version,
    finalText,
  };
  const requestHash = hashActionRequest({
    botId: bot.botId,
    method: 'finalize_message_draft',
    requestShape,
  });
  const keyHash = hashIdempotencyKey({
    botId: bot.botId,
    method: 'finalize_message_draft',
    key: safeKey,
  });
  return runBotTransaction(async session => {
    const context = await resolveContext({
      botId: bot._id,
      credentialId: credential._id,
      conversationId: safeConversationId,
      session,
    });
    const replay = await findReplay({
      botId: context.bot._id,
      keyHash,
      requestHash,
      operation: 'finalize',
      session,
    });
    if (replay) return replay;
    const draft = await BotMessageDraft.findOne({
      bot: context.bot._id,
      conversation: context.conversation._id,
      developerKeyHash,
      status: 'active',
      version,
      expiresAt: { $gt: new Date() },
    })
      .select('+textEncrypted +audienceUser +developerKeyHash +contentHash')
      .session(session);
    if (!draft) {
      throw botError(
        409,
        'Draft cannot be finalized at the expected version',
        'BOT_DRAFT_VERSION_CONFLICT'
      );
    }
    const content = finalText ?? decrypt(draft.textEncrypted);
    const sequence = await allocateConversationSequence({
      conversationId: context.conversation._id,
      session,
    });
    const [message] = await Message.create([{
      sender: null,
      senderType: 'bot',
      botSender: context.bot._id,
      botAuthor: {
        botId: context.bot.botId,
        username: context.bot.username,
        displayName: context.bot.displayName,
        verificationStatus: context.bot.verificationStatus,
        automated: true,
      },
      conversation: context.conversation._id,
      sequence,
      clientMessageId:
        `bot-draft:${context.bot.botId}:${draft.draftId}`,
      type: 'text',
      content: encrypt(content),
      encrypted: true,
      version: 0,
      expiresAt: messageExpiry(context.conversation),
    }], { session });
    await upsertMessageSearchIndex({
      message,
      content,
      session,
    });
    const finalized = await BotMessageDraft.findOneAndUpdate(
      { _id: draft._id, status: 'active', version },
      {
        $set: {
          textEncrypted: encrypt(content),
          contentHash: contentHash({
            botId: context.bot.botId,
            draftId: draft.draftId,
            text: content,
          }),
          status: 'finalized',
          finalMessage: message._id,
          finalizedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    )
      .select('+textEncrypted +audienceUser +developerKeyHash +contentHash');
    if (!finalized) {
      throw botError(
        409,
        'Draft changed while finalizing',
        'BOT_DRAFT_VERSION_CONFLICT'
      );
    }
    await ChatOutboxEvent.create([{
      eventId: crypto.randomUUID(),
      aggregateType: 'message',
      aggregateId: message._id,
      conversation: context.conversation._id,
      conversationSequence: sequence,
      audienceType: 'explicit',
      eventType: 'message.created',
      payload: {
        messageId: message._id,
        conversationId: context.conversation._id,
        sequence,
        audienceUserIds: [String(context.directChat.user)],
        actorType: 'bot',
        botId: context.bot.botId,
        version: 0,
      },
    }], { session });
    await createDraftOutbox({
      draft: finalized,
      eventType: 'bot.message_draft_finalized',
      status: 'finalized',
      session,
    });
    await BotDirectChat.updateOne(
      { _id: context.directChat._id, status: 'active' },
      { $set: { lastBotMessageAt: message.createdAt } },
      { session }
    );
    await writeMutation({
      context,
      draft: finalized,
      operation: 'finalize',
      keyHash,
      requestHash,
      message,
      session,
    });
    return {
      draft: serializeDraft({ draft: finalized }),
      message: serializeFinalMessage(message),
      idempotentReplay: false,
    };
  });
};
const cancelBotStreamingDraft = async ({
  bot,
  credential,
  idempotencyKey,
  developerDraftKey,
  conversationId,
  expectedVersion,
}) => {
  requireFeature();
  const safeKey = normalizeIdempotencyKey(idempotencyKey);
  const safeDraftKey = normalizeDraftKey(developerDraftKey);
  const safeConversationId = normalizeObjectId(conversationId, 'conversation');
  const version = normalizeExpectedVersion(expectedVersion);
  const developerKeyHash = draftKeyHash({
    botId: bot.botId,
    conversationId: safeConversationId,
    key: safeDraftKey,
  });
  const requestShape = {
    conversationId: String(safeConversationId),
    developerKeyHash,
    expectedVersion: version,
  };
  const requestHash = hashActionRequest({
    botId: bot.botId,
    method: 'cancel_message_draft',
    requestShape,
  });
  const keyHash = hashIdempotencyKey({
    botId: bot.botId,
    method: 'cancel_message_draft',
    key: safeKey,
  });
  return runBotTransaction(async session => {
    const context = await resolveContext({
      botId: bot._id,
      credentialId: credential._id,
      conversationId: safeConversationId,
      session,
    });
    const replay = await findReplay({
      botId: context.bot._id,
      keyHash,
      requestHash,
      operation: 'cancel',
      session,
    });
    if (replay) return replay;
    const draft = await BotMessageDraft.findOneAndUpdate(
      {
        bot: context.bot._id,
        conversation: context.conversation._id,
        developerKeyHash,
        status: 'active',
        version,
        expiresAt: { $gt: new Date() },
      },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    )
      .select('+textEncrypted +audienceUser +developerKeyHash +contentHash');
    if (!draft) {
      throw botError(
        409,
        'Draft cannot be cancelled at the expected version',
        'BOT_DRAFT_VERSION_CONFLICT'
      );
    }
    await createDraftOutbox({
      draft,
      eventType: 'bot.message_draft_cancelled',
      status: 'cancelled',
      session,
    });
    await writeMutation({
      context,
      draft,
      operation: 'cancel',
      keyHash,
      requestHash,
      session,
    });
    return {
      draft: serializeDraft({ draft }),
      message: null,
      idempotentReplay: false,
    };
  });
};
const getBotStreamingDraft = async ({
  draftId,
  userId,
}) => {
  requireFeature();
  const normalizedUserId = normalizeObjectId(userId, 'user');
  const draft = await BotMessageDraft.findOne({
    draftId: String(draftId || '').trim().toLowerCase(),
    audienceUser: normalizedUserId,
  })
    .select('+textEncrypted +audienceUser')
    .lean();
  if (!draft) {
    throw botError(404, 'Streaming draft not found', 'BOT_DRAFT_NOT_FOUND');
  }
  const [chat, user] = await Promise.all([
    BotDirectChat.findOne({
      _id: draft.directChat,
      conversation: draft.conversation,
      user: normalizedUserId,
      status: 'active',
    }).lean(),
    User.findOne({
      _id: normalizedUserId,
      isActive: true,
    }).select('_id').lean(),
  ]);
  if (!chat || !user) {
    throw botError(404, 'Streaming draft not found', 'BOT_DRAFT_NOT_FOUND');
  }
  return serializeDraft({ draft, includeText: true });
};

module.exports = {
  cancelBotStreamingDraft,
  finalizeBotStreamingDraft,
  getBotStreamingDraft,
  updateBotStreamingDraft,
};
