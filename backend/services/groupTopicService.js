const crypto = require('crypto');
const mongoose = require('mongoose');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const Conversation = require('../models/Conversation');
const ConversationTopic = require('../models/ConversationTopic');
const ConversationTopicDraft = require('../models/ConversationTopicDraft');
const ConversationTopicPin = require('../models/ConversationTopicPin');
const ConversationTopicPreference = require('../models/ConversationTopicPreference');
const Message = require('../models/Message');
const ReadCursor = require('../models/ReadCursor');
const { replyMarkupForDelivery } = require('../utils/botReplyMarkup');
const { isChatPhase3FeatureEnabled, isMediaForwardTargetEnabled } = require('../utils/chatFeatureFlags');
const { instrumentChatOperation } = require('../utils/chatOperationalTelemetry');
const { buildQueryTokenHashes, normalizeSearchText } = require('./chatSearchIndexService');
const {
  getNormalizedGroupActor,
  runGroupMembershipTransaction,
} = require('./groupMembershipFoundationService');
const { requireGroupPermission } = require('./groupModerationService');
const { recordGroupAction } = require('./groupActionRecorder');
const { unexpiredMedia, groupMediaAssetPopulate, boundGroupMediaAsset } = require('./chatMediaReadService');
const { assertTopicTextPostingAccess, prepareGroupForwardDestination } = require('./orderedMessageCommandService');

