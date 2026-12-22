const crypto = require('crypto');
const mongoose = require('mongoose');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Message = require('../models/Message');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const Group = require('../models/Group');
const ConversationTopic = require('../models/ConversationTopic');
const User = require('../models/User');
const { encrypt, decrypt } = require('../utils/encryption');
const { isChatPhase3FeatureEnabled, isMediaForwardTargetEnabled } = require('../utils/chatFeatureFlags');
const { validateTextMessageContent } = require('../utils/messageValidation');
const { validateRichMessage } = require('../utils/richMessageValidation');
const { searchableMessageText, upsertMessageSearchIndex } = require('./chatSearchIndexService');
const { normalizeObjectId } = require('../utils/conversationIdentity');
const { runTransactionWithRetry, syncTransactionOptions } = require('../utils/chatTransaction');
const { loadForwardableTextSource, loadForwardableMediaSource, forwardMediaCaption, mediaCopyIdentity, normalizeForwardTopicKey, SAVED_MEDIA_COPY_MESSAGE_PREFIX } = require('./chatForwardSourceService');
const {
  allocateConversationSequence,
  ensureDirectConversation,
  ensureGroupConversation,
  ensureSavedConversation,
  requireActiveConversationMember,
} = require('./conversationFoundationService');
const { assertMembershipPermission } = require('./groupModerationService');
const { getNormalizedGroupActor } = require('./groupMembershipFoundationService');
const {
  prepareGroupAttention,
  writeGroupAttentionRecords,
} = require('./groupExperienceService');
const {
  enforceGroupSendPolicy,
  writeGroupPolicyIncident,
} = require('./groupAntiAbuseService');
const { runGroupCommandGate } = require('./groupCommandGateService');
const {
  projectGroupTextMessageToBots,
} = require('./botEventProjectionService');
const {
  instrumentChatOperation,
} = require('../utils/chatOperationalTelemetry');

const CLIENT_MESSAGE_ID_MAX_LENGTH = 160;
const SAVED_MEDIA_KEY_PREFIX = 'saved-media:';
const SAVED_FORWARD_KEY_PREFIX = 'saved-forward:';

const commandError = (statusCode, message, code) => Object.assign(new Error(message), { statusCode, code });
const idsEqual = (left, right) => String(left?._id || left || '') === String(right?._id || right || '');
const includesId = (values = [], target) => values.some(value => idsEqual(value, target));
const resolveGroupOutboxAudience = async ({ conversationId, session }) => {
  if (isChatPhase3FeatureEnabled('groupScale')) {
    return {
      audienceType: 'active_conversation_members',
      memberIds: null,
    };
  }
  const members = await mongoose.model('ConversationMember').find({
    conversation: conversationId,
    status: 'active',
  }).select('user').session(session).lean();
  return {
    audienceType: 'explicit',
    memberIds: members.map(member => member.user),
  };
};

const normalizeClientMessageId = (value) => {
  const clientMessageId = String(value || '').trim();
  if (!clientMessageId || clientMessageId.length > CLIENT_MESSAGE_ID_MAX_LENGTH) {
    throw commandError(400, 'A valid client message ID is required', 'INVALID_CLIENT_MESSAGE_ID');
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(clientMessageId)) {
    throw commandError(400, 'Client message ID contains unsupported characters', 'INVALID_CLIENT_MESSAGE_ID');
  }
  return clientMessageId;
};

const validateDirectInteraction = async ({ senderId, receiverId, session }) => {
  // MongoDB does not support parallel operations on the same transaction session.
  const participants = await User.find({ _id: { $in: [senderId, receiverId] } })
    .select('_id blockedUsers isActive suspendedUntil').session(session).lean();
  const sender = participants.find(user => idsEqual(user._id, senderId));
  const receiver = participants.find(user => idsEqual(user._id, receiverId));
  if (!sender || !receiver || sender.isActive === false || receiver.isActive === false) {
    throw commandError(404, 'User not found', 'USER_NOT_FOUND');
  }
  const now = new Date();
  if ((sender.suspendedUntil && sender.suspendedUntil > now) || (receiver.suspendedUntil && receiver.suspendedUntil > now)) {
    throw commandError(403, 'Messaging is unavailable for this account', 'ACCOUNT_RESTRICTED');
  }
  if (includesId(receiver.blockedUsers, senderId)) {
    throw commandError(403, 'You cannot send messages to this user', 'BLOCKED_BY_RECEIVER');
  }
  if (includesId(sender.blockedUsers, receiverId)) {
    throw commandError(403, 'You have blocked this user', 'RECEIVER_BLOCKED');
  }
};

const prepareDirectForwardDestination = async ({ senderId, receiverId, session }) => {
  await validateDirectInteraction({ senderId, receiverId, session });
  const chat = await ensureDirectConversation({ leftUserId: senderId, rightUserId: receiverId, session, repairMemberships: false });
  if (chat.type !== 'direct' || chat.status !== 'active') throw commandError(409, 'Direct chat is not available', 'MEDIA_COPY_DESTINATION_UNAVAILABLE');
  await requireActiveConversationMember({ conversationId: chat._id, userId: senderId, session });
  await requireActiveConversationMember({ conversationId: chat._id, userId: receiverId, session });
  return chat;
};

const assertTopicPostingAccess = (topic, membership) => {
  const isAdmin = ['owner', 'admin'].includes(membership.role);
  if (!topic || (topic.status === 'hidden' && !isAdmin)) throw commandError(404, 'Topic not found', 'TOPIC_NOT_FOUND');
  if (topic.status !== 'open') throw commandError(409, 'This topic is closed', 'TOPIC_CLOSED');
  if (topic.postingRole === 'admin' && !isAdmin) {
    throw commandError(403, 'Only administrators can post in this topic', 'TOPIC_POST_RESTRICTED');
  }
};

const assertTopicTextPostingAccess = ({ conversation, membership, topic }) => {
  if (!['group', 'forum'].includes(conversation.type)) {
    throw commandError(404, 'Group is unavailable', 'TOPIC_NOT_FOUND');
  }
  assertMembershipPermission({ membership, permission: 'sendMessages' });
  if (conversation.settings?.onlyAdminsCanSend && !['owner', 'admin'].includes(membership.role)) {
    throw commandError(403, 'Only admins can send messages in this group', 'ADMIN_SEND_ONLY');
  }
  assertTopicPostingAccess(topic, membership);
};

