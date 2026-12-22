const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationAttention = require('../models/ConversationAttention');
const ConversationMember = require('../models/ConversationMember');
const ConversationPin = require('../models/ConversationPin');
const ConversationTopic = require('../models/ConversationTopic');
const ConversationTopicPin = require('../models/ConversationTopicPin');
const Message = require('../models/Message');
const ReadCursor = require('../models/ReadCursor');
const { decrypt } = require('../utils/encryption');
const { isChatPhase3FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  getNormalizedGroupActor,
  runGroupMembershipTransaction,
} = require('./groupMembershipFoundationService');
const { requireGroupPermission } = require('./groupModerationService');
const { recordGroupAction } = require('./groupActionRecorder');
const { TOPIC_ACTION_FIELDS, ROOT_MESSAGE_SCOPE, requireTopicMessageAccess, topicLookupStages, authorizedTopicMatch, enqueueTopicMessageInvalidation } = require('./chatTopicVisibilityService');
const { unexpiredMedia, groupMediaAssetPopulate, boundGroupMediaAsset } = require('./chatMediaReadService');

const maxTimeMs = Math.max(500, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const maxMentions = 50;
const maxPins = Math.max(1, Math.min(100, Number(process.env.CHAT_GROUP_MAX_PINS) || 50));
const maxPresenceAudience = Math.max(
  10,
  Math.min(10000, Number(process.env.CHAT_GROUP_PRESENCE_AUDIENCE_LIMIT) || 2000)
);
const memberSearchScanLimit = Math.max(
  50,
  Math.min(5000, Number(process.env.CHAT_GROUP_MEMBER_SEARCH_SCAN_LIMIT) || 1000)
);
const mediaKinds = Object.freeze([
  'image',
  'video',
  'audio',
  'voice',
  'video_note',
  'document',
  'gif',
  'sticker',
]);
const presenceKinds = Object.freeze(['typing', 'recording_voice', 'recording_video']);

const featureEnabled = () => isChatPhase3FeatureEnabled('groupExperience');
const clientError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const requireFeature = () => {
  if (!featureEnabled()) {
    throw clientError(404, 'Group experience features are not enabled', 'FEATURE_DISABLED');
  }
};
const idsEqual = (left, right) => (
  String(left?._id || left || '') === String(right?._id || right || '')
);
const normalizeLimit = (value, fallback = 30, maximum = 50) => {
  const parsed = Number.parseInt(value, 10);
  return Math.min(maximum, Number.isFinite(parsed) && parsed > 0 ? parsed : fallback);
};
const normalizeExpectedVersion = value => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw clientError(400, 'A non-negative expected pins version is required', 'INVALID_VERSION');
  }
  return parsed;
};
const normalizeSequence = value => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw clientError(400, 'A non-negative attention sequence is required', 'INVALID_SEQUENCE');
  }
  return parsed;
};
const normalizeMentionedUserIds = value => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw clientError(400, 'Mentioned users must be an array', 'INVALID_MENTIONS');
  }
  const normalized = [...new Set(value.map(item => String(item || '').trim()))];
  if (
    normalized.length > maxMentions
    || normalized.some(item => !mongoose.isValidObjectId(item))
  ) {
    throw clientError(
      400,
      `Mentioned users must contain at most ${maxMentions} unique account IDs`,
      'INVALID_MENTIONS'
    );
  }
  if (normalized.length && !featureEnabled()) {
    throw clientError(404, 'Group mentions are not enabled', 'FEATURE_DISABLED');
  }
  return normalized;
};

