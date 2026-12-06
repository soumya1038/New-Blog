const Conversation = require('../models/Conversation');
const ConversationTopic = require('../models/ConversationTopic');
const Message = require('../models/Message');
const { parsePositiveInt } = require('../utils/cacheStore');
const { requireActiveConversationMember } = require('./conversationFoundationService');

const maxTimeMs = parsePositiveInt(process.env.MESSAGE_QUERY_MAX_TIME_MS, 5000);
const unavailable = () => Object.assign(new Error('Media not found'), { statusCode: 404 });
const unexpiredMedia = (now = new Date()) => ({ $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] });
const sameId = (left, right) => left != null && right != null && String(left) === String(right);
const groupAssetFields = '_id kind status mimeType originalName byteSize width height durationMs readyAt'.split(' ');
const groupMediaAssetPopulate = conversation => ({
  path: 'mediaAsset',
  match: { conversation, status: 'ready', ownerOnly: { $ne: true } },
  select: `${groupAssetFields.join(' ')} conversation message`,
});
const boundGroupMediaAsset = message => {
  const asset = message.mediaAsset;
  if (asset?.status !== 'ready' || !sameId(asset.message, message._id) || !sameId(asset.conversation, message.conversation)) return null;
  return Object.fromEntries(groupAssetFields.map(field => [field, asset[field]]));
};

// Use whole epoch seconds so a new grant never extends beyond the message deadline.
const getMediaGrant = ({ expiresAt, maxSeconds, now = Date.now() }) => {
  const currentSecond = Math.floor(now / 1000);
  const grantEnd = currentSecond + Math.floor(maxSeconds);
  const expirySecond = expiresAt ? Math.min(grantEnd, Math.floor(expiresAt.getTime() / 1000)) : grantEnd;
  return expirySecond > currentSecond ? { expiresAt: expirySecond, expiresIn: expirySecond - currentSecond } : null;
};

const readVisibleMediaLink = async ({ asset, userId, session = null }) => {
  const isOwner = sameId(asset.owner, userId);
  if ((!asset.message || asset.ownerOnly) && !isOwner) throw unavailable();
  const member = await requireActiveConversationMember({ conversationId: asset.conversation, userId, session });
  if (!asset.message) return { message: null, contentProtectionEnabled: false };

  const message = await Message.findOne({
    _id: asset.message,
    mediaAsset: asset._id,
    conversation: asset.conversation,
    deletedForEveryone: { $ne: true },
    deletedBy: { $ne: userId },
    ...unexpiredMedia(),
  }).select('sender conversation viewOnce allowDownload expiresAt sequence channel channelPostNumber topic topicKey')
    .session(session).lean().maxTimeMS(maxTimeMs);
  if (!message) throw unavailable();
  const conversation = await Conversation.findOne({ _id: asset.conversation, status: 'active' })
    .select('type createdBy contentProtectionEnabled').session(session).lean().maxTimeMS(maxTimeMs);
  if (!conversation || (conversation.type === 'saved' && (!isOwner || !sameId(conversation.createdBy, userId)))) throw unavailable();

  const floor = Number(member.historyStartSequence) || 0;
  if (conversation.type === 'channel') {
    if (!message.channel || !Number.isSafeInteger(message.channelPostNumber) || message.channelPostNumber < Math.max(1, floor)) throw unavailable();
  } else if (floor > 0 && !(message.sequence >= floor)) throw unavailable();
  if (message.topic || message.topicKey) {
    if (!message.topic || !message.topicKey) throw unavailable();
    const topic = await ConversationTopic.findOne({ _id: message.topic, conversation: asset.conversation, key: message.topicKey })
      .select('status').session(session).lean().maxTimeMS(maxTimeMs);
    if (!topic || (topic.status === 'hidden' && !['owner', 'admin'].includes(member.role))) throw unavailable();
  }
  return { message, contentProtectionEnabled: Boolean(conversation.contentProtectionEnabled) };
};

module.exports = { getMediaGrant, readVisibleMediaLink, unexpiredMedia, groupMediaAssetPopulate, boundGroupMediaAsset };