const maxTimeMs = Math.max(500, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const maxTopics = Math.max(1, Math.min(10000, Number(process.env.CHAT_GROUP_MAX_TOPICS) || 1000));
const maxPins = Math.max(1, Math.min(100, Number(process.env.CHAT_TOPIC_MAX_PINS) || 50));
const maxDraftLength = Math.max(1, Number(process.env.CHAT_DRAFT_MAX_LENGTH) || 4096);
const featureEnabled = () => ['forumTopics', 'normalizedGroups'].every(isChatPhase3FeatureEnabled);
const clientError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const requireFeature = () => {
  if (!featureEnabled()) {
    throw clientError(404, 'Forum topics are not enabled', 'FEATURE_DISABLED');
  }
};
const normalizeTopicKey = value => {
  const key = String(value || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(key)) {
    throw clientError(400, 'Invalid topic key', 'INVALID_TOPIC');
  }
  return key;
};
const normalizeExpectedVersion = (value, label = 'topic') => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw clientError(400, `A non-negative expected ${label} version is required`, 'INVALID_VERSION');
  }
  return parsed;
};
const normalizeLimit = (value, fallback = 30, maximum = 100) => {
  const parsed = Number.parseInt(value, 10);
  return Math.min(maximum, Number.isFinite(parsed) && parsed > 0 ? parsed : fallback);
};
const encodeTopicCursor = topic => Buffer.from(JSON.stringify({
  lastMessageAt: topic.lastMessageAt
    ? new Date(topic.lastMessageAt).toISOString()
    : null,
  createdAt: new Date(topic.createdAt).toISOString(),
  id: String(topic._id),
}), 'utf8').toString('base64url');
const decodeTopicCursor = value => {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(String(value), 'base64url').toString('utf8'));
    const lastMessageAt = parsed.lastMessageAt === null
      ? null
      : new Date(parsed.lastMessageAt);
    const createdAt = new Date(parsed.createdAt);
    if (
      (lastMessageAt !== null && !Number.isFinite(lastMessageAt.getTime()))
      || !Number.isFinite(createdAt.getTime())
      || !mongoose.isValidObjectId(parsed.id)
    ) {
      throw new Error('invalid');
    }
    return {
      lastMessageAt,
      createdAt,
      id: new mongoose.Types.ObjectId(parsed.id),
    };
  } catch {
    throw clientError(400, 'Invalid topic cursor', 'INVALID_CURSOR');
  }
};
const topicCursorFilter = cursor => {
  if (!cursor) return {};
  if (cursor.lastMessageAt === null) {
    return {
      lastMessageAt: null,
      $or: [
        { createdAt: { $lt: cursor.createdAt } },
        { createdAt: cursor.createdAt, _id: { $lt: cursor.id } },
      ],
    };
  }
  return {
    $or: [
      { lastMessageAt: { $lt: cursor.lastMessageAt } },
      {
        lastMessageAt: cursor.lastMessageAt,
        createdAt: { $lt: cursor.createdAt },
      },
      {
        lastMessageAt: cursor.lastMessageAt,
        createdAt: cursor.createdAt,
        _id: { $lt: cursor.id },
      },
      { lastMessageAt: null },
    ],
  };
};
const isAdmin = membership => ['owner', 'admin'].includes(membership?.role);
const topicLink = ({ groupId, topicKey, topicSequence = null }) => (
  `/groups/${groupId}/topics/${topicKey}${topicSequence ? `?message=${topicSequence}` : ''}`
);
const serializeTopic = (topic, extra = {}) => ({
  id: topic._id,
  conversation: topic.conversation,
  group: topic.legacyGroup,
  key: topic.key,
  title: topic.title,
  iconColor: topic.iconColor,
  status: topic.status,
  postingRole: topic.postingRole,
  createdBy: topic.createdBy,
  updatedBy: topic.updatedBy,
  lastSequence: topic.lastSequence,
  messageCount: topic.messageCount,
  pinsVersion: topic.pinsVersion,
  pinCount: topic.pinCount,
  version: topic.version,
  lastMessageAt: topic.lastMessageAt,
  createdAt: topic.createdAt,
  updatedAt: topic.updatedAt,
  link: topicLink({ groupId: topic.legacyGroup, topicKey: topic.key }),
  ...extra,
});
const safeDecrypt = value => {
  if (!value) return '';
  try {
    return require('../utils/encryption').decrypt(value);
  } catch {
    return '';
  }
};
const safeRichPayload = message => {
  if (!message.richPayload || message.deletedForEveryone) return null;
  try {
    const payload = JSON.parse(
      message.encrypted ? safeDecrypt(message.richPayload) : message.richPayload
    );
    if (message.type === 'poll' && payload.quiz) {
      const { correctOptionIndex, explanation, ...publicPayload } = payload;
      return publicPayload;
    }
    return payload;
  } catch {
    return null;
  }
};
const serializeMessage = (message, { contentProtected = false } = {}) => ({
  id: message._id,
  conversation: message.conversation,
  group: message.group,
  sequence: message.sequence,
  topic: message.topic,
  topicKey: message.topicKey,
  topicSequence: message.topicSequence,
  sender: message.sender,
  senderType: message.senderType || 'user',
  botSender: message.botSender || null,
  botAuthor: message.senderType === 'bot' ? message.botAuthor : null,
  viaBot: message.viaBot || null,
  viaBotAuthor: message.viaBot ? message.viaBotAuthor : null,
  inlineResultId: message.inlineResultId || null,
  botReplyMarkup: replyMarkupForDelivery(
    message.botReplyMarkupEncrypted
  ),
  type: message.type,
  richPayload: safeRichPayload(message),
  pollClosedAt: message.pollClosedAt || null,
  content: message.deletedForEveryone
    ? 'This message was deleted'
    : message.encrypted
      ? safeDecrypt(message.content)
      : message.content,
  replyTo: message.replyTo,
  mediaAsset: message.deletedForEveryone ? null : boundGroupMediaAsset(message),
  mediaGroupId: message.deletedForEveryone ? null : message.mediaGroupId || null,
  caption: !message.deletedForEveryone && message.caption ? (message.encrypted ? safeDecrypt(message.caption) : message.caption) : null,
  fileName: message.deletedForEveryone ? null : message.fileName || null,
  fileSize: message.deletedForEveryone ? null : message.fileSize ?? null,
  mimeType: message.deletedForEveryone ? null : message.mimeType || null,
  viewOnce: !message.deletedForEveryone && Boolean(message.viewOnce),
  allowDownload: !message.deletedForEveryone && !contentProtected && !message.viewOnce && message.allowDownload !== false,
  forwardedAt: message.deletedForEveryone ? null : message.forwardedAt || null,
  mentionedUsers: message.mentionedUsers || [],
  spoiler: Boolean(message.spoiler),
  deletedForEveryone: Boolean(message.deletedForEveryone),
  createdAt: message.createdAt,
  updatedAt: message.updatedAt,
  link: topicLink({
    groupId: message.group,
    topicKey: message.topicKey,
    topicSequence: message.topicSequence,
  }),
});
const requireActor = async ({
  groupId,
  userId,
  permission = null,
  session = null,
} = {}) => {
  requireFeature();
  return permission
    ? requireGroupPermission({ groupId, userId, permission, session })
    : getNormalizedGroupActor({ groupId, userId, session });
};
const loadTopic = async ({
  conversationId,
  groupId,
  topicKey,
  membership,
  session = null,
  includeHiddenForAdmins = true,
} = {}) => {
  const key = normalizeTopicKey(topicKey);
  const topic = await ConversationTopic.findOne({
    conversation: conversationId,
    ...(groupId ? { legacyGroup: groupId } : {}),
    key,
  }).session(session).maxTimeMS(maxTimeMs);
  if (
    !topic
    || (
      topic.status === 'hidden'
      && (!includeHiddenForAdmins || !isAdmin(membership))
    )
  ) {
    throw clientError(404, 'Topic not found', 'TOPIC_NOT_FOUND');
  }
  return topic;
};

const getVisibleTopicRanges = async ({
  conversationId,
  topicIds,
  userId,
  historyStartSequence,
} = {}) => {
  if (!topicIds.length) return new Map();
  const rows = await Message.aggregate([
    {
      $match: {
        conversation: new mongoose.Types.ObjectId(String(conversationId)),
        topic: {
          $in: topicIds.map(id => new mongoose.Types.ObjectId(String(id))),
        },
        sequence: { $gte: Math.max(1, Number(historyStartSequence) || 1) },
        deletedBy: { $ne: new mongoose.Types.ObjectId(String(userId)) },
        ...unexpiredMedia(),
      },
    },
    {
      $group: {
        _id: '$topic',
        firstSequence: { $min: '$topicSequence' },
        lastSequence: { $max: '$topicSequence' },
        messageCount: { $sum: 1 },
      },
    },
  ]).option({ maxTimeMS: maxTimeMs });
  return new Map(rows.map(row => [String(row._id), row]));
};