const prepareGroupAttention = async ({
  conversationId,
  senderId,
  replySenderId = null,
  mentionedUserIds,
  session,
} = {}) => {
  const requestedMentions = normalizeMentionedUserIds(mentionedUserIds);
  if (!featureEnabled()) return { mentionUserIds: [], replyUserId: null };

  const candidateIds = [...new Set([
    ...requestedMentions,
    ...(replySenderId && mongoose.isValidObjectId(replySenderId)
      ? [String(replySenderId)]
      : []),
  ])];
  const activeMembers = candidateIds.length
    ? await ConversationMember.find({
      conversation: conversationId,
      user: { $in: candidateIds },
      status: 'active',
    })
      .select('user')
      .session(session)
      .lean()
      .maxTimeMS(maxTimeMs)
    : [];
  const activeIds = new Set(activeMembers.map(member => String(member.user)));
  if (requestedMentions.some(userId => !activeIds.has(userId))) {
    throw clientError(
      400,
      'Every mentioned account must be an active group member',
      'INVALID_MENTION_TARGET'
    );
  }
  const safeSenderId = String(senderId);
  return {
    mentionUserIds: requestedMentions.filter(userId => userId !== safeSenderId),
    replyUserId: (
      replySenderId
      && String(replySenderId) !== safeSenderId
      && activeIds.has(String(replySenderId))
    )
      ? String(replySenderId)
      : null,
  };
};

const writeGroupAttentionRecords = async ({
  conversationId,
  messageId,
  sequence,
  attention,
  session,
} = {}) => {
  if (!featureEnabled()) return [];
  const records = [
    ...(attention?.mentionUserIds || []).map(user => ({
      conversation: conversationId,
      message: messageId,
      user,
      kind: 'mention',
      sequence,
    })),
    ...(attention?.replyUserId ? [{
      conversation: conversationId,
      message: messageId,
      user: attention.replyUserId,
      kind: 'reply',
      sequence,
    }] : []),
  ];
  if (!records.length) return [];
  return ConversationAttention.create(records, { session, ordered: true });
};

const requireActor = async ({ groupId, userId, permission = null, session = null } = {}) => {
  requireFeature();
  return permission
    ? requireGroupPermission({ groupId, userId, permission, session })
    : getNormalizedGroupActor({ groupId, userId, session });
};

const getAttentionCounts = async ({ groupId, userId } = {}) => {
  const actor = await requireActor({ groupId, userId });
  const cursor = await ReadCursor.findOne({
    conversation: actor.conversation._id,
    user: userId,
    topicKey: '',
  })
    .select('readSequence mentionSequence replySequence')
    .lean()
    .maxTimeMS(maxTimeMs);
  const historyStart = Math.max(0, Number(actor.membership.historyStartSequence) || 0);
  const readSequence = Math.max(0, Number(cursor?.readSequence) || 0);
  const mentionAfter = Math.max(
    historyStart - 1,
    readSequence,
    Number(cursor?.mentionSequence) || 0
  );
  const replyAfter = Math.max(
    historyStart - 1,
    readSequence,
    Number(cursor?.replySequence) || 0
  );
  const [mentions, replies] = await Promise.all([
    ConversationAttention.countDocuments({
      conversation: actor.conversation._id,
      user: userId,
      kind: 'mention',
      sequence: { $gt: mentionAfter },
    }).maxTimeMS(maxTimeMs),
    ConversationAttention.countDocuments({
      conversation: actor.conversation._id,
      user: userId,
      kind: 'reply',
      sequence: { $gt: replyAfter },
    }).maxTimeMS(maxTimeMs),
  ]);
  return {
    mentions,
    replies,
    cursor: {
      readSequence,
      mentionSequence: Math.max(0, Number(cursor?.mentionSequence) || 0),
      replySequence: Math.max(0, Number(cursor?.replySequence) || 0),
    },
  };
};