const prepareGroupForwardDestination = async ({ senderId, groupId, topicKey = null, session }) => {
  if (!isMediaForwardTargetEnabled(topicKey ? 'topic' : 'group')) throw commandError(404, 'Group attachment forwarding is unavailable', 'FEATURE_DISABLED');
  const { conversation, membership } = await getNormalizedGroupActor({ groupId, userId: senderId, session });
  const group = await Group.findOne({ _id: groupId, members: senderId }).select('settings.onlyAdminsCanSend').session(session).lean().maxTimeMS(5000);
  if (!group || !['group', 'forum'].includes(conversation.type)) throw commandError(404, 'Group is unavailable', 'MEDIA_COPY_DESTINATION_UNAVAILABLE');
  const account = await User.findById(senderId).select('isActive suspendedUntil').session(session).lean().maxTimeMS(5000);
  if (!account || account.isActive === false || (account.suspendedUntil && account.suspendedUntil > new Date())) {
    throw commandError(403, 'Posting is unavailable for this account', 'ACCOUNT_RESTRICTED');
  }
  for (const permission of ['sendMessages', 'sendMedia']) assertMembershipPermission({ membership, permission });
  if ((group.settings?.onlyAdminsCanSend || conversation.settings?.onlyAdminsCanSend) && !['owner', 'admin'].includes(membership.role)) {
    throw commandError(403, 'Only admins can send messages in this group', 'ADMIN_SEND_ONLY');
  }
  const topic = topicKey ? await ConversationTopic.findOne({ conversation: conversation._id, legacyGroup: groupId, key: topicKey })
    .session(session).lean().maxTimeMS(5000) : null;
  if (topicKey) assertTopicPostingAccess(topic, membership);
  return { conversation, membership, topic };
};

const validateReplyTarget = async ({ replyTo, conversationId, senderId, receiverId, session }) => {
  if (!replyTo) return null;
  if (!mongoose.isValidObjectId(replyTo)) {
    throw commandError(400, 'Invalid reply target', 'INVALID_REPLY_TARGET');
  }

  const reply = await Message.findById(replyTo)
    .select('_id conversation sender receiver group deletedForEveryone')
    .session(session)
    .lean();
  const isSameConversation = reply?.conversation
    ? idsEqual(reply.conversation, conversationId)
    : (!reply?.group && (
      (idsEqual(reply?.sender, senderId) && idsEqual(reply?.receiver, receiverId)) ||
      (idsEqual(reply?.sender, receiverId) && idsEqual(reply?.receiver, senderId))
    ));

  if (!reply || reply.deletedForEveryone || !isSameConversation) {
    throw commandError(400, 'Invalid reply target', 'INVALID_REPLY_TARGET');
  }
  return reply._id;
};

const deriveQuotedSelection = async ({ replyToId, quoteStart, quoteEnd, session }) => {
  if (quoteStart === undefined && quoteEnd === undefined) return null;
  if (!replyToId || !Number.isSafeInteger(quoteStart) || !Number.isSafeInteger(quoteEnd) || quoteStart < 0 || quoteEnd <= quoteStart || quoteEnd - quoteStart > 500) {
    throw commandError(400, 'Invalid quoted selection', 'INVALID_QUOTED_SELECTION');
  }
  const source = await Message.findById(replyToId).select('content encrypted type deletedForEveryone').session(session).lean();
  if (!source || source.deletedForEveryone || source.type !== 'text') throw commandError(400, 'Invalid quoted selection', 'INVALID_QUOTED_SELECTION');
  const sourceText = source.encrypted ? decrypt(source.content) : source.content;
  if (quoteEnd > sourceText.length || !sourceText.slice(quoteStart, quoteEnd).trim()) throw commandError(400, 'Invalid quoted selection', 'INVALID_QUOTED_SELECTION');
  return { text: encrypt(sourceText.slice(quoteStart, quoteEnd)), encrypted: true, start: quoteStart, end: quoteEnd };
};

const serializeQuotedSelection = selection => {
  if (!selection?.text) return null;
  const value = typeof selection.toObject === 'function' ? selection.toObject() : selection;
  return { ...value, text: selection.encrypted ? decrypt(selection.text) : selection.text, encrypted: false };
};

const serializeRichPayload = message => {
  if (!message.richPayload) return null;
  const payload = JSON.parse(decrypt(message.richPayload));
  if (message.type === 'poll' && payload.quiz) {
    const { correctOptionIndex, explanation, ...publicPayload } = payload;
    return publicPayload;
  }
  return payload;
};

const serializeStoredMessage = message => ({
  _id: message._id,
  conversation: message.conversation,
  sequence: message.sequence,
  topic: message.topic,
  topicKey: message.topicKey || '',
  topicSequence: message.topicSequence,
  clientMessageId: message.clientMessageId,
  sender: message.sender,
  senderType: message.senderType || 'user',
  botSender: message.botSender || null,
  botAuthor: message.senderType === 'bot' ? message.botAuthor : null,
  viaBot: message.viaBot || null,
  viaBotAuthor: message.viaBot ? message.viaBotAuthor : null,
  inlineResultId: message.inlineResultId || null,
  receiver: message.receiver,
  group: message.group,
  type: message.type,
  content: message.encrypted ? decrypt(message.content) : message.content,
  caption: message.caption ? (message.encrypted ? decrypt(message.caption) : message.caption) : null,
  mediaAsset: message.deletedForEveryone ? null : message.mediaAsset,
  mediaGroupId: message.mediaGroupId,
  fileName: message.fileName,
  fileSize: message.fileSize,
  mimeType: message.mimeType,
  voiceUrl: message.voiceUrl || '',
  voiceDuration: message.voiceDuration || 0,
  richPayload: serializeRichPayload(message),
  richPayloadVersion: message.richPayloadVersion,
  pollClosedAt: message.pollClosedAt || null,
  linkPreview: message.linkPreview ? JSON.parse(decrypt(message.linkPreview)) : null,
  silent: Boolean(message.silent),
  spoiler: Boolean(message.spoiler),
  viewOnce: Boolean(message.viewOnce),
  allowDownload: message.allowDownload !== false,
  liveLocationExpiresAt: message.liveLocationExpiresAt,
  liveLocationStoppedAt: message.liveLocationStoppedAt,
  encrypted: message.encrypted,
  delivered: message.delivered,
  read: message.read,
  replyTo: message.replyTo,
  mentionedUsers: message.mentionedUsers || [],
  quotedSelection: serializeQuotedSelection(message.quotedSelection),
  forwardedFrom: message.forwardedFrom,
  forwardedFromSender: message.forwardedFromSender,
  forwardedAt: message.forwardedAt,
  forwardChainDepth: message.forwardChainDepth || 0,
  version: message.version,
  createdAt: message.createdAt,
  updatedAt: message.updatedAt,
});

const getMessageExpiry = conversation => {
  const seconds = Number(conversation?.retention?.seconds);
  return conversation?.retention?.mode === 'auto_delete' && Number.isFinite(seconds) && seconds > 0
    ? new Date(Date.now() + seconds * 1000)
    : null;
};
const earlierExpiry = (destination, source) => source && (!destination || source < destination) ? source : destination;

