const crypto = require('crypto');
const mongoose = require('mongoose');
const Channel = require('../models/Channel');
const ChannelPostMetric = require('../models/ChannelPostMetric');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Message = require('../models/Message');
const MessageRevision = require('../models/MessageRevision');
const ChannelPostDiscussionThread = require('../models/ChannelPostDiscussionThread');
const User = require('../models/User');
const { encrypt, decrypt } = require('../utils/encryption');
const { isChatPhase4FeatureEnabled } = require('../utils/chatFeatureFlags');
const { instrumentChatOperation } = require('../utils/chatOperationalTelemetry');
const { validateTextMessageContent } = require('../utils/messageValidation');
const {
  allocateConversationSequence,
} = require('./conversationFoundationService');
const {
  getMessageExpiry,
  normalizeClientMessageId,
  runTransactionWithRetry,
} = require('./orderedMessageCommandService');
const { upsertMessageSearchIndex } = require('./chatSearchIndexService');
const {
  assertChannelPermission,
  getChannelContext,
  normalizeChannelKey,
} = require('./channelFoundationService');
const { runGroupCommandGate } = require('./groupCommandGateService');
const {
  incrementChannelAnalytics,
} = require('./channelAnalyticsCounterService');

const postError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const requireFeature = () => {
  if (!isChatPhase4FeatureEnabled('channelPosts')) {
    throw postError(404, 'Channel posts are not enabled', 'FEATURE_DISABLED');
  }
};
const normalizePostNumber = value => {
  const postNumber = Number(value);
  if (!Number.isSafeInteger(postNumber) || postNumber < 1) {
    throw postError(400, 'Invalid channel post number', 'INVALID_CHANNEL_POST_NUMBER');
  }
  return postNumber;
};
const normalizeExpectedVersion = value => {
  const expectedVersion = Number(value);
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
    throw postError(400, 'A non-negative expected version is required', 'INVALID_VERSION');
  }
  return expectedVersion;
};
const normalizeIdentityMode = value => {
  const mode = String(value || 'channel').trim().toLowerCase();
  if (!['channel', 'administrator'].includes(mode)) {
    throw postError(400, 'Posting identity must be channel or administrator', 'INVALID_POSTING_IDENTITY');
  }
  return mode;
};
const safeLimit = value => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return 30;
  return Math.min(100, parsed);
};
const readRichPayload = message => {
  if (!message.richPayload) return null;
  const payload = JSON.parse(
    message.encrypted === false
      ? message.richPayload
      : decrypt(message.richPayload)
  );
  if (message.type === 'poll' && payload.quiz) {
    const { correctOptionIndex, explanation, ...publicPayload } = payload;
    return publicPayload;
  }
  return payload;
};

const authorSnapshot = async ({ context, identityMode, session }) => {
  if (identityMode === 'channel') {
    return {
      channelAuthorDisplay: null,
      channelAuthorProfileVisible: false,
    };
  }
  if (!context.channel.signaturesEnabled) {
    throw postError(
      409,
      'Administrator signatures are disabled for this channel',
      'CHANNEL_SIGNATURES_DISABLED'
    );
  }
  const user = await User.findById(context.userId)
    .select('fullName username isActive')
    .session(session)
    .lean();
  if (!user || user.isActive === false) {
    throw postError(403, 'Administrator profile is unavailable', 'ACCOUNT_RESTRICTED');
  }
  const display = String(
    context.administrator.customTitle
    || user.fullName
    || user.username
    || 'Administrator'
  ).trim().slice(0, 120);
  return {
    channelAuthorDisplay: encrypt(display),
    channelAuthorProfileVisible: context.channel.showAuthorProfiles === true,
  };
};

const serializeChannelPost = message => {
  const deleted = message.deletedForEveryone === true;
  const identityMode = message.channelIdentityMode || 'channel';
  const authorDisplay = identityMode === 'administrator' && message.channelAuthorDisplay
    ? decrypt(message.channelAuthorDisplay)
    : null;
  return {
    id: message._id,
    channelId: message.channel,
    conversationId: message.conversation,
    postNumber: message.channelPostNumber,
    sequence: message.sequence,
    type: message.type,
    content: deleted ? '' : (message.encrypted ? decrypt(message.content) : message.content),
    caption: deleted || !message.caption
      ? null
      : (message.encrypted ? decrypt(message.caption) : message.caption),
    richPayload: deleted ? null : readRichPayload(message),
    mediaAsset: deleted ? null : message.mediaAsset,
    mediaGroupId: deleted ? null : message.mediaGroupId,
    fileName: deleted ? null : message.fileName,
    fileSize: deleted ? null : message.fileSize,
    mimeType: deleted ? null : message.mimeType,
    allowDownload: deleted ? false : message.allowDownload !== false,
    silent: Boolean(message.silent),
    deleted,
    identity: identityMode === 'administrator'
      ? {
        mode: 'administrator',
        display: authorDisplay,
        ...(message.channelAuthorProfileVisible ? { userId: message.sender } : {}),
      }
      : { mode: 'channel' },
    version: message.version,
    editedAt: message.editedAt,
    createdAt: message.createdAt,
    updatedAt: message.updatedAt,
  };
};