const topicVisibility = ({ topic, cursor, visibleRange }) => {
  if (!visibleRange) {
    return {
      messageCount: 0,
      unreadCount: 0,
      readSequence: 0,
    };
  }
  const firstVisible = Math.max(1, Number(visibleRange.firstSequence) || 1);
  const lastVisible = Math.max(firstVisible, Number(visibleRange.lastSequence) || firstVisible);
  const suppliedRead = Math.max(0, Number(cursor?.readSequence) || 0);
  const effectiveRead = Math.min(lastVisible, Math.max(firstVisible - 1, suppliedRead));
  return {
    messageCount: Math.max(0, Number(visibleRange.messageCount) || 0),
    unreadCount: Math.max(0, lastVisible - effectiveRead),
    readSequence: effectiveRead,
  };
};

const createTopic = async ({
  groupId,
  actorUserId,
  title,
  iconColor = 'blue',
  postingRole = 'member',
} = {}) => {
  requireFeature();
  const safeTitle = String(title || '').trim();
  const safeColor = String(iconColor || 'blue').trim().toLowerCase();
  const safePostingRole = String(postingRole || 'member').trim().toLowerCase();
  if (!safeTitle || safeTitle.length > 120) {
    throw clientError(400, 'Topic title must be 1-120 characters', 'INVALID_TOPIC_TITLE');
  }
  if (!['blue', 'green', 'orange', 'pink', 'purple', 'red', 'teal', 'yellow'].includes(safeColor)) {
    throw clientError(400, 'Invalid topic icon color', 'INVALID_TOPIC_COLOR');
  }
  if (!['member', 'admin'].includes(safePostingRole)) {
    throw clientError(400, 'Invalid topic posting role', 'INVALID_TOPIC_PERMISSION');
  }
  return runGroupMembershipTransaction(async session => {
    const actor = await requireActor({
      groupId,
      userId: actorUserId,
      permission: 'manageTopics',
      session,
    });
    const counter = await Conversation.findOneAndUpdate(
      {
        _id: actor.conversation._id,
        type: 'group',
        status: 'active',
        forumTopicCount: { $lt: maxTopics },
      },
      { $inc: { forumTopicCount: 1 } },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    ).select('forumTopicCount');
    if (!counter) {
      throw clientError(409, `A group can have at most ${maxTopics} topics`, 'TOPIC_LIMIT');
    }
    const [topic] = await ConversationTopic.create([{
      conversation: actor.conversation._id,
      legacyGroup: groupId,
      key: crypto.randomUUID(),
      title: safeTitle,
      iconColor: safeColor,
      status: 'open',
      postingRole: safePostingRole,
      createdBy: actorUserId,
      updatedBy: actorUserId,
      version: 0,
    }], { session });
    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'topic_created',
      actorUserId,
      serviceEventType: 'topic_created',
      session,
    });
    return serializeTopic(topic);
  });
};

const listTopics = async ({ groupId, userId, limit, cursor } = {}) => {
  const actor = await requireActor({ groupId, userId });
  const safeLimit = normalizeLimit(limit, 50, 100);
  const decodedCursor = decodeTopicCursor(cursor);
  const topics = await ConversationTopic.find({
    conversation: actor.conversation._id,
    ...(isAdmin(actor.membership) ? {} : { status: { $ne: 'hidden' } }),
    ...topicCursorFilter(decodedCursor),
  })
    .sort({ lastMessageAt: -1, createdAt: -1, _id: -1 })
    .limit(safeLimit + 1)
    .lean()
    .maxTimeMS(maxTimeMs);
  const hasMore = topics.length > safeLimit;
  const page = hasMore ? topics.slice(0, safeLimit) : topics;
  const keys = page.map(topic => topic.key);
  const [cursors, preferences, visibleByTopic] = await Promise.all([
    ReadCursor.find({
      conversation: actor.conversation._id,
      user: userId,
      topicKey: { $in: keys },
    }).select('topicKey readSequence').lean().maxTimeMS(maxTimeMs),
    ConversationTopicPreference.find({
      conversation: actor.conversation._id,
      user: userId,
      topic: { $in: page.map(topic => topic._id) },
    }).lean().maxTimeMS(maxTimeMs),
    getVisibleTopicRanges({
      conversationId: actor.conversation._id,
      topicIds: page.map(topic => topic._id),
      userId,
      historyStartSequence: actor.membership.historyStartSequence,
    }),
  ]);
  const cursorByKey = new Map(cursors.map(cursor => [cursor.topicKey, cursor]));
  const preferenceByTopic = new Map(preferences.map(preference => [
    String(preference.topic),
    preference,
  ]));
  const serialized = page.map(topic => {
    const preference = preferenceByTopic.get(String(topic._id));
    return serializeTopic(topic, {
      ...topicVisibility({
        topic,
        cursor: cursorByKey.get(topic.key),
        visibleRange: visibleByTopic.get(String(topic._id)),
      }),
      notificationLevel: preference?.notificationLevel || 'all',
      mutedUntil: preference?.mutedUntil || null,
    });
  });
  return {
    topics: serialized,
    pagination: {
      limit: safeLimit,
      hasMore,
      nextCursor: hasMore && page.length
        ? encodeTopicCursor(page[page.length - 1])
        : null,
    },
  };
};