const sendDirectTextCommand = async ({
  senderId,
  receiverId,
  content,
  clientMessageId,
  senderDeviceId = null,
  replyTo = null,
  quoteStart,
  quoteEnd,
  delivered = false,
  forwardedFrom = null,
  forwardedFromSender = null,
  forwardChainDepth = 0,
  forwardExpiresAt = null,
  onTiming = null,
  linkPreview = null,
  silent = false,
  spoiler = false,
}) => {
  const safeSenderId = normalizeObjectId(senderId, 'sender');
  const safeReceiverId = normalizeObjectId(receiverId, 'receiver');
  if (safeSenderId === safeReceiverId) {
    throw commandError(400, 'Cannot send a direct message to yourself', 'INVALID_RECEIVER');
  }
  const contentValidation = validateTextMessageContent(content);
  if (contentValidation.error) throw commandError(400, contentValidation.error, 'INVALID_CONTENT');
  const safeClientMessageId = normalizeClientMessageId(clientMessageId);
  const safeSenderDeviceId = senderDeviceId ? String(senderDeviceId).trim().slice(0, 160) : null;

  const timings = {};
  const commandStartedAt = process.hrtime.bigint();
  const measure = async (name, work) => {
    if (typeof onTiming !== 'function') return work();
    const startedAt = process.hrtime.bigint();
    try {
      return await work();
    } finally {
      timings[name] = (timings[name] || 0) + Number(process.hrtime.bigint() - startedAt) / 1e6;
    }
  };
  const result = await measure('transactionTotalMs', () => runTransactionWithRetry(async (session) => {
    await measure('authorizationMs', () => validateDirectInteraction({ senderId: safeSenderId, receiverId: safeReceiverId, session }));
    const conversation = await measure('conversationMs', () => ensureDirectConversation({
      leftUserId: safeSenderId,
      rightUserId: safeReceiverId,
      session,
      repairMemberships: false,
    }));
    await measure('membershipMs', () => requireActiveConversationMember({ conversationId: conversation._id, userId: safeSenderId, session }));

    const existing = await measure('idempotencyLookupMs', () => Message.findOne({
      conversation: conversation._id,
      sender: safeSenderId,
      clientMessageId: safeClientMessageId,
    }).session(session));
    if (existing) return { message: serializeStoredMessage(existing), idempotentReplay: true };

    const replyToId = await validateReplyTarget({
      replyTo,
      conversationId: conversation._id,
      senderId: safeSenderId,
      receiverId: safeReceiverId,
      session,
    });
    const quotedSelection = await deriveQuotedSelection({ replyToId, quoteStart, quoteEnd, session });
    const sequence = await measure('sequenceAllocationMs', () => allocateConversationSequence({ conversationId: conversation._id, session }));
    const [message] = await measure('messageInsertMs', () => Message.create([{
      conversation: conversation._id,
      sequence,
      clientMessageId: safeClientMessageId,
      senderDeviceId: safeSenderDeviceId,
      sender: safeSenderId,
      receiver: safeReceiverId,
      type: 'text',
      content: encrypt(contentValidation.value),
      linkPreview: linkPreview ? encrypt(JSON.stringify(linkPreview)) : null,
      silent: Boolean(silent),
      spoiler: Boolean(spoiler),
      encrypted: true,
      delivered: Boolean(delivered),
      replyTo: replyToId,
      quotedSelection,
      forwardedFrom,
      forwardedFromSender,
      forwardedAt: forwardedFrom ? new Date() : null,
      forwardChainDepth,
      version: 0,
      expiresAt: earlierExpiry(getMessageExpiry(conversation), forwardExpiresAt),
    }], { session }));
    await upsertMessageSearchIndex({ message, content: contentValidation.value, session });

    await measure('outboxInsertMs', () => ChatOutboxEvent.create([{
      eventId: crypto.randomUUID(),
      aggregateType: 'message',
      aggregateId: message._id,
      conversation: conversation._id,
      eventType: 'message.created',
      payload: {
        messageId: message._id,
        conversationId: conversation._id,
        sequence,
        senderId: safeSenderId,
        receiverIds: [safeReceiverId],
        silent: Boolean(silent),
      },
    }], { session }));

    return { message: serializeStoredMessage(message), idempotentReplay: false };
  }));
  if (typeof onTiming === 'function') {
    timings.commandTotalMs = Number(process.hrtime.bigint() - commandStartedAt) / 1e6;
    onTiming(timings);
  }
  return result;
};

const sendGroupTextCommand = async ({
  senderId,
  groupId,
  content,
  clientMessageId,
  replyTo = null,
  mentionedUserIds,
  quoteStart,
  quoteEnd,
  spoiler = false,
}) => {
  const safeSenderId = normalizeObjectId(senderId, 'sender');
  const safeGroupId = normalizeObjectId(groupId, 'group');
  const contentValidation = validateTextMessageContent(content);
  if (contentValidation.error) throw commandError(400, contentValidation.error, 'INVALID_CONTENT');
  const safeClientMessageId = normalizeClientMessageId(clientMessageId);

  const execute = () => runTransactionWithRetry(async session => {
    const conversation = await ensureGroupConversation({ groupId: safeGroupId, session, refreshFromLegacy: false });
    const membership = await requireActiveConversationMember({
      conversationId: conversation._id,
      userId: safeSenderId,
      session,
    });
    assertMembershipPermission({ membership, permission: 'sendMessages' });
    if (membership.permissions?.sendMessages === false) {
      throw commandError(403, 'You cannot send messages in this group', 'SEND_RESTRICTED');
    }
    if (conversation.settings?.onlyAdminsCanSend && !['owner', 'admin'].includes(membership.role)) {
      throw commandError(403, 'Only admins can send messages in this group', 'ADMIN_SEND_ONLY');
    }

    const existing = await Message.findOne({
      conversation: conversation._id,
      sender: safeSenderId,
      clientMessageId: safeClientMessageId,
    }).session(session);
    if (existing) return { message: serializeStoredMessage(existing), idempotentReplay: true };

    const antiAbuse = await enforceGroupSendPolicy({
      conversation,
      membership,
      senderId: safeSenderId,
      content: contentValidation.value,
      contentKind: 'text',
      session,
    });

    let replyToId = null;
    let replySenderId = null;
    if (replyTo) {
      if (!mongoose.isValidObjectId(replyTo)) throw commandError(400, 'Invalid reply target', 'INVALID_REPLY_TARGET');
      const reply = await Message.findById(replyTo)
        .select('_id conversation group sender deletedForEveryone').session(session).lean();
      const validReply = reply && !reply.deletedForEveryone && (
        (reply.conversation && idsEqual(reply.conversation, conversation._id)) ||
        (!reply.conversation && idsEqual(reply.group, safeGroupId))
      );
      if (!validReply) throw commandError(400, 'Invalid reply target', 'INVALID_REPLY_TARGET');
      replyToId = reply._id;
      replySenderId = reply.sender;
    }
    const quotedSelection = await deriveQuotedSelection({ replyToId, quoteStart, quoteEnd, session });
    const attention = await prepareGroupAttention({
      conversationId: conversation._id,
      senderId: safeSenderId,
      replySenderId,
      mentionedUserIds,
      session,
    });

    const sequence = await allocateConversationSequence({ conversationId: conversation._id, session });
    const [message] = await Message.create([{
      conversation: conversation._id,
      sequence,
      clientMessageId: safeClientMessageId,
      sender: safeSenderId,
      group: safeGroupId,
      type: 'text',
      content: encrypt(contentValidation.value),
      spoiler: Boolean(spoiler),
      encrypted: true,
      replyTo: replyToId,
      mentionedUsers: attention.mentionUserIds,
      quotedSelection,
      version: 0,
      expiresAt: getMessageExpiry(conversation),
    }], { session });
    await writeGroupAttentionRecords({
      conversationId: conversation._id,
      messageId: message._id,
      sequence,
      attention,
      session,
    });
    await writeGroupPolicyIncident({
      conversationId: conversation._id,
      groupId: safeGroupId,
      messageId: message._id,
      senderId: safeSenderId,
      enforcement: antiAbuse,
      session,
    });
    await upsertMessageSearchIndex({ message, content: contentValidation.value, session });
    const audience = await resolveGroupOutboxAudience({
      conversationId: conversation._id,
      session,
    });
    await ChatOutboxEvent.create([{
      eventId: crypto.randomUUID(),
      aggregateType: 'message',
      aggregateId: message._id,
      conversation: conversation._id,
      conversationSequence: sequence,
      audienceType: audience.audienceType,
      eventType: 'message.created',
      payload: {
        messageId: message._id,
        conversationId: conversation._id,
        sequence,
        version: 0,
        senderId: safeSenderId,
        ...(audience.memberIds ? { memberIds: audience.memberIds } : {}),
        mentionedUserIds: attention.mentionUserIds,
      },
    }], { session });
    await projectGroupTextMessageToBots({
      conversation,
      message,
      content: contentValidation.value,
      senderId: safeSenderId,
      session,
    });
    return { message: serializeStoredMessage(message), idempotentReplay: false };
  });
  return isChatPhase3FeatureEnabled('groupScale')
    ? runGroupCommandGate({ groupId: safeGroupId, work: execute })
    : execute();
};