const createOutboxEvent = async ({
  message,
  channel,
  eventType,
  actorUserId,
  session,
}) => {
  await ChatOutboxEvent.create([{
    eventId: crypto.randomUUID(),
    aggregateType: 'message',
    aggregateId: message._id,
    conversation: message.conversation,
    conversationSequence: message.sequence,
    audienceType: 'active_conversation_members',
    eventType,
    payload: {
      messageId: message._id,
      conversationId: message.conversation,
      sequence: message.sequence,
      channelId: channel._id,
      channelKey: channel.key,
      postNumber: message.channelPostNumber,
      identityMode: message.channelIdentityMode,
      silent: Boolean(message.silent),
      version: message.version,
      senderId: actorUserId,
    },
  }], { session });
};

const createChannelPostRecord = async ({
  context,
  author,
  clientMessageId,
  type,
  content,
  caption = null,
  richPayload = null,
  mediaAsset = null,
  mediaGroupId = null,
  fileName = null,
  fileSize = null,
  mimeType = null,
  allowDownload = true,
  silent = false,
  searchText = '',
  session,
}) => {
  const sequence = await allocateConversationSequence({
    conversationId: context.conversation._id,
    session,
  });
  const [message] = await Message.create([{
    conversation: context.conversation._id,
    sequence,
    channel: context.channel._id,
    channelPostNumber: sequence,
    channelIdentityMode: author.identityMode,
    channelAuthorDisplay: author.channelAuthorDisplay,
    channelAuthorProfileVisible: author.channelAuthorProfileVisible,
    clientMessageId,
    sender: context.userId,
    receiver: null,
    group: null,
    type,
    content: encrypt(content),
    caption: caption ? encrypt(caption) : null,
    richPayload: richPayload ? encrypt(JSON.stringify(richPayload)) : null,
    richPayloadVersion: richPayload ? 1 : null,
    mediaAsset,
    mediaGroupId,
    fileName,
    fileSize,
    mimeType,
    allowDownload,
    encrypted: true,
    silent,
    delivered: true,
    version: 0,
    expiresAt: getMessageExpiry(context.conversation),
  }], { session });
  await ChannelPostMetric.create([{
    channel: context.channel._id,
    conversation: context.conversation._id,
    message: message._id,
    postNumber: sequence,
    authenticatedViewCount: 0,
    reactionCount: 0,
    forwardCount: 0,
    version: 0,
  }], { session });
  const counterUpdate = await Channel.updateOne(
    { _id: context.channel._id, status: 'active' },
    {
      $inc: { postCount: 1 },
      $set: { lastPublishedAt: message.createdAt },
    },
    { session }
  );
  if (counterUpdate.modifiedCount !== 1) {
    throw postError(409, 'Channel changed during publish', 'CHANNEL_STATE_MISMATCH');
  }
  await upsertMessageSearchIndex({
    message,
    content: searchText,
    session,
  });
  await createOutboxEvent({
    message,
    channel: context.channel,
    eventType: 'message.created',
    actorUserId: context.userId,
    session,
  });
  await incrementChannelAnalytics({
    channelId: context.channel._id,
    conversationId: context.conversation._id,
    at: message.createdAt,
    increments: { postsPublished: 1 },
    session,
  });
  return message;
};