const listForwardTopics = async ({ groupId, userId, limit, cursor }) => {
  if (!isMediaForwardTargetEnabled('topic')) {
    throw clientError(404, 'Topic attachment forwarding is unavailable', 'FEATURE_DISABLED');
  }
  const { conversation, membership } = await prepareGroupForwardDestination({ groupId, senderId: userId });
  const safeLimit = normalizeLimit(limit, 25, 50);
  const topics = await ConversationTopic.find({
    conversation: conversation._id,
    legacyGroup: groupId,
    status: 'open',
    ...(isAdmin(membership) ? {} : { postingRole: 'member' }),
    ...topicCursorFilter(decodeTopicCursor(cursor)),
  }).select('key title lastMessageAt createdAt')
    .sort({ lastMessageAt: -1, createdAt: -1, _id: -1 })
    .limit(safeLimit + 1).lean().maxTimeMS(maxTimeMs);
  const hasMore = topics.length > safeLimit;
  return {
    topics: topics.slice(0, safeLimit).map(({ key, title }) => ({ key, title })),
    pagination: { limit: safeLimit, hasMore, nextCursor: hasMore ? encodeTopicCursor(topics[safeLimit - 1]) : null },
  };
};

const getTopic = async ({ groupId, userId, topicKey } = {}) => {
  const actor = await requireActor({ groupId, userId });
  const topic = await loadTopic({
    conversationId: actor.conversation._id,
    topicKey,
    membership: actor.membership,
  });
  const [cursor, preference, visibleByTopic] = await Promise.all([
    ReadCursor.findOne({
      conversation: actor.conversation._id,
      user: userId,
      topicKey: topic.key,
    }).lean().maxTimeMS(maxTimeMs),
    ConversationTopicPreference.findOne({
      topic: topic._id,
      user: userId,
    }).lean().maxTimeMS(maxTimeMs),
    getVisibleTopicRanges({
      conversationId: actor.conversation._id,
      topicIds: [topic._id],
      userId,
      historyStartSequence: actor.membership.historyStartSequence,
    }),
  ]);
  return serializeTopic(topic, {
    ...topicVisibility({
      topic,
      cursor,
      visibleRange: visibleByTopic.get(String(topic._id)),
    }),
    notificationLevel: preference?.notificationLevel || 'all',
    mutedUntil: preference?.mutedUntil || null,
  });
};

const updateTopic = async ({
  groupId,
  actorUserId,
  topicKey,
  title,
  iconColor,
  status,
  postingRole,
  expectedVersion,
} = {}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedVersion);
  const changes = {};
  if (title !== undefined) {
    const value = String(title || '').trim();
    if (!value || value.length > 120) {
      throw clientError(400, 'Topic title must be 1-120 characters', 'INVALID_TOPIC_TITLE');
    }
    changes.title = value;
  }
  if (iconColor !== undefined) {
    const value = String(iconColor || '').trim().toLowerCase();
    if (!['blue', 'green', 'orange', 'pink', 'purple', 'red', 'teal', 'yellow'].includes(value)) {
      throw clientError(400, 'Invalid topic icon color', 'INVALID_TOPIC_COLOR');
    }
    changes.iconColor = value;
  }
  if (status !== undefined) {
    const value = String(status || '').trim().toLowerCase();
    if (!['open', 'closed', 'hidden'].includes(value)) {
      throw clientError(400, 'Invalid topic status', 'INVALID_TOPIC_STATUS');
    }
    changes.status = value;
    changes.closedAt = value === 'closed' ? new Date() : null;
  }
  if (postingRole !== undefined) {
    const value = String(postingRole || '').trim().toLowerCase();
    if (!['member', 'admin'].includes(value)) {
      throw clientError(400, 'Invalid topic posting role', 'INVALID_TOPIC_PERMISSION');
    }
    changes.postingRole = value;
  }
  if (!Object.keys(changes).length) {
    throw clientError(400, 'At least one topic change is required', 'EMPTY_TOPIC_UPDATE');
  }
  return runGroupMembershipTransaction(async session => {
    const actor = await requireActor({
      groupId,
      userId: actorUserId,
      permission: 'manageTopics',
      session,
    });
    const key = normalizeTopicKey(topicKey);
    const topic = await ConversationTopic.findOneAndUpdate(
      {
        conversation: actor.conversation._id,
        key,
        version,
      },
      {
        $set: { ...changes, updatedBy: actorUserId },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session, runValidators: true, maxTimeMS: maxTimeMs }
    );
    if (!topic) {
      throw clientError(409, 'Topic changed; refresh and retry', 'VERSION_CONFLICT');
    }
    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'topic_updated',
      actorUserId,
      serviceEventType: 'topic_updated',
      session,
    });
    return serializeTopic(topic);
  });
};

const topicHistoryMatch = ({ groupId, userId, conversation, topic, historyStart }) => ({
  conversation,
  group: groupId,
  topic: topic._id,
  topicKey: topic.key,
  ...(historyStart > 0 ? { sequence: { $gte: historyStart } } : {}),
  deletedBy: { $ne: userId },
  ...unexpiredMedia(),
});