const sendGroupVoiceCommand = async ({
  senderId,
  groupId,
  clientMessageId,
  voiceDuration = 0,
  mimeType,
  cloudinaryPublicId,
  cloudinaryResourceType,
  cloudinaryDeliveryType = 'authenticated',
  cloudinaryFormat = '',
}) => {
  const safeSenderId = normalizeObjectId(senderId, 'sender');
  const safeGroupId = normalizeObjectId(groupId, 'group');
  const safeClientMessageId = normalizeClientMessageId(clientMessageId);
  const safeDuration = Math.max(0, Math.min(60 * 60, Number(voiceDuration) || 0));
  const safeMimeType = String(mimeType || '').trim().slice(0, 255);
  const safePublicId = String(cloudinaryPublicId || '').trim().slice(0, 1024);
  const safeResourceType = String(cloudinaryResourceType || '').trim().toLowerCase();
  const safeDeliveryType = String(cloudinaryDeliveryType || '').trim().toLowerCase();
  const safeFormat = String(cloudinaryFormat || '').trim().toLowerCase().slice(0, 40);
  if (
    !safeMimeType
    || !safePublicId
    || !['video', 'raw'].includes(safeResourceType)
    || !['private', 'authenticated'].includes(safeDeliveryType)
  ) {
    throw commandError(400, 'Invalid group voice media metadata', 'INVALID_VOICE_MEDIA');
  }

  const execute = () => runTransactionWithRetry(async session => {
    const conversation = await ensureGroupConversation({
      groupId: safeGroupId,
      session,
      refreshFromLegacy: false,
    });
    const membership = await requireActiveConversationMember({
      conversationId: conversation._id,
      userId: safeSenderId,
      session,
    });
    assertMembershipPermission({ membership, permission: 'sendMedia' });
    if (conversation.settings?.onlyAdminsCanSend && !['owner', 'admin'].includes(membership.role)) {
      throw commandError(403, 'Only admins can send messages in this group', 'ADMIN_SEND_ONLY');
    }
    const existing = await Message.findOne({
      conversation: conversation._id,
      sender: safeSenderId,
      clientMessageId: safeClientMessageId,
    }).session(session);
    if (existing) return { message: serializeStoredMessage(existing), idempotentReplay: true };

    const antiAbuse = await enforceGroupSendPolicy({
      conversation,
      membership,
      senderId: safeSenderId,
      content: '[Voice Message]',
      contentKind: 'media',
      session,
    });
    const sequence = await allocateConversationSequence({
      conversationId: conversation._id,
      session,
    });
    const [message] = await Message.create([{
      conversation: conversation._id,
      sequence,
      clientMessageId: safeClientMessageId,
      sender: safeSenderId,
      group: safeGroupId,
      type: 'voice',
      content: encrypt('[Voice Message]'),
      encrypted: true,
      delivered: true,
      voiceUrl: '',
      voiceDuration: safeDuration,
      mimeType: safeMimeType,
      cloudinaryPublicId: safePublicId,
      cloudinaryResourceType: safeResourceType,
      cloudinaryDeliveryType: safeDeliveryType,
      cloudinaryFormat: safeFormat,
      version: 0,
      expiresAt: getMessageExpiry(conversation),
    }], { session });
    await writeGroupPolicyIncident({
      conversationId: conversation._id,
      groupId: safeGroupId,
      messageId: message._id,
      senderId: safeSenderId,
      enforcement: antiAbuse,
      session,
    });
    const audience = await resolveGroupOutboxAudience({
      conversationId: conversation._id,
      session,
    });
    await ChatOutboxEvent.create([{
      eventId: crypto.randomUUID(),
      aggregateType: 'message',
      aggregateId: message._id,
      conversation: conversation._id,
      conversationSequence: sequence,
      audienceType: audience.audienceType,
      eventType: 'message.created',
      payload: {
        messageId: message._id,
        conversationId: conversation._id,
        sequence,
        version: 0,
        senderId: safeSenderId,
        ...(audience.memberIds ? { memberIds: audience.memberIds } : {}),
      },
    }], { session });
    return { message: serializeStoredMessage(message), idempotentReplay: false };
  });
  return isChatPhase3FeatureEnabled('groupScale')
    ? runGroupCommandGate({ groupId: safeGroupId, work: execute })
    : execute();
};

