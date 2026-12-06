const { createHash } = require('node:crypto');
const mongoose = require('mongoose');
const Channel = require('../models/Channel');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ConversationTopic = require('../models/ConversationTopic');
const Group = require('../models/Group');
const Message = require('../models/Message');
const { parsePositiveInt } = require('../utils/cacheStore');
const { isChatPhase4FeatureEnabled } = require('../utils/chatFeatureFlags');
const { buildDirectConversationKey, normalizeObjectId } = require('../utils/conversationIdentity');
const { getChannelContext } = require('./channelFoundationService');
const { readVisibleMediaLink } = require('./chatMediaReadService');
const { decrypt } = require('../utils/encryption');

const maxTimeMs = parsePositiveInt(process.env.MESSAGE_QUERY_MAX_TIME_MS, 5000);
const legacyRetentionMs = parsePositiveInt(process.env.MESSAGE_RETENTION_DAYS, 30) * 86400000;
const error = (statusCode, message, code) => Object.assign(new Error(message), { statusCode, code });
const unavailable = () => error(404, 'Source message not found', 'FORWARD_SOURCE_NOT_FOUND');
const protectedContent = () => error(403, 'Forwarding is disabled for protected content', 'CONTENT_PROTECTED');
const sameId = (a, b) => a != null && b != null && String(a) === String(b);
const SAVED_MEDIA_COPY_MESSAGE_PREFIX = 'saved-media-copy:';
const mediaCopyIdentity = (ownerId, clientMessageId, { receiverId, groupId, topicKey } = {}) => {
  const destination = groupId || receiverId;
  const prefix = topicKey ? 'topic-media-copy:' : groupId ? 'group-media-copy:' : receiverId ? 'direct-media-copy:' : SAVED_MEDIA_COPY_MESSAGE_PREFIX;
  const parts = [`${prefix.slice(0, -1)}-v1`, String(ownerId), ...(destination ? [String(destination)] : []), ...(topicKey ? [topicKey] : []), clientMessageId];
  const key = createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  return { key, messageKey: `${prefix}${key}` };
};
const normalizeForwardTopicKey = value => {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(key)) throw error(400, 'A valid topic is required', 'INVALID_MEDIA_COPY_TARGET');
  return key;
};
const readMediaForwardTarget = (body = {}, type) => {
  const { receiverId, groupId, topicKey } = body || {};
  if (['conversationId', 'topic', 'topicId', 'channelId'].some(field => body?.[field] != null) || (topicKey != null && type !== 'topic')) {
    throw error(400, 'Forwarding does not accept this destination', 'INVALID_MEDIA_COPY_TARGET');
  }
  if (type === 'group' && receiverId == null && mongoose.isObjectIdOrHexString(groupId)) return { groupId };
  if (type === 'topic' && receiverId == null && mongoose.isObjectIdOrHexString(groupId)) return { groupId, topicKey: normalizeForwardTopicKey(topicKey) };
  if (type === 'direct' && groupId == null && mongoose.isObjectIdOrHexString(receiverId)) return { receiverId };
  if (type === 'saved' && receiverId == null && groupId == null) return {};
  throw error(400, 'A valid forwarding destination is required', 'INVALID_MEDIA_COPY_TARGET');
};
const forwardMediaCaption = source => {
  const value = source.caption ? (source.encrypted ? decrypt(source.caption) : source.caption) : '';
  if (typeof value !== 'string' || value.length > 1024) throw error(409, 'Attachment caption cannot be forwarded', 'INVALID_CAPTION');
  return value;
};
const mediaByteLimit = parsePositiveInt(process.env.CHAT_FILE_UPLOAD_MAX_MB, 50) * 1024 * 1024;

const authorizeChannelPostForward = async ({ message, userId, session = null }) => {
  if (!isChatPhase4FeatureEnabled('channelRichPosts')) throw error(404, 'Rich channel posts are not enabled', 'FEATURE_DISABLED');
  if (!message?.channel || !message.conversation || !Number.isSafeInteger(message.channelPostNumber)) {
    throw error(404, 'Channel post not found', 'CHANNEL_POST_NOT_FOUND');
  }
  const channel = await Channel.findById(message.channel).select('key').session(session).lean().maxTimeMS(maxTimeMs);
  if (!channel) throw error(404, 'Channel post not found', 'CHANNEL_POST_NOT_FOUND');
  const context = await getChannelContext({ channelKey: channel.key, userId, session });
  if (!sameId(context.conversation._id, message.conversation)) {
    throw error(409, 'Channel post link is inconsistent', 'CHANNEL_STATE_MISMATCH');
  }
  if (message.channelPostNumber < Math.max(1, Number(context.membership.historyStartSequence) || 1)) throw unavailable();
  if (context.conversation.contentProtectionEnabled) {
    throw error(403, 'Forwarding is disabled for protected channel content', 'CHANNEL_CONTENT_PROTECTED');
  }
  return context;
};