const listTopicMessagesCore = async ({
  groupId,
  userId,
  topicKey,
  beforeTopicSequence,
  atTopicSequence,
  limit,
} = {}) => {
  const actor = await requireActor({ groupId, userId });
  const topic = await loadTopic({
    conversationId: actor.conversation._id,
    groupId,
    topicKey,
    membership: actor.membership,
  });
  const before = beforeTopicSequence === undefined || beforeTopicSequence === ''
    ? null
    : Number(beforeTopicSequence);
  if (before !== null && (!Number.isSafeInteger(before) || before < 1)) {
    throw clientError(400, 'Invalid topic message cursor', 'INVALID_CURSOR');
  }
  let anchor = null;
  if (atTopicSequence !== undefined) {
    if (before !== null || !['number', 'string'].includes(typeof atTopicSequence)
      || !/^[1-9][0-9]{0,15}$/.test(String(atTopicSequence)) || !Number.isSafeInteger(Number(atTopicSequence))) {
      throw clientError(400, 'Invalid topic message position', 'INVALID_CURSOR');
    }
    anchor = Number(atTopicSequence);
  }
  const safeLimit = normalizeLimit(limit, 50, 100);
  const historyStart = Math.max(0, Number(actor.membership.historyStartSequence) || 0);
  const latest = before === null && anchor === null;
  const pageQuery = Message.find({
    ...topicHistoryMatch({ groupId, userId, conversation: actor.conversation._id, topic, historyStart }),
    ...(anchor !== null ? { topicSequence: { $lte: anchor } } : before === null ? {} : { topicSequence: { $lt: before } }),
  })
    .select('+botReplyMarkupEncrypted')
    .populate('sender', 'username name fullName profileImage')
    .populate(groupMediaAssetPopulate(actor.conversation._id))
    .sort({ topicSequence: -1, _id: -1 })
    .limit(safeLimit + 1)
    .lean()
    .maxTimeMS(maxTimeMs);
  const [messages, cursor] = await Promise.all([pageQuery, latest ? ReadCursor.findOne({
    conversation: actor.conversation._id, user: userId, topicKey: topic.key,
  }).select('readSequence').lean().maxTimeMS(maxTimeMs) : null]);
  if (anchor !== null && messages[0]?.topicSequence !== anchor) {
    throw clientError(404, 'Topic message not found', 'TOPIC_MESSAGE_NOT_FOUND');
  }
  const hasMore = messages.length > safeLimit;
  const page = (hasMore ? messages.slice(0, safeLimit) : messages).reverse();
  let canPostText = false;
  if (latest) {
    try {
      assertTopicTextPostingAccess({ ...actor, topic });
      canPostText = true;
    } catch (error) {
      if (![403, 404, 409].includes(error.statusCode)) throw error;
    }
  }
  return {
    messages: page.map(message => serializeMessage(message, { contentProtected: actor.conversation.contentProtectionEnabled === true })),
    pagination: {
      limit: safeLimit,
      hasMore,
      nextBeforeTopicSequence: hasMore && page.length
        ? page[0].topicSequence
        : null,
    },
    topic: serializeTopic(topic, latest ? { canPostText, readSequence: cursor?.readSequence || 0 } : undefined),
    history: { startsAtConversationSequence: historyStart },
  };
};

const listTopicMessages = instrumentChatOperation({
  service: 'messaging',
  operationFromArgs: ({ beforeTopicSequence, atTopicSequence } = {}) => (
    atTopicSequence === undefined && (beforeTopicSequence === undefined || beforeTopicSequence === '')
      ? 'topic_history_first_page'
      : 'topic_history_continuation_page'
  ),
}, listTopicMessagesCore);

const markTopicReadCore = async ({ groupId, userId, topicKey, sequence } = {}) => {
  const actor = await requireActor({ groupId, userId });
  const topic = await loadTopic({
    conversationId: actor.conversation._id,
    groupId,
    topicKey,
    membership: actor.membership,
  });
  const scalar = ['number', 'string'].includes(typeof sequence);
  const safeSequence = scalar ? Number(sequence) : NaN;
  if (!scalar || !/^(0|[1-9][0-9]{0,15})$/.test(String(sequence))
    || !Number.isSafeInteger(safeSequence) || safeSequence > topic.lastSequence) {
    throw clientError(409, 'Topic read cursor is outside available history', 'SEQUENCE_CONFLICT');
  }
  const filter = { conversation: actor.conversation._id, user: userId, topicKey: topic.key };
  let cursor;
  if (safeSequence === 0) {
    // Zero reads the current marker; it cannot create or advance one.
    cursor = await ReadCursor.findOne(filter).select('readSequence').lean().maxTimeMS(maxTimeMs);
  } else {
    const visible = await Message.exists({
      ...topicHistoryMatch({ groupId, userId, conversation: actor.conversation._id, topic, historyStart: Number(actor.membership.historyStartSequence) || 0 }),
      topicSequence: safeSequence,
    }).maxTimeMS(maxTimeMs);
    if (!visible) throw clientError(409, 'Topic read cursor is outside available history', 'SEQUENCE_CONFLICT');
    const advance = (upsert) => ReadCursor.findOneAndUpdate(filter,
      { $max: { deliveredSequence: safeSequence, readSequence: safeSequence } },
      { returnDocument: 'after', upsert, setDefaultsOnInsert: true, maxTimeMS: maxTimeMs, writeConcern: { w: 'majority' } }).select('readSequence').lean();
    try {
      cursor = await advance(true);
    } catch (error) {
      if (error?.code !== 11000) throw error;
      cursor = await advance(false);
      if (!cursor) throw error;
    }
  }
  const readSequence = cursor?.readSequence || 0;
  return {
    topicKey: topic.key,
    readSequence,
    unreadCount: Math.max(0, topic.lastSequence - readSequence),
  };
};