const sendTopicTextCommand = async ({
  senderId,
  groupId,
  topicKey,
  content,
  clientMessageId,
  replyTo = null,
  mentionedUserIds,
  quoteStart,
  quoteEnd,
  spoiler = false,
  senderDeviceId = null,
  onTiming = null,
}) => {
  if (!isChatPhase3FeatureEnabled('forumTopics') || !isChatPhase3FeatureEnabled('normalizedGroups')) {
    throw commandError(404, 'Forum topics are not enabled', 'FEATURE_DISABLED');
  }
  const safeSenderId = normalizeObjectId(senderId, 'sender');
  const safeGroupId = normalizeObjectId(groupId, 'group');
  const safeTopicKey = String(topicKey || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(safeTopicKey)) {
    throw commandError(400, 'Invalid topic key', 'INVALID_TOPIC');
  }
  const contentValidation = validateTextMessageContent(content);
  if (contentValidation.error) throw commandError(400, contentValidation.error, 'INVALID_CONTENT');
  const safeClientMessageId = normalizeClientMessageId(clientMessageId);
  const safeSenderDeviceId = senderDeviceId
    ? String(senderDeviceId).trim().slice(0, 160)
    : null;

  const timings = {};
  const commandStartedAt = process.hrtime.bigint();
  const measure = async (name, work) => {
    if (typeof onTiming !== 'function') return work();
    const startedAt = process.hrtime.bigint();
    try {
      return await work();
    } finally {
      timings[name] = (timings[name] || 0) + Number(process.hrtime.bigint() - startedAt) / 1e6;
    }
  };
  const execute = async () => {
    const result = await measure('transactionTotalMs', () => runTransactionWithRetry(async session => {
    if (typeof onTiming === 'function') {
      timings.transactionWorkAttempts = (timings.transactionWorkAttempts || 0) + 1;
    }
    const { conversation, membership } = await measure('membershipMs', () => getNormalizedGroupActor({
      groupId: safeGroupId, userId: safeSenderId, session,
    }));
    const topic = await measure('topicLookupMs', () => ConversationTopic.findOne({
      conversation: conversation._id,
      legacyGroup: safeGroupId,
      key: safeTopicKey,
    }).session(session).maxTimeMS(5000));
    assertTopicTextPostingAccess({ conversation, membership, topic });

    const existing = await measure('idempotencyLookupMs', () => Message.findOne({
      conversation: conversation._id,
      sender: safeSenderId,
      clientMessageId: safeClientMessageId,
    }).session(session));
    if (existing) {
      if (existing.type !== 'text' || existing.topicKey !== safeTopicKey || !idsEqual(existing.topic, topic._id) || !idsEqual(existing.group, safeGroupId)) {
        throw commandError(409, 'Client message ID was used for another message', 'IDEMPOTENCY_CONFLICT');
      }
      if (existing.deletedForEveryone || (existing.expiresAt && existing.expiresAt <= new Date())
        || includesId(existing.deletedBy || [], safeSenderId) || (Number(membership.historyStartSequence) > 0 && !(existing.sequence >= membership.historyStartSequence))) {
        throw commandError(409, 'The previous message is no longer available', 'TOPIC_MESSAGE_UNAVAILABLE');
      }
      return { message: serializeStoredMessage(existing), idempotentReplay: true };
    }

    const antiAbuse = await measure('antiAbuseMs', () => enforceGroupSendPolicy({
      conversation,
      membership,
      senderId: safeSenderId,
      content: contentValidation.value,
      contentKind: 'text',
      session,
    }));
    let replyToId = null;
    let replySenderId = null;
    if (replyTo) {
      if (!mongoose.isValidObjectId(replyTo)) {
        throw commandError(400, 'Invalid reply target', 'INVALID_REPLY_TARGET');
      }
      const reply = await measure('replyLookupMs', () => Message.findById(replyTo)
        .select('_id conversation topic topicKey sender deletedForEveryone')
        .session(session)
        .lean());
      if (
        !reply
        || reply.deletedForEveryone
        || !idsEqual(reply.conversation, conversation._id)
        || reply.topicKey !== safeTopicKey
        || !idsEqual(reply.topic, topic._id)
      ) {
        throw commandError(400, 'Invalid topic reply target', 'INVALID_REPLY_TARGET');
      }
      replyToId = reply._id;
      replySenderId = reply.sender;
    }
    const quotedSelection = await measure('quotedSelectionMs', () => deriveQuotedSelection({
      replyToId,
      quoteStart,
      quoteEnd,
      session,
    }));
    const attention = await measure('attentionPreparationMs', () => prepareGroupAttention({
      conversationId: conversation._id,
      senderId: safeSenderId,
      replySenderId,
      mentionedUserIds,
      session,
    }));
    const sequence = await measure('conversationSequenceMs', () => allocateConversationSequence({
      conversationId: conversation._id,
      session,
    }));
    const sequencedTopic = await measure('topicSequenceMs', () => ConversationTopic.findOneAndUpdate(
      {
        _id: topic._id,
        status: 'open',
      },
      {
        $inc: { lastSequence: 1, messageCount: 1 },
        $set: { lastMessageAt: new Date() },
      },
      { returnDocument: 'after', session, maxTimeMS: 5000 }
    ));
    if (!sequencedTopic) {
      throw commandError(409, 'Topic changed; refresh and retry', 'TOPIC_CONFLICT');
    }
    const [message] = await measure('messageInsertMs', () => Message.create([{
      conversation: conversation._id,
      sequence,
      topic: topic._id,
      topicKey: topic.key,
      topicSequence: sequencedTopic.lastSequence,
      clientMessageId: safeClientMessageId,
      senderDeviceId: safeSenderDeviceId,
      sender: safeSenderId,
      group: safeGroupId,
      type: 'text',
      content: encrypt(contentValidation.value),
      spoiler: Boolean(spoiler),
      encrypted: true,
      replyTo: replyToId,
      mentionedUsers: attention.mentionUserIds,
      quotedSelection,
      version: 0,
      expiresAt: getMessageExpiry(conversation),
    }], { session }));
    await measure('attentionWriteMs', () => writeGroupAttentionRecords({
      conversationId: conversation._id,
      messageId: message._id,
      sequence,
      attention,
      session,
    }));
    await measure('policyIncidentWriteMs', () => writeGroupPolicyIncident({
      conversationId: conversation._id,
      groupId: safeGroupId,
      messageId: message._id,
      senderId: safeSenderId,
      enforcement: antiAbuse,
      session,
    }));
    await measure('searchIndexWriteMs', () => upsertMessageSearchIndex({
      message,
      content: contentValidation.value,
      session,
    }));
    const audience = await measure('audienceResolutionMs', () => resolveGroupOutboxAudience({
      conversationId: conversation._id,
      session,
    }));
    await measure('outboxInsertMs', () => ChatOutboxEvent.create([{
      eventId: crypto.randomUUID(),
      aggregateType: 'message',
      aggregateId: message._id,
      conversation: conversation._id,
      conversationSequence: sequence,
      audienceType: audience.audienceType,
      eventType: 'message.created',
      payload: {
        messageId: message._id,
        conversationId: conversation._id,
        sequence,
        topicKey: topic.key,
        topicSequence: sequencedTopic.lastSequence,
        groupId: safeGroupId,
        version: 0,
        senderId: safeSenderId,
        ...(audience.memberIds ? { memberIds: audience.memberIds } : {}),
        mentionedUserIds: attention.mentionUserIds,
      },
    }], { session }));
    await measure('botProjectionMs', () => projectGroupTextMessageToBots({
      conversation,
      message,
      content: contentValidation.value,
      senderId: safeSenderId,
      topic: sequencedTopic,
      session,
    }));
    return { message: serializeStoredMessage(message), idempotentReplay: false };
    }));
    if (typeof onTiming === 'function') {
      timings.commandTotalMs = Number(process.hrtime.bigint() - commandStartedAt) / 1e6;
      onTiming(timings);
    }
    return result;
  };
  if (isChatPhase3FeatureEnabled('groupScale')) {
    return runGroupCommandGate({
      groupId: safeGroupId,
      work: execute,
      onWaitMs: milliseconds => {
        timings.commandQueueMs = milliseconds;
      },
    });
  }
  return execute();
};