const publishChannelTextPost = async ({
  channelKey,
  actorUserId,
  content,
  clientMessageId,
  identityMode = 'channel',
  silent = false,
}) => {
  requireFeature();
  const safeChannelKey = normalizeChannelKey(channelKey);
  const contentValidation = validateTextMessageContent(content);
  if (contentValidation.error) {
    throw postError(400, contentValidation.error, 'INVALID_CONTENT');
  }
  const safeClientMessageId = normalizeClientMessageId(clientMessageId);
  const safeIdentityMode = normalizeIdentityMode(identityMode);
  if (typeof silent !== 'boolean') {
    throw postError(400, 'silent must be boolean', 'INVALID_SILENT_SETTING');
  }

  const execute = () => runTransactionWithRetry(async session => {
    const context = await getChannelContext({
      channelKey: safeChannelKey,
      userId: actorUserId,
      session,
    });
    assertChannelPermission({ context, permission: 'publishPosts' });
    const existing = await Message.findOne({
      conversation: context.conversation._id,
      sender: context.userId,
      clientMessageId: safeClientMessageId,
    }).select('+channelAuthorDisplay').session(session);
    if (existing) {
      const sameCommand = (
        existing.channel
        && String(existing.channel) === String(context.channel._id)
        && existing.type === 'text'
        && (existing.encrypted ? decrypt(existing.content) : existing.content)
          === contentValidation.value
        && existing.channelIdentityMode === safeIdentityMode
        && existing.silent === silent
      );
      if (!sameCommand) {
        throw postError(
          409,
          'Channel post idempotency key was used with different data',
          'IDEMPOTENCY_CONFLICT'
        );
      }
      return {
        post: serializeChannelPost(existing),
        idempotentReplay: true,
      };
    }
    const author = await authorSnapshot({
      context,
      identityMode: safeIdentityMode,
      session,
    });
    const message = await createChannelPostRecord({
      context,
      author: {
        ...author,
        identityMode: safeIdentityMode,
      },
      clientMessageId: safeClientMessageId,
      type: 'text',
      content: contentValidation.value,
      silent,
      searchText: contentValidation.value,
      session,
    });
    return {
      post: serializeChannelPost(message),
      idempotentReplay: false,
    };
  });
  return runGroupCommandGate({
    groupId: `channel:${safeChannelKey}`,
    work: execute,
  });
};

const getChannelPost = async ({ channelKey, userId, postNumber }) => {
  requireFeature();
  const context = await getChannelContext({ channelKey, userId });
  const safePostNumber = normalizePostNumber(postNumber);
  if (safePostNumber < Math.max(1, Number(context.membership.historyStartSequence) || 1)) {
    throw postError(404, 'Channel post not found', 'CHANNEL_POST_NOT_FOUND');
  }
  const message = await Message.findOne({
    channel: context.channel._id,
    conversation: context.conversation._id,
    channelPostNumber: safePostNumber,
  }).select('+channelAuthorDisplay');
  if (!message) throw postError(404, 'Channel post not found', 'CHANNEL_POST_NOT_FOUND');
  return serializeChannelPost(message);
};

const listChannelPostsCore = async ({
  channelKey,
  userId,
  beforePostNumber = null,
  limit = 30,
}) => {
  requireFeature();
  const context = await getChannelContext({ channelKey, userId });
  const pageLimit = safeLimit(limit);
  const before = beforePostNumber === null || beforePostNumber === undefined
    ? null
    : normalizePostNumber(beforePostNumber);
  const historyStart = Math.max(1, Number(context.membership.historyStartSequence) || 1);
  const rows = await Message.find({
    channel: context.channel._id,
    conversation: context.conversation._id,
    channelPostNumber: {
      $gte: historyStart,
      ...(before ? { $lt: before } : {}),
    },
  })
    .sort({ channelPostNumber: -1, _id: -1 })
    .limit(pageLimit + 1)
    .select('+channelAuthorDisplay')
    .lean();
  const hasMore = rows.length > pageLimit;
  const page = rows.slice(0, pageLimit);
  return {
    posts: page.map(serializeChannelPost),
    pagination: {
      limit: pageLimit,
      hasMore,
      nextBeforePostNumber: hasMore
        ? page[page.length - 1].channelPostNumber
        : null,
    },
  };
};

const listChannelPosts = instrumentChatOperation({
  service: 'messaging',
  operationFromArgs: ({ beforePostNumber } = {}) => beforePostNumber == null
    ? 'channel_history_first_page'
    : 'channel_history_continuation_page',
}, listChannelPostsCore);