const markTopicRead = instrumentChatOperation({ service: 'messaging', operation: 'topic_read_advance' }, markTopicReadCore);

const putTopicPreference = async ({
  groupId,
  userId,
  topicKey,
  notificationLevel,
  mutedUntil,
  expectedVersion,
} = {}) => {
  const actor = await requireActor({ groupId, userId });
  const topic = await loadTopic({
    conversationId: actor.conversation._id,
    topicKey,
    membership: actor.membership,
  });
  const level = String(notificationLevel || '').trim().toLowerCase();
  if (!['all', 'mentions', 'muted'].includes(level)) {
    throw clientError(400, 'Invalid topic notification level', 'INVALID_NOTIFICATION_LEVEL');
  }
  let safeMutedUntil = null;
  if (level === 'muted' && mutedUntil) {
    safeMutedUntil = new Date(mutedUntil);
    if (
      !Number.isFinite(safeMutedUntil.getTime())
      || safeMutedUntil <= new Date()
      || safeMutedUntil > new Date(Date.now() + (366 * 24 * 60 * 60 * 1000))
    ) {
      throw clientError(400, 'Invalid topic mute duration', 'INVALID_MUTE_DURATION');
    }
  }
  const existing = await ConversationTopicPreference.findOne({
    topic: topic._id,
    user: userId,
  }).lean().maxTimeMS(maxTimeMs);
  const suppliedVersion = expectedVersion === undefined || expectedVersion === null
    ? null
    : normalizeExpectedVersion(expectedVersion, 'preference');
  if (
    (existing && suppliedVersion !== existing.version)
    || (!existing && suppliedVersion !== null)
  ) {
    throw clientError(409, 'Topic preference changed; refresh and retry', 'VERSION_CONFLICT');
  }
  let preference;
  if (existing) {
    preference = await ConversationTopicPreference.findOneAndUpdate(
      { _id: existing._id, version: existing.version },
      {
        $set: { notificationLevel: level, mutedUntil: safeMutedUntil },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', maxTimeMS: maxTimeMs }
    ).lean();
  } else {
    try {
      preference = (await ConversationTopicPreference.create({
        conversation: actor.conversation._id,
        topic: topic._id,
        user: userId,
        notificationLevel: level,
        mutedUntil: safeMutedUntil,
        version: 0,
      })).toObject();
    } catch (error) {
      if (error?.code === 11000) {
        throw clientError(409, 'Topic preference changed; refresh and retry', 'VERSION_CONFLICT');
      }
      throw error;
    }
  }
  if (!preference) {
    throw clientError(409, 'Topic preference changed; refresh and retry', 'VERSION_CONFLICT');
  }
  return preference;
};

const getTopicDraft = async ({ groupId, userId, topicKey } = {}) => {
  const actor = await requireActor({ groupId, userId });
  const topic = await loadTopic({
    conversationId: actor.conversation._id,
    topicKey,
    membership: actor.membership,
  });
  const draft = await ConversationTopicDraft.findOne({
    topic: topic._id,
    owner: userId,
  }).select('+encryptedContent').lean().maxTimeMS(maxTimeMs);
  if (!draft) return null;
  return {
    id: draft._id,
    content: safeDecrypt(draft.encryptedContent),
    replyTo: draft.replyTo,
    version: draft.version,
    updatedAt: draft.updatedAt,
  };
};

const putTopicDraft = async ({
  groupId,
  userId,
  topicKey,
  content,
  replyTo,
  expectedVersion,
} = {}) => {
  const actor = await requireActor({ groupId, userId });
  const topic = await loadTopic({
    conversationId: actor.conversation._id,
    topicKey,
    membership: actor.membership,
  });
  const safeContent = String(content || '');
  if (!safeContent.trim() || safeContent.length > maxDraftLength) {
    throw clientError(400, `Topic draft must be 1-${maxDraftLength} characters`, 'INVALID_DRAFT');
  }
  let replyToId = null;
  if (replyTo) {
    if (!mongoose.isValidObjectId(replyTo)) {
      throw clientError(400, 'Invalid topic draft reply target', 'INVALID_REPLY_TARGET');
    }
    const reply = await Message.exists({
      _id: replyTo,
      conversation: actor.conversation._id,
      topic: topic._id,
      deletedForEveryone: { $ne: true },
    }).maxTimeMS(maxTimeMs);
    if (!reply) {
      throw clientError(400, 'Invalid topic draft reply target', 'INVALID_REPLY_TARGET');
    }
    replyToId = replyTo;
  }
  const existing = await ConversationTopicDraft.findOne({
    topic: topic._id,
    owner: userId,
  }).lean().maxTimeMS(maxTimeMs);
  const suppliedVersion = expectedVersion === undefined || expectedVersion === null
    ? null
    : normalizeExpectedVersion(expectedVersion, 'draft');
  if (
    (existing && suppliedVersion !== existing.version)
    || (!existing && suppliedVersion !== null)
  ) {
    throw clientError(409, 'Topic draft changed; refresh and retry', 'VERSION_CONFLICT');
  }
  const encryptedContent = require('../utils/encryption').encrypt(safeContent);
  let draft;
  if (existing) {
    draft = await ConversationTopicDraft.findOneAndUpdate(
      { _id: existing._id, version: existing.version },
      {
        $set: { encryptedContent, replyTo: replyToId },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', maxTimeMS: maxTimeMs }
    ).select('+encryptedContent').lean();
  } else {
    try {
      draft = (await ConversationTopicDraft.create({
        conversation: actor.conversation._id,
        topic: topic._id,
        owner: userId,
        encryptedContent,
        replyTo: replyToId,
        version: 1,
      })).toObject();
    } catch (error) {
      if (error?.code === 11000) {
        throw clientError(409, 'Topic draft changed; refresh and retry', 'VERSION_CONFLICT');
      }
      throw error;
    }
  }
  if (!draft) throw clientError(409, 'Topic draft changed; refresh and retry', 'VERSION_CONFLICT');
  return {
    id: draft._id,
    content: safeContent,
    replyTo: draft.replyTo,
    version: draft.version,
    updatedAt: draft.updatedAt,
  };
};

const deleteTopicDraft = async ({ groupId, userId, topicKey } = {}) => {
  const actor = await requireActor({ groupId, userId });
  const topic = await loadTopic({
    conversationId: actor.conversation._id,
    topicKey,
    membership: actor.membership,
  });
  const result = await ConversationTopicDraft.deleteOne({
    topic: topic._id,
    owner: userId,
  }).maxTimeMS(maxTimeMs);
  return { deleted: result.deletedCount === 1 };
};

const pinTopicMessage = async ({
  groupId,
  actorUserId,
  topicKey,
  messageId,
  expectedPinsVersion,
} = {}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedPinsVersion, 'topic pins');
  try {
    return await runGroupMembershipTransaction(async session => {
      const actor = await requireActor({
        groupId,
        userId: actorUserId,
        permission: 'pinMessages',
        session,
      });
      const topic = await loadTopic({
        conversationId: actor.conversation._id,
        topicKey,
        membership: actor.membership,
        session,
      });
      const message = await Message.findOne({
        _id: messageId,
        conversation: actor.conversation._id,
        topic: topic._id,
        topicKey: topic.key,
        deletedForEveryone: { $ne: true },
        deletedBy: { $ne: actorUserId },
        viewOnce: { $ne: true },
        sequence: { $gte: Math.max(1, Number(actor.membership.historyStartSequence) || 1) },
        ...unexpiredMedia(),
      }).select('_id').session(session).lean().maxTimeMS(maxTimeMs);
      if (!message) throw clientError(404, 'Topic message not found', 'MESSAGE_NOT_FOUND');
      const existing = await ConversationTopicPin.findOne({
        conversation: actor.conversation._id,
        topic: topic._id,
        message: messageId,
      }).session(session);
      if (existing) {
        return {
          outcome: 'already_pinned',
          pin: existing,
          pinsVersion: topic.pinsVersion,
          pinCount: topic.pinCount,
        };
      }
      if (topic.pinsVersion !== version) {
        throw clientError(409, 'Topic pins changed; refresh and retry', 'VERSION_CONFLICT');
      }
      const updatedTopic = await ConversationTopic.findOneAndUpdate(
        {
          _id: topic._id,
          pinsVersion: version,
          pinCount: { $lt: maxPins },
        },
        { $inc: { pinsVersion: 1, pinCount: 1 } },
        { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
      );
      if (!updatedTopic) {
        throw clientError(409, 'Topic pin limit or version changed', 'VERSION_CONFLICT');
      }
      const [pin] = await ConversationTopicPin.create([{
        conversation: actor.conversation._id,
        topic: topic._id,
        message: message._id,
        pinnedBy: actorUserId,
      }], { session });
      await recordGroupAction({
        conversationId: actor.conversation._id,
        groupId,
        type: 'topic_pinned',
        actorUserId,
        subjectMessageId: message._id,
        serviceEventType: 'topic_pinned',
        session,
      });
      return {
        outcome: 'pinned',
        pin,
        pinsVersion: updatedTopic.pinsVersion,
        pinCount: updatedTopic.pinCount,
      };
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw clientError(409, 'Topic pin changed; refresh and retry', 'PIN_CONFLICT');
    }
    throw error;
  }
};

const unpinTopicMessage = async ({
  groupId,
  actorUserId,
  topicKey,
  messageId,
  expectedPinsVersion,
} = {}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedPinsVersion, 'topic pins');
  return runGroupMembershipTransaction(async session => {
    const actor = await requireActor({
      groupId,
      userId: actorUserId,
      permission: 'pinMessages',
      session,
    });
    const topic = await loadTopic({
      conversationId: actor.conversation._id,
      topicKey,
      membership: actor.membership,
      session,
    });
    if (topic.pinsVersion !== version) {
      throw clientError(409, 'Topic pins changed; refresh and retry', 'VERSION_CONFLICT');
    }
    const pin = await ConversationTopicPin.findOne({
      conversation: actor.conversation._id,
      topic: topic._id,
      message: messageId,
    }).session(session);
    if (!pin) {
      return {
        outcome: 'already_unpinned',
        pinsVersion: topic.pinsVersion,
        pinCount: topic.pinCount,
      };
    }
    const target = await Message.exists({ _id: messageId, conversation: actor.conversation._id, topic: topic._id, topicKey: topic.key,
      sequence: { $gte: Math.max(1, Number(actor.membership.historyStartSequence) || 1) },
    }).session(session).maxTimeMS(maxTimeMs);
    if (!target) throw clientError(404, 'Topic message not found', 'MESSAGE_NOT_FOUND');
    const updatedTopic = await ConversationTopic.findOneAndUpdate(
      {
        _id: topic._id,
        pinsVersion: version,
        pinCount: { $gt: 0 },
      },
      { $inc: { pinsVersion: 1, pinCount: -1 } },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!updatedTopic) {
      throw clientError(409, 'Topic pins changed; refresh and retry', 'VERSION_CONFLICT');
    }
    await ConversationTopicPin.deleteOne({ _id: pin._id }).session(session);
    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'topic_unpinned',
      actorUserId,
      subjectMessageId: messageId,
      serviceEventType: 'topic_unpinned',
      session,
    });
    return {
      outcome: 'unpinned',
      pinsVersion: updatedTopic.pinsVersion,
      pinCount: updatedTopic.pinCount,
    };
  });
};