const sendSavedTextCommand = async ({ userId, content, clientMessageId, senderDeviceId = null, sourceMessageId = null }) => {
  const safeUserId = normalizeObjectId(userId, 'saved-message owner');
  const key = normalizeClientMessageId(clientMessageId);
  if ([SAVED_MEDIA_KEY_PREFIX, SAVED_FORWARD_KEY_PREFIX, SAVED_MEDIA_COPY_MESSAGE_PREFIX].some(prefix => key.startsWith(prefix))) throw commandError(400, 'Reserved client message ID', 'INVALID_CLIENT_MESSAGE_ID');
  const safeClientMessageId = sourceMessageId ? `${SAVED_FORWARD_KEY_PREFIX}${crypto.createHash('sha256').update(key).digest('hex')}` : key;
  const safeSenderDeviceId = senderDeviceId ? String(senderDeviceId).trim().slice(0, 160) : null;
  if (!sourceMessageId) {
    const validation = validateTextMessageContent(content);
    if (validation.error) throw commandError(400, validation.error, 'INVALID_CONTENT');
    content = validation.value;
  }
  return runTransactionWithRetry(async session => {
    const forward = sourceMessageId ? await loadForwardableTextSource({ sourceMessageId, userId: safeUserId, session }) : null;
    const source = forward?.source;
    const copiedContent = source?.encrypted ? decrypt(source.content) : source?.content;
    const validation = source ? validateTextMessageContent(copiedContent) : { value: content };
    if (validation.error) throw commandError(400, validation.error, 'INVALID_CONTENT');
    const conversation = await ensureSavedConversation({ userId: safeUserId, session });
    await requireActiveConversationMember({ conversationId: conversation._id, userId: safeUserId, session });
    const existing = await Message.findOne({ conversation: conversation._id, sender: safeUserId, clientMessageId: safeClientMessageId }).session(session);
    if (existing) {
      if (source && (!idsEqual(existing.forwardedFrom, source._id) || existing.deletedForEveryone
        || includesId(existing.deletedBy, safeUserId) || (existing.expiresAt && existing.expiresAt <= new Date()))) {
        throw commandError(409, 'Client message ID was already used or the saved copy is unavailable', 'IDEMPOTENCY_CONFLICT');
      }
      return { message: serializeStoredMessage(existing), idempotentReplay: true };
    }
    const sequence = await allocateConversationSequence({ conversationId: conversation._id, session });
    const [message] = await Message.create([{
      conversation: conversation._id, sequence, clientMessageId: safeClientMessageId, senderDeviceId: safeSenderDeviceId,
      sender: safeUserId, receiver: null, type: 'text', content: encrypt(validation.value), encrypted: true,
      delivered: true, read: true, readAt: new Date(), version: 0, expiresAt: earlierExpiry(getMessageExpiry(conversation), forward?.legacyDeadline),
      ...(source ? { forwardedFrom: source._id, forwardedFromSender: forward.author, forwardedAt: new Date(),
        forwardChainDepth: Math.min(100, (source.forwardChainDepth || 0) + 1), spoiler: Boolean(source.spoiler), silent: true } : {}),
    }], { session });
    await upsertMessageSearchIndex({ message, content: validation.value, session });
    await ChatOutboxEvent.create([{
      eventId: crypto.randomUUID(), aggregateType: 'message', aggregateId: message._id, conversation: conversation._id,
      eventType: 'message.created', payload: { messageId: message._id, conversationId: conversation._id, sequence, senderId: safeUserId, audienceUserIds: [safeUserId], ...(source ? { silent: true } : {}) },
    }], { session });
    return { message: serializeStoredMessage(message), idempotentReplay: false };
  }, sourceMessageId ? syncTransactionOptions : undefined);
};

const sendDirectRichCommand = async ({ senderId, receiverId, type, payload, clientMessageId, senderDeviceId = null, delivered = false }) => {
  const safeSenderId = normalizeObjectId(senderId, 'sender');
  const safeReceiverId = normalizeObjectId(receiverId, 'receiver');
  if (safeSenderId === safeReceiverId) throw commandError(400, 'Cannot send a direct message to yourself', 'INVALID_RECEIVER');
  const payloadValidation = validateRichMessage(type, payload);
  if (payloadValidation.error) throw commandError(400, payloadValidation.error, 'INVALID_RICH_PAYLOAD');
  const safeClientMessageId = normalizeClientMessageId(clientMessageId);
  const safeSenderDeviceId = senderDeviceId ? String(senderDeviceId).trim().slice(0, 160) : null;
  const contentLabels = { contact: '[Contact]', location: '[Location]', poll: '[Poll]' };
  const liveLocationExpiresAt = type === 'location' && payloadValidation.value.livePeriodSeconds
    ? new Date(Date.now() + payloadValidation.value.livePeriodSeconds * 1000)
    : null;

  return runTransactionWithRetry(async session => {
    await validateDirectInteraction({ senderId: safeSenderId, receiverId: safeReceiverId, session });
    const conversation = await ensureDirectConversation({ leftUserId: safeSenderId, rightUserId: safeReceiverId, session, repairMemberships: false });
    await requireActiveConversationMember({ conversationId: conversation._id, userId: safeSenderId, session });
    const existing = await Message.findOne({ conversation: conversation._id, sender: safeSenderId, clientMessageId: safeClientMessageId }).session(session);
    if (existing) return { message: serializeStoredMessage(existing), idempotentReplay: true };

    const sequence = await allocateConversationSequence({ conversationId: conversation._id, session });
    const [message] = await Message.create([{
      conversation: conversation._id,
      sequence,
      clientMessageId: safeClientMessageId,
      senderDeviceId: safeSenderDeviceId,
      sender: safeSenderId,
      receiver: safeReceiverId,
      type,
      content: encrypt(contentLabels[type]),
      richPayload: encrypt(JSON.stringify(payloadValidation.value)),
      richPayloadVersion: 1,
      liveLocationExpiresAt,
      liveLocationStoppedAt: null,
      encrypted: true,
      delivered: Boolean(delivered),
      version: 0,
      expiresAt: getMessageExpiry(conversation),
    }], { session });
    await upsertMessageSearchIndex({ message, content: searchableMessageText({ type, content: contentLabels[type], richPayload: payloadValidation.value }), session });
    await ChatOutboxEvent.create([{
      eventId: crypto.randomUUID(),
      aggregateType: 'message',
      aggregateId: message._id,
      conversation: conversation._id,
      eventType: 'message.created',
      payload: { messageId: message._id, conversationId: conversation._id, sequence, senderId: safeSenderId, receiverIds: [safeReceiverId] },
    }], { session });
    return { message: serializeStoredMessage(message), idempotentReplay: false };
  });
};

