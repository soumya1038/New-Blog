const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotDirectChat = require('../models/BotDirectChat');
const BotInstallation = require('../models/BotInstallation');
const BotMediaGroup = require('../models/BotMediaGroup');
const BotTokenCredential = require('../models/BotTokenCredential');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationTopic = require('../models/ConversationTopic');
const Message = require('../models/Message');
const { decrypt, encrypt } = require('../utils/encryption');
const {
  isChatPhase2FeatureEnabled,
  isChatPhase7FeatureEnabled,
} = require('../utils/chatFeatureFlags');
const {
  normalizeFileName,
  normalizeOptionalFileCaption,
} = require('../utils/messageValidation');
const {
  allocateConversationSequence,
} = require('./conversationFoundationService');
const {
  searchableMessageText,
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

const MEDIA_KINDS = Object.freeze([
  'image',
  'video',
  'audio',
  'voice',
  'video_note',
  'document',
  'gif',
  'sticker',
]);
const requireFeature = () => {
  if (
    !isChatPhase7FeatureEnabled('botMedia')
    || !isChatPhase2FeatureEnabled('richMessages')
    || !isChatPhase2FeatureEnabled('mediaPipeline')
  ) {
    throw botError(404, 'Bot media is not enabled', 'FEATURE_DISABLED');
  }
};
const normalizeObjectId = (value, label) => {
  if (!mongoose.isValidObjectId(value)) {
    throw botError(400, `Invalid ${label}`, 'BOT_MEDIA_TARGET_INVALID');
  }
  return new mongoose.Types.ObjectId(String(value));
};
const normalizeKind = value => {
  const kind = String(value || '').trim().toLowerCase();
  if (!MEDIA_KINDS.includes(kind)) {
    throw botError(400, 'Unsupported bot media kind', 'BOT_MEDIA_KIND_INVALID');
  }
  return kind;
};
const normalizeAssetIds = values => {
  if (
    !Array.isArray(values)
    || values.length < 1
    || values.length > 10
    || new Set(values.map(String)).size !== values.length
    || values.some(value => !mongoose.isValidObjectId(value))
  ) {
    throw botError(
      400,
      'Between 1 and 10 unique media assets are required',
      'BOT_MEDIA_ASSETS_INVALID'
    );
  }
  return values.map(value => new mongoose.Types.ObjectId(String(value)));
};
const normalizeCaption = value => {
  const validation = normalizeOptionalFileCaption(value);
  if (validation.error) {
    throw botError(400, validation.error, 'BOT_MEDIA_CAPTION_INVALID');
  }
  return validation.value;
};
const getExpiry = conversation => (
  conversation.retention?.mode === 'auto_delete'
  && Number(conversation.retention?.seconds) > 0
)
  ? new Date(
    Date.now() + Number(conversation.retention.seconds) * 1000
  )
  : null;
const serializeAsset = asset => ({
  file_id: String(asset._id),
  kind: asset.kind,
  status: asset.status,
  mime_type: asset.mimeType,
  original_name: asset.originalName || null,
  byte_size: asset.byteSize,
  width: asset.width || null,
  height: asset.height || null,
  duration_ms: asset.durationMs || null,
  ready_at: asset.readyAt || null,
  created_at: asset.createdAt,
});
const serializeMessage = (message, asset) => ({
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
  caption: message.caption
    ? (message.encrypted ? decrypt(message.caption) : message.caption)
    : null,
  media_group_id: message.mediaGroupId || null,
  media: serializeAsset(asset),
  created_at: message.createdAt,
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
    scopes: { $all: ['messages:write', 'media:write'] },
  }).session(session);
  if (!credential) {
    throw botError(
      401,
      'Bot credential is no longer authorized for media',
      'BOT_TOKEN_INVALID'
    );
  }
  return credential;
};
const currentBotForMedia = async ({ botId, session }) => {
  const bot = await BotAccount.findOne({
    _id: botId,
    status: 'active',
    allowedScopes: { $all: ['messages:write', 'media:write'] },
  }).session(session);
  if (!bot) {
    throw botError(
      403,
      'Bot is not authorized to send media',
      'BOT_ACTION_SCOPE_REQUIRED'
    );
  }
  return bot;
};
const resolveTarget = async ({
  currentBot,
  conversationId,
  topicId,
  session,
  mediaCount = 0,
}) => {
  const conversation = await Conversation.findOne({
    _id: conversationId,
    status: 'active',
    type: { $in: ['group', 'forum', 'bot'] },
  }).session(session);
  if (!conversation) {
    throw botError(404, 'Conversation not found', 'BOT_MEDIA_TARGET_INVALID');
  }
  let directChat = null;
  let installation = null;
  let audienceType = 'active_conversation_members';
  let audienceUserIds = null;
  if (conversation.type === 'bot') {
    if (
      !isChatPhase7FeatureEnabled('botDirectChats')
      || topicId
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
        'Bot is not authorized to send group media',
        'BOT_ACTION_SCOPE_REQUIRED'
      );
    }
    installation = await BotInstallation.findOne({
      bot: currentBot._id,
      conversation: conversation._id,
      status: 'active',
      'permissions.sendMessages': true,
      'permissions.sendMedia': true,
    }).session(session);
    if (!installation) {
      throw botError(
        403,
        'Bot does not have media permission in this group',
        'BOT_INSTALLATION_MEDIA_PERMISSION_REQUIRED'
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
  let firstTopicSequence = null;
  if (topicId) {
    const query = {
      _id: topicId,
      conversation: conversation._id,
      status: 'open',
      ...(installation?.permissions.manageMessages
        ? {}
        : { postingRole: 'member' }),
    };
    if (mediaCount > 0) {
      topic = await ConversationTopic.findOneAndUpdate(
        query,
        {
          $inc: {
            lastSequence: mediaCount,
            messageCount: mediaCount,
          },
          $set: { lastMessageAt: new Date() },
        },
        { returnDocument: 'after', session }
      );
      firstTopicSequence = topic
        ? topic.lastSequence - mediaCount + 1
        : null;
    } else {
      topic = await ConversationTopic.findOne(query).session(session);
    }
    if (!topic) {
      throw botError(
        403,
        'Bot cannot post media in this topic',
        'BOT_TOPIC_SEND_PERMISSION_REQUIRED'
      );
    }
  }
  return {
    conversation,
    directChat,
    installation,
    audienceType,
    audienceUserIds,
    topic,
    firstTopicSequence,
  };
};
const authorizeBotMediaTarget = async ({
  bot,
  credential,
  conversationId,
  topicId = null,
}) => {
  requireFeature();
  const safeConversationId = normalizeObjectId(conversationId, 'conversation');
  const safeTopicId = topicId ? normalizeObjectId(topicId, 'topic') : null;
  return runBotTransaction(async session => {
    const currentBot = await currentBotForMedia({
      botId: bot._id,
      session,
    });
    await validateCredential({
      credentialId: credential._id,
      botId: currentBot._id,
      session,
    });
    const target = await resolveTarget({
      currentBot,
      conversationId: safeConversationId,
      topicId: safeTopicId,
      session,
    });
    return {
      bot: currentBot,
      conversation: target.conversation,
      topic: target.topic,
    };
  });
};
const registerBotMediaAsset = async ({
  bot,
  credential,
  conversationId,
  topicId = null,
  kind,
  storageProvider,
  storageKey,
  resourceType = '',
  deliveryType = '',
  format = '',
  mimeType,
  originalName,
  byteSize,
  width = null,
  height = null,
  durationMs = null,
  checksumSha256,
}) => {
  requireFeature();
  const safeConversationId = normalizeObjectId(conversationId, 'conversation');
  const safeTopicId = topicId ? normalizeObjectId(topicId, 'topic') : null;
  const safeKind = normalizeKind(kind);
  const safeStorageProvider = String(storageProvider || '').trim();
  const safeStorageKey = String(storageKey || '').trim();
  const safeMimeType = String(mimeType || '').trim().toLowerCase();
  const safeName = normalizeFileName(originalName, `bot-${safeKind}`);
  const safeBytes = Number(byteSize);
  const safeChecksum = String(checksumSha256 || '').trim().toLowerCase();
  if (
    safeStorageProvider !== 'cloudinary'
    || !safeStorageKey
    || safeStorageKey.length > 1024
    || !safeMimeType
    || safeMimeType.length > 255
    || !Number.isSafeInteger(safeBytes)
    || safeBytes < 1
    || !/^[a-f0-9]{64}$/.test(safeChecksum)
  ) {
    throw botError(400, 'Invalid bot media metadata', 'BOT_MEDIA_METADATA_INVALID');
  }
  return runBotTransaction(async session => {
    const currentBot = await currentBotForMedia({
      botId: bot._id,
      session,
    });
    await validateCredential({
      credentialId: credential._id,
      botId: currentBot._id,
      session,
    });
    await resolveTarget({
      currentBot,
      conversationId: safeConversationId,
      topicId: safeTopicId,
      session,
    });
    const [asset] = await ChatMediaAsset.create([{
      owner: null,
      botOwner: currentBot._id,
      conversation: safeConversationId,
      kind: safeKind,
      status: 'processing',
      storageProvider: safeStorageProvider,
      storageKey: safeStorageKey,
      providerMetadata: {
        resourceType: String(resourceType || '').slice(0, 40),
        deliveryType: String(deliveryType || '').slice(0, 40),
        format: String(format || '').slice(0, 40),
      },
      mimeType: safeMimeType,
      originalName: safeName,
      byteSize: safeBytes,
      width: width == null ? null : Number(width),
      height: height == null ? null : Number(height),
      durationMs: durationMs == null ? null : Number(durationMs),
      checksumSha256: safeChecksum,
      scan: { verdict: 'pending', attempts: 0 },
    }], { session });
    return serializeAsset(asset);
  });
};
const getBotMediaAsset = async ({
  bot,
  credential,
  assetId,
}) => {
  requireFeature();
  const safeAssetId = normalizeObjectId(assetId, 'media asset');
  return runBotTransaction(async session => {
    const currentBot = await currentBotForMedia({
      botId: bot._id,
      session,
    });
    await validateCredential({
      credentialId: credential._id,
      botId: currentBot._id,
      session,
    });
    const asset = await ChatMediaAsset.findOne({
      _id: safeAssetId,
      botOwner: currentBot._id,
      status: { $ne: 'deleted' },
    }).session(session);
    if (!asset) {
      throw botError(404, 'Bot media asset not found', 'BOT_MEDIA_ASSET_NOT_FOUND');
    }
    return serializeAsset(asset);
  });
};
const loadReplay = async ({ action, conversationId, topicId, assetIds, session }) => {
  const unavailable = () => botError(409, 'Idempotent bot media is unavailable', 'BOT_MEDIA_RESOURCE_MISSING');
  if (
    action.messages.length !== assetIds.length || action.assets.length !== assetIds.length
    || action.assets.some((id, index) => String(id) !== String(assetIds[index]))
  ) throw unavailable();
  const messages = await Message.find({
    _id: { $in: action.messages },
    conversation: conversationId,
    topic: topicId,
    botSender: action.bot,
    senderType: 'bot',
    mediaGroupId: action.mediaGroupId,
    deletedForEveryone: { $ne: true },
  }).session(session);
  const assets = await ChatMediaAsset.find({
    _id: { $in: assetIds },
    botOwner: action.bot,
    conversation: conversationId,
    status: 'ready',
    'scan.verdict': 'clean',
  }).session(session);
  const messagesById = new Map(messages.map(item => [String(item._id), item]));
  const assetsById = new Map(assets.map(item => [String(item._id), item]));
  const ordered = action.messages.map((id, index) => ({
    message: messagesById.get(String(id)),
    asset: assetsById.get(String(assetIds[index])),
  }));
  if (ordered.some(({ message, asset }) => (
    !message || !asset || String(message.mediaAsset) !== String(asset._id) || String(asset.message) !== String(message._id)
  ))) throw unavailable();
  return ordered.map(({ message, asset }) => serializeMessage(message, asset));
};
const sendBotMediaGroup = async ({
  bot,
  credential,
  idempotencyKey,
  conversationId,
  topicId = null,
  assetIds,
  caption = '',
}) => {
  requireFeature();
  const safeKey = normalizeIdempotencyKey(idempotencyKey);
  const safeConversationId = normalizeObjectId(conversationId, 'conversation');
  const safeTopicId = topicId ? normalizeObjectId(topicId, 'topic') : null;
  const safeAssetIds = normalizeAssetIds(assetIds);
  const safeCaption = normalizeCaption(caption);
  const requestShape = {
    conversationId: String(safeConversationId),
    topicId: safeTopicId ? String(safeTopicId) : null,
    assetIds: safeAssetIds.map(String),
    caption: safeCaption,
  };
  const requestHash = hashActionRequest({
    botId: bot.botId,
    method: 'send_media_group',
    requestShape,
  });
  const keyHash = hashIdempotencyKey({
    botId: bot.botId,
    method: 'send_media_group',
    key: safeKey,
  });
  return runBotTransaction(async session => {
    const currentBot = await currentBotForMedia({
      botId: bot._id,
      session,
    });
    const currentCredential = await validateCredential({
      credentialId: credential._id,
      botId: currentBot._id,
      session,
    });
    const existing = await BotMediaGroup.findOne({
      bot: currentBot._id,
      idempotencyKeyHash: keyHash,
    })
      .select('+idempotencyKeyHash +requestHash')
      .session(session);
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw botError(
          409,
          'Idempotency key was used for different media',
          'BOT_IDEMPOTENCY_CONFLICT'
        );
      }
      await resolveTarget({ currentBot, conversationId: safeConversationId, topicId: safeTopicId, session });
      return {
        action_id: existing.actionId,
        media_group_id: existing.mediaGroupId,
        messages: await loadReplay({
          action: existing, conversationId: safeConversationId, topicId: safeTopicId, assetIds: safeAssetIds, session,
        }),
        idempotentReplay: true,
      };
    }
    const target = await resolveTarget({
      currentBot,
      conversationId: safeConversationId,
      topicId: safeTopicId,
      session,
      mediaCount: safeAssetIds.length,
    });
    const assets = await ChatMediaAsset.find({
      _id: { $in: safeAssetIds },
      botOwner: currentBot._id,
      conversation: target.conversation._id,
      status: 'ready',
      message: null,
      'scan.verdict': 'clean',
    }).session(session);
    const assetById = new Map(assets.map(asset => [String(asset._id), asset]));
    if (assetById.size !== safeAssetIds.length) {
      throw botError(
        409,
        'Every bot media asset must be clean, ready, unused and in the target conversation',
        'BOT_MEDIA_NOT_READY'
      );
    }
    const orderedAssets = safeAssetIds.map(id => assetById.get(String(id)));
    const mediaGroupId = orderedAssets.length > 1
      ? crypto.randomUUID()
      : null;
    const messages = [];
    for (let index = 0; index < orderedAssets.length; index += 1) {
      const asset = orderedAssets[index];
      const sequence = await allocateConversationSequence({
        conversationId: target.conversation._id,
        session,
      });
      const itemCaption = index === 0 ? safeCaption : '';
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
        group: target.installation?.legacyGroup || null,
        conversation: target.conversation._id,
        sequence,
        topic: target.topic?._id || null,
        topicKey: target.topic?.key || '',
        topicSequence: target.firstTopicSequence == null
          ? null
          : target.firstTopicSequence + index,
        clientMessageId:
          `bot-media:${currentBot.botId}:${keyHash.slice(0, 48)}:${index}`,
        type: asset.kind,
        content: encrypt(itemCaption || `[${asset.kind}]`),
        caption: itemCaption ? encrypt(itemCaption) : null,
        mediaAsset: asset._id,
        mediaGroupId,
        fileName: asset.originalName,
        fileSize: asset.byteSize,
        mimeType: asset.mimeType,
        encrypted: true,
        version: 0,
        expiresAt: getExpiry(target.conversation),
      }], { session });
      const linked = await ChatMediaAsset.updateOne(
        {
          _id: asset._id,
          botOwner: currentBot._id,
          status: 'ready',
          message: null,
        },
        { $set: { message: message._id, linkedAt: new Date() } },
        { session }
      );
      if (linked.modifiedCount !== 1) {
        throw botError(
          409,
          'Bot media asset was already used',
          'BOT_MEDIA_ALREADY_USED'
        );
      }
      await upsertMessageSearchIndex({
        message,
        content: searchableMessageText({
          type: asset.kind,
          content: `[${asset.kind}]`,
          caption: itemCaption,
          fileName: asset.originalName,
        }),
        session,
      });
      await ChatOutboxEvent.create([{
        eventId: crypto.randomUUID(),
        aggregateType: 'message',
        aggregateId: message._id,
        conversation: target.conversation._id,
        conversationSequence: sequence,
        audienceType: target.audienceType,
        eventType: 'message.created',
        payload: {
          messageId: message._id,
          conversationId: target.conversation._id,
          sequence,
          topicKey: message.topicKey,
          topicSequence: message.topicSequence,
          actorType: 'bot',
          botId: currentBot.botId,
          messageType: asset.kind,
          mediaGroupId,
          ...(target.audienceUserIds
            ? { audienceUserIds: target.audienceUserIds }
            : {}),
          version: 0,
        },
      }], { session });
      messages.push(message);
    }
    if (target.directChat) {
      await BotDirectChat.updateOne(
        { _id: target.directChat._id, status: 'active' },
        {
          $set: {
            lastBotMessageAt: messages[messages.length - 1].createdAt,
          },
        },
        { session }
      );
    }
    const [action] = await BotMediaGroup.create([{
      actionId: crypto.randomUUID(),
      bot: currentBot._id,
      tokenCredential: currentCredential._id,
      conversation: target.conversation._id,
      topic: target.topic?._id || null,
      idempotencyKeyHash: keyHash,
      requestHash,
      mediaGroupId,
      assets: orderedAssets.map(asset => asset._id),
      messages: messages.map(message => message._id),
      retentionReviewAt: retentionDate(),
    }], { session });
    return {
      action_id: action.actionId,
      media_group_id: mediaGroupId,
      messages: messages.map(
        (message, index) => serializeMessage(message, orderedAssets[index])
      ),
      idempotentReplay: false,
    };
  });
};

module.exports = {
  MEDIA_KINDS,
  authorizeBotMediaTarget,
  getBotMediaAsset,
  registerBotMediaAsset,
  sendBotMediaGroup,
};