const acknowledgeAttention = async ({ groupId, userId, kind, sequence } = {}) => {
  const actor = await requireActor({ groupId, userId });
  const normalizedKind = String(kind || '').trim().toLowerCase();
  if (!['mention', 'reply'].includes(normalizedKind)) {
    throw clientError(400, 'Attention kind must be mention or reply', 'INVALID_ATTENTION_KIND');
  }
  const safeSequence = normalizeSequence(sequence);
  if (safeSequence > Number(actor.conversation.lastSequence || 0)) {
    throw clientError(409, 'Attention cursor is ahead of group history', 'SEQUENCE_CONFLICT');
  }
  const cursorField = normalizedKind === 'mention' ? 'mentionSequence' : 'replySequence';
  await ReadCursor.findOneAndUpdate(
    {
      conversation: actor.conversation._id,
      user: userId,
      topicKey: '',
    },
    {
      $setOnInsert: {
        conversation: actor.conversation._id,
        user: userId,
        topicKey: '',
      },
      $max: { [cursorField]: safeSequence },
    },
    { upsert: true, setDefaultsOnInsert: true, maxTimeMS: maxTimeMs }
  );
  return getAttentionCounts({ groupId, userId });
};

const getGroupPresenceAudience = async ({ groupId, userId, kind } = {}) => {
  const normalizedKind = String(kind || '').trim().toLowerCase();
  if (!presenceKinds.includes(normalizedKind)) {
    throw clientError(400, 'Invalid group presence kind', 'INVALID_PRESENCE_KIND');
  }
  const permission = normalizedKind === 'typing' ? 'sendMessages' : 'sendMedia';
  const actor = await requireActor({ groupId, userId, permission });
  const members = await ConversationMember.find({
    conversation: actor.conversation._id,
    status: 'active',
  })
    .select('user')
    .sort({ _id: 1 })
    .limit(maxPresenceAudience + 1)
    .lean()
    .maxTimeMS(maxTimeMs);
  if (members.length > maxPresenceAudience) {
    throw clientError(
      409,
      'Presence fan-out is unavailable for this group size',
      'PRESENCE_AUDIENCE_LIMIT'
    );
  }
  return {
    conversationId: actor.conversation._id,
    kind: normalizedKind,
    memberIds: members.map(member => String(member.user)),
  };
};

const searchGroupMembers = async ({ groupId, userId, query, limit } = {}) => {
  const actor = await requireActor({ groupId, userId });
  const normalizedQuery = String(query || '').trim();
  if (normalizedQuery.length > 64) {
    throw clientError(400, 'Member search query is too long', 'INVALID_MEMBER_QUERY');
  }
  const safeLimit = normalizeLimit(limit, 20, 50);
  const escaped = normalizedQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const userMatch = normalizedQuery
    ? {
      $or: [
        { 'account.username': { $regex: `^${escaped}`, $options: 'i' } },
        { 'account.fullName': { $regex: escaped, $options: 'i' } },
        { 'account.name': { $regex: escaped, $options: 'i' } },
      ],
    }
    : {};
  const rows = await ConversationMember.aggregate([
    {
      $match: {
        conversation: actor.conversation._id,
        status: 'active',
      },
    },
    { $sort: { role: 1, joinedAt: 1, _id: 1 } },
    { $limit: memberSearchScanLimit + 1 },
    {
      $lookup: {
        from: 'users',
        localField: 'user',
        foreignField: '_id',
        as: 'account',
      },
    },
    { $unwind: '$account' },
    ...(normalizedQuery ? [{ $match: userMatch }] : []),
    { $limit: safeLimit },
    {
      $project: {
        _id: 0,
        user: '$account._id',
        username: '$account.username',
        fullName: '$account.fullName',
        name: '$account.name',
        profileImage: '$account.profileImage',
        role: 1,
        joinedAt: 1,
      },
    },
  ]).option({ maxTimeMS: maxTimeMs });
  const sampledCount = await ConversationMember.countDocuments({
    conversation: actor.conversation._id,
    status: 'active',
  }).limit(memberSearchScanLimit + 1).maxTimeMS(maxTimeMs);
  return {
    members: rows,
    partial: sampledCount > memberSearchScanLimit,
    scanLimit: memberSearchScanLimit,
  };
};