const sendMediaCommand = async ({ senderId, receiverId, groupId, topicKey, assetIds, clientMessageId, caption = '', viewOnce = false, allowDownload = true, saved, forwardCopy = false }) => {
  const safeSenderId = normalizeObjectId(senderId, 'sender');
  const safeGroupId = groupId ? normalizeObjectId(groupId, 'group') : null;
  const safeTopicKey = topicKey == null ? null : normalizeForwardTopicKey(topicKey);
  const safeReceiverId = saved || safeGroupId ? null : normalizeObjectId(receiverId, 'receiver');
  if (!saved && safeSenderId === safeReceiverId) throw commandError(400, 'Cannot send media to yourself', 'INVALID_RECEIVER');
  if (!Array.isArray(assetIds) || assetIds.length < 1 || assetIds.length > 10 || assetIds.some(id => !mongoose.isObjectIdOrHexString(id))) throw commandError(400, 'Between 1 and 10 unique media assets are required', 'INVALID_MEDIA_ASSETS');
  const safeAssetIds = assetIds.map(id => String(id).toLowerCase());
  if (new Set(safeAssetIds).size !== safeAssetIds.length) throw commandError(400, 'Between 1 and 10 unique media assets are required', 'INVALID_MEDIA_ASSETS');
  const safeBaseClientMessageId = normalizeClientMessageId(clientMessageId);
  if (safeBaseClientMessageId.length > 150) throw commandError(400, 'Client message ID is too long for an album', 'INVALID_CLIENT_MESSAGE_ID');
  const safeCaption = String(caption || '').trim();
  if (safeCaption.length > 1024) throw commandError(400, 'Media caption must be 1024 characters or fewer', 'INVALID_CAPTION');
  const typeByKind = { image: 'image', video: 'video', audio: 'audio', voice: 'voice', video_note: 'video_note', document: 'document', gif: 'gif', sticker: 'sticker' };
  if (viewOnce && assetIds.length !== 1) throw commandError(400, 'View-once media must contain exactly one asset', 'INVALID_VIEW_ONCE');
  const sharedCopy = forwardCopy && !saved;
  const copy = forwardCopy ? mediaCopyIdentity(safeSenderId, safeBaseClientMessageId, { receiverId: safeReceiverId, groupId: safeGroupId, topicKey: safeTopicKey }) : null;
  const albumKey = copy ? copy.messageKey
    : saved ? `${SAVED_MEDIA_KEY_PREFIX}${crypto.createHash('sha256').update(safeBaseClientMessageId).digest('hex')}` : null;

  const execute = () => runTransactionWithRetry(async session => {
    const groupTarget = safeGroupId ? await prepareGroupForwardDestination({ senderId: safeSenderId, groupId: safeGroupId, topicKey: safeTopicKey, session }) : null;
    const topic = groupTarget?.topic;
    if (!saved && !sharedCopy) await validateDirectInteraction({ senderId: safeSenderId, receiverId: safeReceiverId, session });
    const conversation = groupTarget ? groupTarget.conversation : sharedCopy
      ? await prepareDirectForwardDestination({ senderId: safeSenderId, receiverId: safeReceiverId, session })
      : saved
      ? await ensureSavedConversation({ userId: safeSenderId, session })
      : await ensureDirectConversation({ leftUserId: safeSenderId, rightUserId: safeReceiverId, session, repairMemberships: false });
    if (!sharedCopy) await requireActiveConversationMember({ conversationId: conversation._id, userId: safeSenderId, session });
    const staging = sharedCopy ? await ensureSavedConversation({ userId: safeSenderId, session }) : conversation;
    const assets = await ChatMediaAsset.find({
      _id: { $in: safeAssetIds }, owner: safeSenderId, status: 'ready',
      ...(sharedCopy ? { $or: [{ conversation: staging._id, message: null }, { conversation: conversation._id, message: { $type: 'objectId' } }] }
        : { conversation: conversation._id }),
      ...(saved || forwardCopy ? { 'scan.verdict': 'clean' } : {}),
      ...(saved && !forwardCopy ? { ownerOnly: true } : {}),
      ...(forwardCopy ? { 'forwardCopy.key': copy.key, 'forwardCopy.destination': sharedCopy ? conversation._id : null, 'forwardCopy.destinationTopic': topic?._id || null }
        : { forwardCopy: { $exists: false } }),
    }).select('+forwardCopy +storageKey').session(session);
    const assetById = new Map(assets.map(asset => [String(asset._id), asset]));
    if (assetById.size !== assetIds.length) throw commandError(409, 'Every media asset must be ready, owned, unused, and in this conversation', 'MEDIA_NOT_READY');
    const orderedAssets = safeAssetIds.map(id => assetById.get(id));
    const sources = [];
    if (forwardCopy) {
      for (const [slot, asset] of orderedAssets.entries()) {
        const plan = asset.forwardCopy;
        if (!plan || plan.slot !== slot || plan.count !== orderedAssets.length) {
          throw commandError(409, 'Forwarded assets must match the original order and size', 'MEDIA_COPY_CONFLICT');
        }
        const origin = await loadForwardableMediaSource({ sourceMessageId: plan.sourceMessage, userId: safeSenderId, session });
        if (!idsEqual(origin.asset._id, plan.sourceAsset) || origin.asset.storageKey === asset.storageKey) {
          throw commandError(409, 'Attachment source changed or is not independent', 'MEDIA_COPY_CONFLICT');
        }
        sources.push(origin);
      }
    }
    const messageScope = { conversation: conversation._id, sender: safeSenderId };
    if (albumKey) {
      // Look up every reserved slot so a retry cannot shorten, extend, or reorder the album.
      const ids = Array.from({ length: 10 }, (_, index) => `${albumKey}:${index}`);
      const previous = await Message.find({ ...messageScope, clientMessageId: { $in: ids, $type: 'string' } }).session(session);
      if (previous.length) {
        const bySlot = new Map(previous.map(message => [message.clientMessageId, message]));
        const ordered = orderedAssets.map((_, index) => bySlot.get(ids[index]));
        const storedGroup = ordered[0]?.mediaGroupId;
        const groupMatches = orderedAssets.length === 1 ? storedGroup == null : storedGroup?.startsWith(`${orderedAssets.length}:`);
        if (previous.length !== orderedAssets.length || !groupMatches || ordered.some((message, index) => (
          !message || message.deletedForEveryone || includesId(message.deletedBy, safeSenderId) || (forwardCopy && message.expiresAt && message.expiresAt <= new Date())
          || message.mediaGroupId !== storedGroup
          || (topic && (!idsEqual(message.topic, topic._id) || message.topicKey !== topic.key))
          || !idsEqual(message.mediaAsset, orderedAssets[index]._id) || !idsEqual(orderedAssets[index].message, message._id)
        )) || (!forwardCopy && (ordered[0].caption ? decrypt(ordered[0].caption) : '') !== safeCaption)) {
          throw commandError(409, 'Client message ID was already used', 'IDEMPOTENCY_CONFLICT');
        }
        return { messages: ordered.map(message => ({ ...serializeStoredMessage(message), idempotentReplay: true })), mediaGroupId: ordered[0].mediaGroupId };
      }
    }
    const captions = orderedAssets.map((_, index) => sources[index] ? forwardMediaCaption(sources[index].source) : index === 0 ? safeCaption : '');
    const antiAbuse = groupTarget ? await enforceGroupSendPolicy({ conversation, membership: groupTarget.membership, senderId: safeSenderId, content: captions, contentKind: 'media', session }) : null;
    const sequencedTopic = topic ? await ConversationTopic.findOneAndUpdate({ _id: topic._id, status: 'open' }, {
      $inc: { lastSequence: orderedAssets.length, messageCount: orderedAssets.length }, $set: { lastMessageAt: new Date() },
    }, { returnDocument: 'after', session, maxTimeMS: 5000 }) : null;
    if (topic && !sequencedTopic) throw commandError(409, 'Topic changed; refresh and retry', 'TOPIC_CONFLICT');
    const mediaGroupId = orderedAssets.length > 1 ? `${albumKey ? `${orderedAssets.length}:` : ''}${crypto.randomUUID()}` : null;
    const created = [];
    for (let index = 0; index < orderedAssets.length; index += 1) {
      const asset = orderedAssets[index];
      const perMessageClientId = albumKey ? `${albumKey}:${index}` : orderedAssets.length === 1 ? safeBaseClientMessageId : `${safeBaseClientMessageId}:${index}`;
      const existing = albumKey ? null : await Message.findOne({ ...messageScope, clientMessageId: perMessageClientId }).session(session);
      if (existing) {
        if (!idsEqual(existing.mediaAsset, asset._id) || !idsEqual(asset.message, existing._id)) throw commandError(409, 'Client message ID was already used', 'IDEMPOTENCY_CONFLICT');
        created.push({ message: existing, idempotentReplay: true });
        continue;
      }
      if (asset.message) throw commandError(409, 'Media asset was already used', 'MEDIA_ALREADY_USED');
      const sequence = await allocateConversationSequence({ conversationId: conversation._id, session });
      const topicSequence = sequencedTopic ? sequencedTopic.lastSequence - orderedAssets.length + index + 1 : null;
      const messageType = typeByKind[asset.kind];
      const origin = sources[index];
      const itemCaption = captions[index];
      const silent = saved || Boolean(groupTarget && index > 0);
      if (viewOnce && !['image', 'video', 'video_note'].includes(messageType)) throw commandError(400, 'Only a photo or video can be view once', 'INVALID_VIEW_ONCE');
      const [message] = await Message.create([{
        conversation: conversation._id, sequence, clientMessageId: perMessageClientId, sender: safeSenderId, receiver: safeReceiverId,
        ...(safeGroupId ? { group: safeGroupId } : {}),
        ...(topic ? { topic: topic._id, topicKey: topic.key, topicSequence } : {}),
        type: messageType, content: encrypt((albumKey ? itemCaption : safeCaption) || `[${asset.kind}]`), caption: itemCaption ? encrypt(itemCaption) : null,
        mediaAsset: asset._id, mediaGroupId, fileName: asset.originalName, fileSize: asset.byteSize, mimeType: asset.mimeType,
        viewOnce: Boolean(viewOnce), allowDownload: viewOnce ? false : Boolean(allowDownload),
        ...(saved ? { delivered: true, read: true, readAt: new Date() } : {}), silent,
        ...(origin ? { ...(saved ? { forwardedFrom: origin.source._id, forwardedFromSender: origin.author } : {}),
          forwardedAt: new Date(), forwardChainDepth: Math.min(100, (origin.source.forwardChainDepth || 0) + 1), spoiler: Boolean(origin.source.spoiler) } : {}),
        encrypted: true, version: 0, expiresAt: getMessageExpiry(conversation),
      }], { session });
      const linked = await ChatMediaAsset.updateOne({ _id: asset._id, conversation: staging._id, status: 'ready', message: null }, { $set: {
        message: message._id, linkedAt: new Date(), ...(forwardCopy ? { ownerOnly: saved, conversation: conversation._id } : {}),
      } }, { session });
      if (linked.modifiedCount !== 1) throw commandError(409, 'Media asset was already used', 'MEDIA_ALREADY_USED');
      await upsertMessageSearchIndex({ message, content: searchableMessageText({ type: messageType, content: `[${asset.kind}]`, caption: itemCaption, fileName: asset.originalName }), session });
      const audience = groupTarget ? { groupId: safeGroupId } : saved ? { audienceUserIds: [safeSenderId] } : { receiverIds: [safeReceiverId] };
      await ChatOutboxEvent.create([{ eventId: crypto.randomUUID(), aggregateType: 'message', aggregateId: message._id, conversation: conversation._id,
        ...(groupTarget ? { audienceType: 'active_conversation_members', conversationSequence: sequence } : {}),
        eventType: 'message.created', payload: { messageId: message._id, conversationId: conversation._id, sequence, senderId: safeSenderId, silent, ...audience,
          ...(topic ? { topicKey: topic.key, topicSequence } : {}),
        } }], { session });
      if (groupTarget && index === 0) await writeGroupPolicyIncident({ conversationId: conversation._id, groupId: safeGroupId, messageId: message._id, senderId: safeSenderId, enforcement: antiAbuse, session });
      created.push({ message, idempotentReplay: false });
    }
    return { messages: created.map(item => ({ ...serializeStoredMessage(item.message), idempotentReplay: item.idempotentReplay })), mediaGroupId };
  }, forwardCopy ? syncTransactionOptions : undefined);
  return safeGroupId ? runGroupCommandGate({ groupId: safeGroupId, work: execute }) : execute();
};