const listTopicPins = async ({ groupId, userId, topicKey } = {}) => {
  const actor = await requireActor({ groupId, userId });
  const topic = await loadTopic({
    conversationId: actor.conversation._id,
    topicKey,
    membership: actor.membership,
  });
  const historyStart = Math.max(1, Number(actor.membership.historyStartSequence) || 1);
  const pins = await ConversationTopicPin.find({ conversation: actor.conversation._id, topic: topic._id })
    .populate({
      path: 'message',
      match: {
        conversation: actor.conversation._id,
        topic: topic._id,
        topicKey: topic.key,
        deletedForEveryone: { $ne: true },
        deletedBy: { $ne: userId },
        sequence: { $gte: historyStart },
        viewOnce: { $ne: true },
        ...unexpiredMedia(),
      },
      populate: [
        { path: 'sender', select: 'username name fullName profileImage' },
        groupMediaAssetPopulate(actor.conversation._id),
      ],
    })
    .sort({ createdAt: -1, _id: -1 })
    .limit(100)
    .lean()
    .maxTimeMS(maxTimeMs);
  const visiblePins = pins.filter(pin => pin.message);
  return {
    pins: visiblePins.map(pin => ({
      id: pin._id,
      pinnedBy: pin.pinnedBy,
      pinnedAt: pin.createdAt,
      message: serializeMessage(pin.message, { contentProtected: actor.conversation.contentProtectionEnabled === true }),
    })),
    pinsVersion: topic.pinsVersion,
    pinCount: visiblePins.length,
  };
};