const loadForwardableSource = async ({ sourceMessageId, userId, session = null }) => {
  const sourceId = normalizeObjectId(sourceMessageId, 'source message');
  const source = await Message.findOne({ _id: sourceId, deletedForEveryone: { $ne: true }, deletedBy: { $ne: userId } })
    .select('sender receiver group channel channelPostNumber channelAuthorProfileVisible conversation sequence topic topicKey type content caption mediaAsset encrypted spoiler viewOnce allowDownload expiresAt createdAt forwardedFrom forwardedFromSender forwardedAt forwardChainDepth')
    .session(session).lean().maxTimeMS(maxTimeMs);
  if (!source) throw unavailable();
  let conversation;
  if (source.channel) {
    ({ conversation } = await authorizeChannelPostForward({ message: source, userId, session }));
  } else if (source.group) {
    const group = await Group.findOne({ _id: source.group, members: userId })
      .select('contentProtectionEnabled').session(session).lean().maxTimeMS(maxTimeMs);
    if (!group) throw unavailable();
    conversation = await Conversation.findOne({ legacyGroup: source.group, type: { $in: ['group', 'forum'] } })
      .select('status retention contentProtectionEnabled').session(session).lean().maxTimeMS(maxTimeMs);
    if (group.contentProtectionEnabled || conversation?.contentProtectionEnabled) throw protectedContent();
    if (source.conversation && !sameId(source.conversation, conversation?._id)) throw unavailable();
    if (conversation) {
      if (conversation.status !== 'active') throw unavailable();
      const member = await ConversationMember.findOne({ conversation: conversation._id, user: userId, status: 'active' })
        .select('role historyStartSequence').session(session).lean().maxTimeMS(maxTimeMs);
      if (!member || (member.historyStartSequence > 0 && !(source.sequence >= member.historyStartSequence))) throw unavailable();
      if (source.topic || source.topicKey) {
        if (!source.topic || !source.topicKey) throw unavailable();
        const topic = await ConversationTopic.findOne({ _id: source.topic, conversation: conversation._id, key: source.topicKey })
          .select('status').session(session).lean().maxTimeMS(maxTimeMs);
        if (!topic || (topic.status === 'hidden' && !['owner', 'admin'].includes(member.role))) throw unavailable();
      }
    } else if (source.topic || source.topicKey) throw unavailable();
  } else if (source.receiver) {
    if (!sameId(source.sender, userId) && !sameId(source.receiver, userId)) throw unavailable();
    if (source.conversation) {
      conversation = await Conversation.findOne({ _id: source.conversation, type: 'direct', status: 'active', directKey: buildDirectConversationKey(source.sender, source.receiver) })
        .select('retention contentProtectionEnabled').session(session).lean().maxTimeMS(maxTimeMs);
      if (!conversation || !await ConversationMember.exists({ conversation: conversation._id, user: userId, status: 'active' }).session(session).maxTimeMS(maxTimeMs)) throw unavailable();
    }
  } else {
    if (!source.conversation || !sameId(source.sender, userId)) throw unavailable();
    conversation = await Conversation.findOne({ _id: source.conversation, type: 'saved', status: 'active', createdBy: userId })
      .select('retention contentProtectionEnabled').session(session).lean().maxTimeMS(maxTimeMs);
    if (!conversation) throw unavailable();
  }

  const now = Date.now();
  if (!source.conversation && !source.createdAt) throw unavailable();
  const legacyDeadline = !source.conversation && source.createdAt ? new Date(source.createdAt.getTime() + legacyRetentionMs) : null;
  if ((source.expiresAt && source.expiresAt.getTime() <= now) || (legacyDeadline && legacyDeadline.getTime() <= now)) throw unavailable();
  if (source.viewOnce || source.allowDownload === false || conversation?.contentProtectionEnabled) throw protectedContent();
  if (source.expiresAt || conversation?.retention?.mode === 'auto_delete') {
    throw error(403, 'Forwarding is disabled for auto-deleting messages', 'FORWARD_SOURCE_AUTO_DELETE');
  }

  const author = source.channel && !source.channelAuthorProfileVisible ? null
    : (source.forwardedFrom || source.forwardedAt) ? source.forwardedFromSender : source.sender;
  return { source, author, legacyDeadline };
};

const loadForwardableTextSource = async options => {
  const result = await loadForwardableSource(options);
  if (result.source.type !== 'text') throw error(409, 'This message type cannot be forwarded here', 'FORWARD_TYPE_UNSUPPORTED');
  return result;
};

const loadForwardableMediaSource = async ({ sourceMessageId, userId, session = null }) => {
  const result = await loadForwardableSource({ sourceMessageId, userId, session });
  const { source } = result;
  if (!source.conversation || !source.mediaAsset) throw error(409, 'Only scanned chat attachments can be copied', 'FORWARD_MEDIA_UNAVAILABLE');
  const asset = await ChatMediaAsset.findOne({
    _id: source.mediaAsset, message: source._id, conversation: source.conversation,
    status: 'ready', 'scan.verdict': 'clean', kind: source.type, storageProvider: 'cloudinary',
    'providerMetadata.deliveryType': 'authenticated', 'providerMetadata.resourceType': { $in: ['image', 'video', 'raw'] },
    byteSize: { $gt: 0, $lte: mediaByteLimit },
  }).select('+storageKey +providerMetadata.resourceType +providerMetadata.deliveryType +providerMetadata.format')
    .session(session).lean().maxTimeMS(maxTimeMs);
  if (!asset?.storageKey || !/^[a-z0-9]{1,12}$/i.test(asset.providerMetadata?.format || '')) {
    throw error(409, 'Only verified chat attachments can be copied', 'FORWARD_MEDIA_UNAVAILABLE');
  }
  const visible = await readVisibleMediaLink({ asset, userId, session });
  if (visible.contentProtectionEnabled || visible.message?.viewOnce || visible.message?.allowDownload === false) throw protectedContent();
  return { ...result, asset };
};

module.exports = { authorizeChannelPostForward, loadForwardableTextSource, loadForwardableMediaSource, normalizeForwardTopicKey, readMediaForwardTarget, forwardMediaCaption, mediaCopyIdentity, mediaByteLimit, SAVED_MEDIA_COPY_MESSAGE_PREFIX };