const sendDirectMediaCommand = input => sendMediaCommand({ ...input, groupId: null, topicKey: null, saved: false });
const sendSavedMediaCommand = ({ userId, assetIds, clientMessageId, caption, forwardCopy = false }) => sendMediaCommand({
  senderId: userId, assetIds, clientMessageId, caption, saved: true, forwardCopy,
});
const sendGroupForwardedMediaCommand = ({ senderId, groupId, topicKey, assetIds, clientMessageId }) => sendMediaCommand({
  senderId, groupId, topicKey, assetIds, clientMessageId, saved: false, forwardCopy: true,
});

module.exports = {
  assertTopicTextPostingAccess,
  CLIENT_MESSAGE_ID_MAX_LENGTH,
  normalizeClientMessageId,
  prepareDirectForwardDestination,
  prepareGroupForwardDestination,
  getMessageExpiry,
  runTransactionWithRetry,
  sendDirectTextCommand: instrumentChatOperation(
    { service: 'messaging', operation: 'message_acceptance' },
    sendDirectTextCommand
  ),
  sendDirectRichCommand: instrumentChatOperation(
    { service: 'messaging', operation: 'message_acceptance' },
    sendDirectRichCommand
  ),
  sendDirectMediaCommand: instrumentChatOperation(
    { service: 'messaging', operation: 'message_acceptance' },
    sendDirectMediaCommand
  ),
  sendSavedMediaCommand: instrumentChatOperation(
    { service: 'messaging', operation: 'message_acceptance' },
    sendSavedMediaCommand
  ),
  sendGroupForwardedMediaCommand: instrumentChatOperation(
    { service: 'messaging', operation: 'message_acceptance' },
    sendGroupForwardedMediaCommand
  ),
  sendSavedTextCommand: instrumentChatOperation(
    { service: 'messaging', operation: 'message_acceptance' },
    sendSavedTextCommand
  ),
  sendGroupTextCommand: instrumentChatOperation(
    { service: 'messaging', operation: 'message_acceptance' },
    sendGroupTextCommand
  ),
  sendGroupVoiceCommand: instrumentChatOperation(
    { service: 'messaging', operation: 'message_acceptance' },
    sendGroupVoiceCommand
  ),
  sendTopicTextCommand: instrumentChatOperation(
    { service: 'messaging', operation: 'message_acceptance' },
    sendTopicTextCommand
  ),
};