const searchTopicMessages = async ({
  groupId,
  userId,
  topicKey,
  query,
  limit,
} = {}) => {
  const actor = await requireActor({ groupId, userId });
  const topic = await loadTopic({
    conversationId: actor.conversation._id,
    topicKey,
    membership: actor.membership,
  });
  const safeQuery = String(query || '').trim();
  if (safeQuery.length < 2 || safeQuery.length > 80) {
    throw clientError(400, 'Topic search query must be 2-80 characters', 'INVALID_SEARCH_QUERY');
  }
  const tokenHashes = buildQueryTokenHashes(safeQuery);
  if (!tokenHashes.length) return [];
  const safeLimit = normalizeLimit(limit, 20, 50);
  const historyStart = Math.max(0, Number(actor.membership.historyStartSequence) || 0);
  const indexes = await ChatMessageSearchIndex.find({
    conversation: actor.conversation._id,
    topicKey: topic.key,
    tokenHashes: { $all: tokenHashes },
    ...(historyStart > 0 ? { sequence: { $gte: historyStart } } : {}),
  })
    .select('message messageCreatedAt')
    .sort({ messageCreatedAt: -1, message: -1 })
    .limit(safeLimit)
    .lean()
    .maxTimeMS(maxTimeMs);
  const messages = await Message.find({
    _id: { $in: indexes.map(index => index.message) },
    conversation: actor.conversation._id,
    topic: topic._id,
    topicKey: topic.key,
    ...(historyStart > 0 ? { sequence: { $gte: historyStart } } : {}),
    deletedForEveryone: { $ne: true },
    deletedBy: { $ne: userId },
    ...unexpiredMedia(),
  }).lean().maxTimeMS(maxTimeMs);
  const byId = new Map(messages.map(message => [String(message._id), message]));
  return indexes.map(index => byId.get(String(index.message))).filter(Boolean).map(message => {
    const content = message.encrypted ? safeDecrypt(message.content) : message.content;
    return {
      messageId: message._id,
      topicSequence: message.topicSequence,
      snippet: message.spoiler
        ? 'Spoiler message'
        : String(content || '').replace(/\s+/g, ' ').trim().slice(0, 180),
      createdAt: message.createdAt,
      link: topicLink({
        groupId,
        topicKey: topic.key,
        topicSequence: message.topicSequence,
      }),
      normalizedQuery: normalizeSearchText(safeQuery),
    };
  });
};

module.exports = {
  createTopic,
  deleteTopicDraft,
  featureEnabled,
  getTopic,
  getTopicDraft,
  listForwardTopics,
  listTopicMessages,
  listTopicPins,
  listTopics,
  markTopicRead,
  pinTopicMessage,
  putTopicDraft,
  putTopicPreference,
  searchTopicMessages,
  topicLink,
  unpinTopicMessage,
  updateTopic,
};