const safeDecrypt = message => {
  if (!message?.content) return '';
  if (!message.encrypted) return message.content;
  try {
    return decrypt(message.content);
  } catch {
    return '';
  }
};
const safeCaption = message => {
  if (!message?.caption) return '';
  if (!message.encrypted) return message.caption;
  try {
    return decrypt(message.caption);
  } catch {
    return '';
  }
};
const serializeExperienceMessage = (message, { contentProtected = false } = {}) => ({
  id: message._id,
  conversation: message.conversation,
  group: message.group,
  sequence: message.sequence,
  sender: message.sender,
  senderType: message.senderType || 'user',
  botSender: message.botSender || null,
  botAuthor: message.senderType === 'bot' ? message.botAuthor : null,
  type: message.type,
  content: safeDecrypt(message),
  caption: safeCaption(message),
  fileName: message.fileName,
  fileSize: message.fileSize,
  mimeType: message.mimeType,
  mediaAsset: boundGroupMediaAsset(message),
  mediaGroupId: message.mediaGroupId,
  topicKey: message.topicKey || '',
  topicSequence: message.topicSequence || null,
  spoiler: Boolean(message.spoiler),
  allowDownload: !contentProtected && message.allowDownload !== false,
  createdAt: message.createdAt,
});

const listSharedMedia = async ({ groupId, userId, kind, beforeSequence, limit } = {}) => {
  const actor = await requireActor({ groupId, userId });
  const safeKind = kind === undefined || kind === '' ? null : String(kind).trim().toLowerCase();
  if (safeKind && !mediaKinds.includes(safeKind)) {
    throw clientError(400, 'Invalid shared media kind', 'INVALID_MEDIA_KIND');
  }
  const cursor = beforeSequence === undefined || beforeSequence === ''
    ? null
    : normalizeSequence(beforeSequence);
  const historyStart = Math.max(1, Number(actor.membership.historyStartSequence) || 1);
  const safeLimit = normalizeLimit(limit, 30, 50);
  const filter = {
    conversation: actor.conversation._id,
    group: actor.conversation.legacyGroup,
    sequence: {
      $gte: historyStart,
      ...(cursor === null ? {} : { $lt: cursor }),
    },
    type: safeKind || { $in: mediaKinds },
    deletedForEveryone: { $ne: true },
    deletedBy: { $ne: new mongoose.Types.ObjectId(String(userId)) },
    viewOnce: { $ne: true },
    ...unexpiredMedia(),
  };
  const projectionFields = 'conversation group sequence topic topicKey topicSequence sender senderType botSender botAuthor type content caption encrypted fileName fileSize mimeType mediaAsset mediaGroupId spoiler allowDownload createdAt'.split(' ');
  const messages = await Message.aggregate([
    { $match: filter },
    { $sort: { sequence: -1, _id: -1 } },
    { $project: Object.fromEntries(projectionFields.map(field => [field, 1])) },
    { $set: { _message: { conversation: '$conversation', sequence: '$sequence', topic: '$topic', topicKey: '$topicKey', topicSequence: '$topicSequence' } } },
    ...topicLookupStages,
    { $match: { $or: [ROOT_MESSAGE_SCOPE, authorizedTopicMatch([actor.membership])] } },
    { $limit: safeLimit + 1 },
    { $unset: ['_message', '_topics', '_topic', '_parent'] },
  ]).option({ maxTimeMS: maxTimeMs });
  const hasMore = messages.length > safeLimit;
  const page = hasMore ? messages.slice(0, safeLimit) : messages;
  await Message.populate(page, [
    { path: 'sender', select: 'username name fullName profileImage', options: { lean: true, maxTimeMS: maxTimeMs } },
    { ...groupMediaAssetPopulate(actor.conversation._id), options: { lean: true, maxTimeMS: maxTimeMs } },
  ]);
  return {
    media: page.map(message => serializeExperienceMessage(message, {
      contentProtected: actor.conversation.contentProtectionEnabled === true,
    })),
    pagination: {
      limit: safeLimit,
      hasMore,
      nextBeforeSequence: hasMore && page.length
        ? page[page.length - 1].sequence
        : null,
    },
    contentProtectionEnabled: actor.conversation.contentProtectionEnabled === true,
  };
};