const editChannelTextPost = async ({
  channelKey,
  actorUserId,
  postNumber,
  content,
  expectedVersion,
}) => {
  requireFeature();
  const safeChannelKey = normalizeChannelKey(channelKey);
  const safePostNumber = normalizePostNumber(postNumber);
  const version = normalizeExpectedVersion(expectedVersion);
  const contentValidation = validateTextMessageContent(content);
  if (contentValidation.error) {
    throw postError(400, contentValidation.error, 'INVALID_CONTENT');
  }
  const execute = () => runTransactionWithRetry(async session => {
    const context = await getChannelContext({
      channelKey: safeChannelKey,
      userId: actorUserId,
      session,
    });
    assertChannelPermission({ context, permission: 'editPosts' });
    const existing = await Message.findOne({
      channel: context.channel._id,
      conversation: context.conversation._id,
      channelPostNumber: safePostNumber,
      type: 'text',
      deletedForEveryone: { $ne: true },
    }).select('+channelAuthorDisplay').session(session);
    if (!existing) throw postError(404, 'Editable channel post not found', 'CHANNEL_POST_NOT_FOUND');
    const updated = await Message.findOneAndUpdate(
      {
        _id: existing._id,
        version,
        deletedForEveryone: { $ne: true },
      },
      {
        $set: {
          content: encrypt(contentValidation.value),
          encrypted: true,
          editedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session, runValidators: true }
    ).select('+channelAuthorDisplay');
    if (!updated) {
      throw postError(409, 'Channel post changed on another device', 'CHANNEL_POST_VERSION_CONFLICT');
    }
    await MessageRevision.create([{
      conversation: updated.conversation,
      message: updated._id,
      version: updated.version,
      editedBy: context.userId,
      previousContent: existing.content,
      previousEncrypted: existing.encrypted !== false,
      reason: 'user_edit',
    }], { session });
    await upsertMessageSearchIndex({
      message: updated,
      content: contentValidation.value,
      session,
    });
    await createOutboxEvent({
      message: updated,
      channel: context.channel,
      eventType: 'message.updated',
      actorUserId: context.userId,
      session,
    });
    return serializeChannelPost(updated);
  });
  return runGroupCommandGate({
    groupId: `channel:${safeChannelKey}`,
    work: execute,
  });
};

const deleteChannelPost = async ({
  channelKey,
  actorUserId,
  postNumber,
  expectedVersion,
}) => {
  requireFeature();
  const safeChannelKey = normalizeChannelKey(channelKey);
  const safePostNumber = normalizePostNumber(postNumber);
  const version = normalizeExpectedVersion(expectedVersion);
  const execute = () => runTransactionWithRetry(async session => {
    const context = await getChannelContext({
      channelKey: safeChannelKey,
      userId: actorUserId,
      session,
    });
    assertChannelPermission({ context, permission: 'deletePosts' });
    const existing = await Message.findOne({
      channel: context.channel._id,
      conversation: context.conversation._id,
      channelPostNumber: safePostNumber,
      deletedForEveryone: { $ne: true },
    }).select('+channelAuthorDisplay').session(session);
    if (!existing) throw postError(404, 'Channel post not found', 'CHANNEL_POST_NOT_FOUND');
    const updated = await Message.findOneAndUpdate(
      {
        _id: existing._id,
        version,
        deletedForEveryone: { $ne: true },
      },
      {
        $set: {
          content: encrypt(''),
          encrypted: true,
          deletedForEveryone: true,
          editedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session, runValidators: true }
    ).select('+channelAuthorDisplay');
    if (!updated) {
      throw postError(409, 'Channel post changed on another device', 'CHANNEL_POST_VERSION_CONFLICT');
    }
    await MessageRevision.create([{
      conversation: updated.conversation,
      message: updated._id,
      version: updated.version,
      editedBy: context.userId,
      previousContent: existing.content,
      previousEncrypted: existing.encrypted !== false,
      reason: 'moderation',
    }], { session });
    await ChannelPostDiscussionThread.updateMany(
      { sourceMessage: updated._id, status: 'open' },
      { $set: { status: 'closed' }, $inc: { version: 1 } },
      { session }
    );
    await upsertMessageSearchIndex({
      message: updated,
      content: '',
      session,
    });
    await createOutboxEvent({
      message: updated,
      channel: context.channel,
      eventType: 'message.deleted',
      actorUserId: context.userId,
      session,
    });
    return serializeChannelPost(updated);
  });
  return runGroupCommandGate({
    groupId: `channel:${safeChannelKey}`,
    work: execute,
  });
};

module.exports = {
  authorSnapshot,
  createChannelPostRecord,
  createOutboxEvent,
  deleteChannelPost,
  editChannelTextPost,
  getChannelPost,
  listChannelPosts,
  normalizePostNumber,
  publishChannelTextPost,
  serializeChannelPost,
};