const pinGroupMessage = async ({
  groupId,
  actorUserId,
  messageId,
  expectedPinsVersion,
} = {}) => {
  requireFeature();
  const expectedVersion = normalizeExpectedVersion(expectedPinsVersion);
  try {
    return await runGroupMembershipTransaction(async session => {
      const actor = await requireActor({
        groupId,
        userId: actorUserId,
        permission: 'pinMessages',
        session,
      });
      const message = await Message.findOne({
        _id: messageId,
        conversation: actor.conversation._id,
        group: groupId,
        ...ROOT_MESSAGE_SCOPE,
        deletedForEveryone: { $ne: true },
        deletedBy: { $ne: actorUserId },
        viewOnce: { $ne: true },
        sequence: { $gte: Math.max(1, Number(actor.membership.historyStartSequence) || 1) },
        ...unexpiredMedia(),
      }).select('_id').session(session).lean().maxTimeMS(maxTimeMs);
      if (!message) throw clientError(404, 'Group message is not available to pin', 'MESSAGE_NOT_FOUND');
      const existing = await ConversationPin.findOne({
        conversation: actor.conversation._id,
        message: messageId,
        scope: 'conversation',
      }).session(session);
      if (existing) {
        return {
          outcome: 'already_pinned',
          pin: existing,
          pinsVersion: actor.conversation.groupPinsVersion,
          pinCount: actor.conversation.groupPinsCount,
        };
      }
      if (Number(actor.conversation.groupPinsVersion || 0) !== expectedVersion) {
        throw clientError(409, 'Group pins changed; refresh and retry', 'VERSION_CONFLICT');
      }
      const updatedConversation = await Conversation.findOneAndUpdate(
        {
          _id: actor.conversation._id,
          groupPinsVersion: expectedVersion,
          groupPinsCount: { $lt: maxPins },
        },
        {
          $inc: {
            groupPinsVersion: 1,
            groupPinsCount: 1,
          },
        },
        { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
      );
      if (!updatedConversation) {
        const current = await Conversation.findById(actor.conversation._id)
          .select('groupPinsVersion groupPinsCount')
          .session(session)
          .lean();
        if (Number(current?.groupPinsCount || 0) >= maxPins) {
          throw clientError(409, `A group can pin at most ${maxPins} messages`, 'PIN_LIMIT');
        }
        throw clientError(409, 'Group pins changed; refresh and retry', 'VERSION_CONFLICT');
      }
      const [pin] = await ConversationPin.create([{
        conversation: actor.conversation._id,
        message: message._id,
        pinnedBy: actorUserId,
        scope: 'conversation',
        version: 0,
      }], { session });
      await recordGroupAction({
        conversationId: actor.conversation._id,
        groupId,
        type: 'message_pinned',
        actorUserId,
        subjectMessageId: message._id,
        serviceEventType: 'message_pinned',
        session,
      });
      return {
        outcome: 'pinned',
        pin,
        pinsVersion: updatedConversation.groupPinsVersion,
        pinCount: updatedConversation.groupPinsCount,
      };
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw clientError(409, 'Group pin changed; refresh and retry', 'PIN_CONFLICT');
    }
    throw error;
  }
};

const unpinGroupMessage = async ({
  groupId,
  actorUserId,
  messageId,
  expectedPinsVersion,
} = {}) => {
  requireFeature();
  const expectedVersion = normalizeExpectedVersion(expectedPinsVersion);
  return runGroupMembershipTransaction(async session => {
    const actor = await requireActor({
      groupId,
      userId: actorUserId,
      permission: 'pinMessages',
      session,
    });
    const target = await Message.findOne({ _id: messageId, conversation: actor.conversation._id, group: groupId })
      .select(`conversation ${TOPIC_ACTION_FIELDS}`).session(session).lean().maxTimeMS(maxTimeMs);
    await requireTopicMessageAccess({ message: target, userId: actorUserId, session, maxTimeMs });
    if (Number(actor.conversation.groupPinsVersion || 0) !== expectedVersion) {
      throw clientError(409, 'Group pins changed; refresh and retry', 'VERSION_CONFLICT');
    }
    const pin = await ConversationPin.findOne({
      conversation: actor.conversation._id,
      message: messageId,
      scope: 'conversation',
    }).session(session);
    if (!pin) {
      return {
        outcome: 'already_unpinned',
        pinsVersion: actor.conversation.groupPinsVersion,
        pinCount: actor.conversation.groupPinsCount,
      };
    }
    const updatedConversation = await Conversation.findOneAndUpdate(
      {
        _id: actor.conversation._id,
        groupPinsVersion: expectedVersion,
        groupPinsCount: { $gt: 0 },
      },
      {
        $inc: {
          groupPinsVersion: 1,
          groupPinsCount: -1,
        },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!updatedConversation) {
      throw clientError(409, 'Group pins changed; refresh and retry', 'VERSION_CONFLICT');
    }
    const removed = await ConversationPin.deleteOne({
      _id: pin._id,
      version: pin.version,
    }).session(session);
    if (removed.deletedCount !== 1) {
      throw clientError(409, 'Group pin changed; refresh and retry', 'PIN_CONFLICT');
    }
    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'message_unpinned',
      actorUserId,
      subjectMessageId: messageId,
      serviceEventType: 'message_unpinned',
      session,
    });
    return {
      outcome: 'unpinned',
      pinsVersion: updatedConversation.groupPinsVersion,
      pinCount: updatedConversation.groupPinsCount,
    };
  });
};

const listGroupPins = async ({ groupId, userId, limit } = {}) => {
  const actor = await requireActor({ groupId, userId });
  const safeLimit = normalizeLimit(limit, 20, 50);
  const historyStart = Math.max(1, Number(actor.membership.historyStartSequence) || 1);
  const pins = await ConversationPin.find({
    conversation: actor.conversation._id,
    scope: 'conversation',
  })
    .populate({
      path: 'message',
      match: {
        group: groupId,
        conversation: actor.conversation._id,
        ...ROOT_MESSAGE_SCOPE,
        deletedForEveryone: { $ne: true },
        deletedBy: { $ne: userId },
        sequence: { $gte: historyStart },
        viewOnce: { $ne: true },
        ...unexpiredMedia(),
      },
      select:
        'conversation group sequence sender type content caption encrypted fileName fileSize mimeType mediaAsset mediaGroupId allowDownload createdAt',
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
    pins: visiblePins.slice(0, safeLimit).map(pin => ({
        id: pin._id,
        pinnedBy: pin.pinnedBy,
        pinnedAt: pin.createdAt,
        message: serializeExperienceMessage(pin.message, {
          contentProtected: actor.conversation.contentProtectionEnabled === true,
        }),
      })),
    pinsVersion: actor.conversation.groupPinsVersion,
    pinCount: visiblePins.length,
    contentProtectionEnabled: actor.conversation.contentProtectionEnabled === true,
  };
};

const tombstoneGroupMessageForEveryone = async ({
  messageId,
  senderId,
  groupId,
} = {}) => {
  requireFeature();
  return runGroupMembershipTransaction(async session => {
    const tombstone = await Message.findOneAndUpdate(
      {
        _id: messageId,
        sender: senderId,
        group: groupId,
        conversation: { $type: 'objectId' },
        deletedForEveryone: { $ne: true },
      },
      {
        $set: {
          content: 'This message was deleted',
          deletedForEveryone: true,
          type: 'text',
          fileUrl: null,
          fileName: null,
          fileSize: null,
          mimeType: null,
          caption: null,
          voiceUrl: null,
          voiceDuration: null,
          richPayload: null,
          linkPreview: null,
          mentionedUsers: [],
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    )
      .select(`_id sender receiver group conversation version deletedForEveryone updatedAt ${TOPIC_ACTION_FIELDS}`)
      .lean();
    if (!tombstone) {
      throw clientError(409, 'Message was already deleted', 'MESSAGE_DELETE_CONFLICT');
    }
    const topicScope = await requireTopicMessageAccess({ message: tombstone, userId: senderId, session, maxTimeMs });
    await ConversationAttention.deleteMany({
      message: tombstone._id,
      conversation: tombstone.conversation,
    }).session(session);
    const pin = await ConversationPin.findOneAndDelete({
      message: tombstone._id,
      conversation: tombstone.conversation,
      scope: 'conversation',
    }, { session }).lean();
    if (pin) {
      const updatedConversation = await Conversation.updateOne(
        {
          _id: tombstone.conversation,
          groupPinsCount: { $gt: 0 },
        },
        {
          $inc: {
            groupPinsVersion: 1,
            groupPinsCount: -1,
          },
        },
        { session, maxTimeMS: maxTimeMs }
      );
      if (updatedConversation.modifiedCount !== 1) {
        throw clientError(
          409,
          'Group pin counter requires repair before deleting this message',
          'PIN_COUNTER_DIVERGENCE'
        );
      }
      await recordGroupAction({
        conversationId: tombstone.conversation,
        groupId,
        type: 'message_unpinned',
        actorUserId: senderId,
        subjectMessageId: tombstone._id,
        serviceEventType: 'message_unpinned',
        session,
      });
    }
    const topicPin = await ConversationTopicPin.findOneAndDelete({
      message: tombstone._id,
      conversation: tombstone.conversation,
    }, { session }).lean();
    if (topicPin) {
      const updatedTopic = await ConversationTopic.updateOne(
        {
          _id: topicPin.topic,
          conversation: tombstone.conversation,
          pinCount: { $gt: 0 },
        },
        {
          $inc: {
            pinsVersion: 1,
            pinCount: -1,
          },
        },
        { session, maxTimeMS: maxTimeMs }
      );
      if (updatedTopic.modifiedCount !== 1) {
        throw clientError(
          409,
          'Topic pin counter requires repair before deleting this message',
          'TOPIC_PIN_COUNTER_DIVERGENCE'
        );
      }
      await recordGroupAction({
        conversationId: tombstone.conversation,
        groupId,
        type: 'topic_unpinned',
        actorUserId: senderId,
        subjectMessageId: tombstone._id,
        serviceEventType: 'topic_unpinned',
        session,
      });
    }
    if (topicScope) await enqueueTopicMessageInvalidation({ message: tombstone, scope: topicScope, eventType: 'message.deleted', session });
    const { topic, topicKey, topicSequence, sequence, deletedBy, expiresAt, ...publicTombstone } = tombstone;
    return publicTombstone;
  });
};

const dismissAttentionForMessage = async ({
  conversationId,
  messageId,
  userId,
} = {}) => {
  if (!featureEnabled() || !conversationId) return null;
  return ConversationAttention.deleteMany({
    conversation: conversationId,
    message: messageId,
    user: userId,
  }).maxTimeMS(maxTimeMs);
};

module.exports = {
  acknowledgeAttention,
  dismissAttentionForMessage,
  featureEnabled,
  getAttentionCounts,
  getGroupPresenceAudience,
  listGroupPins,
  listSharedMedia,
  normalizeMentionedUserIds,
  pinGroupMessage,
  prepareGroupAttention,
  searchGroupMembers,
  tombstoneGroupMessageForEveryone,
  unpinGroupMessage,
  writeGroupAttentionRecords,
};
