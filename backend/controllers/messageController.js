const mongoose = require('mongoose');
const Message = require('../models/Message');
const MessageRevision = require('../models/MessageRevision');
const MessageReaction = require('../models/MessageReaction');
const ConversationPin = require('../models/ConversationPin');
const MessagePollVote = require('../models/MessagePollVote');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatMediaViewReceipt = require('../models/ChatMediaViewReceipt');
const ChatDraft = require('../models/ChatDraft');
const ScheduledChatMessage = require('../models/ScheduledChatMessage');
const ReadCursor = require('../models/ReadCursor');
const User = require('../models/User');
const { recordChatLastSeen } = require('../services/chatPresenceService');
const Group = require('../models/Group');
const Notification = require('../models/Notification');
const CallLog = require('../models/CallLog');
const { encrypt, decrypt } = require('../utils/encryption');
const { sendAccountMessage } = require('../services/accountMessagingService');
const { isEmailNotificationEnabled } = require('../utils/emailPreferences');
const { deleteCloudinaryPublicIdAcrossResourceTypes } = require('../utils/cloudinaryCleanup');
const { pendingTombstoneMedia, cleanupTombstoneMedia, deleteRetentionMediaAsset } = require('../services/messageMediaCleanupService');
const {
  validateTextMessageContent,
  validateReactionEmoji,
  validateTextMessageType,
  parsePinDurationHours
} = require('../utils/messageValidation');
const { logError } = require('../utils/safeErrorLog');
const { incrementGroupUnreadCounts } = require('../utils/groupUnreadCounts');
const { sanitizeMessageMediaForDelivery } = require('../utils/messageMediaAccess');
const { unexpiredMedia } = require('../services/chatMediaReadService');
const { TOPIC_ACTION_FIELDS, hasTopicScope, requireTopicMessageAccess, enqueueTopicMessageInvalidation } = require('../services/chatTopicVisibilityService');
const { broadcastToActiveConversationMembers } = require('../services/groupRealtimeFanoutService');
const { replyMarkupForDelivery } = require('../utils/botReplyMarkup');
const {
  projectBotPollVoteInTransaction,
} = require('../services/botPollService');
const { sendDirectTextCommand, sendDirectRichCommand, sendDirectMediaCommand, sendGroupTextCommand, sendGroupForwardedMediaCommand, sendSavedTextCommand, sendSavedMediaCommand, runTransactionWithRetry, normalizeClientMessageId } = require('../services/orderedMessageCommandService');
const { orderedTextSendRetry } = require('../utils/orderedTextSendRetry');
const { hashDeviceId } = require('../utils/deviceIdentity');
const { isOrderedChatEnabled, isNormalizedMutationsDualWriteEnabled, isChatPhase2FeatureEnabled, isSavedMediaEnabled, isMediaForwardTargetEnabled } = require('../utils/chatFeatureFlags');
const { decodeCursor, buildDescendingCursorFilter, extractNextCursor } = require('../utils/cursorPagination');
const { ensureDirectConversation, ensureSavedConversation, requireActiveConversationMember } = require('../services/conversationFoundationService');
const { validateRichMessage } = require('../utils/richMessageValidation');
const { upsertMessageSearchIndex } = require('../services/chatSearchIndexService');
const {
  featureEnabled: groupPermissionsEnabled,
  requireGroupPermission,
} = require('../services/groupModerationService');
const {
  getGroupHistoryAccess,
} = require('../services/groupDiscoveryService');
const {
  dismissAttentionForMessage,
  featureEnabled: groupExperienceEnabled,
  tombstoneGroupMessageForEveryone,
} = require('../services/groupExperienceService');
const {
  recordChannelPostForward,
} = require('../services/channelRichPostService');
const { loadForwardableTextSource, readMediaForwardTarget } = require('../services/chatForwardSourceService');
const {
  classifyHttpOutcome,
  instrumentChatOperation,
} = require('../utils/chatOperationalTelemetry');

const MESSAGE_LIST_DEFAULT_LIMIT = Math.max(1, Number(process.env.MESSAGE_LIST_DEFAULT_LIMIT) || 50);
const MESSAGE_LIST_MAX_LIMIT = Math.max(1, Number(process.env.MESSAGE_LIST_MAX_LIMIT) || 100);
const CONVERSATION_LIST_DEFAULT_LIMIT = Math.max(1, Number(process.env.CONVERSATION_LIST_DEFAULT_LIMIT) || 50);
const CONVERSATION_LIST_MAX_LIMIT = Math.max(1, Number(process.env.CONVERSATION_LIST_MAX_LIMIT) || 100);
const CHAT_SEARCH_MAX_QUERY_LENGTH = Math.max(1, Number(process.env.CHAT_SEARCH_MAX_QUERY_LENGTH) || 80);
const MESSAGE_CLEAR_DELETE_BATCH_LIMIT = Math.max(1, Number(process.env.MESSAGE_CLEAR_DELETE_BATCH_LIMIT) || 100);

const instrumentHistoryController = work => instrumentChatOperation(
  {
    service: 'messaging',
    operationFromArgs: req => (
      req?.query?.cursor
        ? 'history_continuation_page'
        : 'history_first_page'
    ),
    requestIdFromArgs: req => req?.operationalContext?.requestId,
    outcomeFromResult: (_result, _req, res) =>
      classifyHttpOutcome(res?.statusCode),
  },
  work
);
const MESSAGE_QUERY_MAX_TIME_MS = Math.max(100, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const CHAT_DRAFT_MAX_LENGTH = Math.max(1, Number(process.env.CHAT_DRAFT_MAX_LENGTH) || 4096);
const CHAT_SCHEDULE_MIN_LEAD_MS = Math.max(5000, Number(process.env.CHAT_SCHEDULE_MIN_LEAD_MS) || 30000);
const CHAT_SCHEDULE_MAX_AHEAD_MS = Math.max(60000, Number(process.env.CHAT_SCHEDULE_MAX_AHEAD_MS) || 365 * 24 * 60 * 60 * 1000);

const logMessageError = (message, error) => {
  logError(message, error);
};

const sendServerError = (res, error) => {
  const status = Number(error?.statusCode || error?.status);
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    if (error.retryAfterSeconds) {
      res.set('Retry-After', String(error.retryAfterSeconds));
    }
    return res.status(status).json({
      message: error.message || 'Invalid message request',
      ...(error.code ? { code: error.code } : {}),
      ...(error.retryAfterSeconds
        ? { retryAfterSeconds: error.retryAfterSeconds }
        : {}),
    });
  }

  logMessageError('[messageController] request failed:', error);
  return res.status(500).json({ message: 'Server error' });
};

const parseBoundedLimit = (value, fallback, max) => {
  const parsed = Number.parseInt(value, 10);
  const safeValue = Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  return Math.min(safeValue, max);
};

const escapeRegex = (value = '') => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const shouldSendNewMessageEmail = (receiver) =>
  process.env.EMAIL_NOTIFY_NEW_MESSAGES === 'true' &&
  isEmailNotificationEnabled(receiver, 'newMessage');

const isSameId = (left, right) => String(left || '') === String(right || '');
const idListHas = (ids = [], userId) => ids.some((id) => isSameId(id, userId));
const quotedSelectionForDelivery = selection => selection?.text ? { text: selection.encrypted ? decrypt(selection.text) : selection.text, encrypted: false, start: selection.start, end: selection.end } : null;
const richPayloadForDelivery = message => {
  if (!message?.richPayload || message.deletedForEveryone) return null;
  try {
    const payload = JSON.parse(message.encrypted ? decrypt(message.richPayload) : message.richPayload);
    if (message.type === 'poll' && payload.quiz) {
      const { correctOptionIndex, explanation, ...publicPayload } = payload;
      return publicPayload;
    }
    return payload;
  } catch (error) {
    logMessageError('[message] Invalid encrypted rich payload:', error);
    return null;
  }
};
const linkPreviewForDelivery = message => {
  if (!message?.linkPreview || message.deletedForEveryone) return null;
  try {
    return JSON.parse(message.encrypted ? decrypt(message.linkPreview) : message.linkPreview);
  } catch (error) {
    logMessageError('[message] Invalid encrypted link preview:', error);
    return null;
  }
};

const readPollPayload = message => {
  let payload = null;
  try {
    payload = JSON.parse(message.encrypted ? decrypt(message.richPayload) : message.richPayload);
  } catch (_) {
    payload = null;
  }
  if (!payload || message.type !== 'poll' || !Array.isArray(payload.options)) {
    const error = new Error('Poll is unavailable');
    error.statusCode = 409;
    throw error;
  }
  return payload;
};

const aggregatePollState = async ({ message, userId, session = null }) => {
  const [tally] = await MessagePollVote.aggregate([
    { $match: { message: message._id } },
    { $facet: {
      options: [{ $unwind: '$optionIndexes' }, { $group: { _id: '$optionIndexes', count: { $sum: 1 } } }],
      voters: [{ $count: 'total' }],
      own: [{ $match: { user: new mongoose.Types.ObjectId(String(userId)) } }, { $limit: 1 }, { $project: { optionIndexes: 1 } }],
    } },
  ]).session(session).option({ maxTimeMS: MESSAGE_QUERY_MAX_TIME_MS });
  const ownVote = tally?.own?.[0];
  const payload = readPollPayload(message);
  const counts = Array(payload.options.length).fill(0);
  (tally?.options || []).forEach(row => { if (Number.isInteger(row._id) && row._id >= 0 && row._id < counts.length) counts[row._id] = row.count; });
  const state = { messageId: message._id, version: message.version, counts, totalVoters: tally?.voters?.[0]?.total || 0, myOptionIndexes: ownVote?.optionIndexes || [], anonymous: payload.anonymous !== false, closed: Boolean(message.pollClosedAt) };
  if (payload.quiz && ownVote) {
    state.correctOptionIndex = payload.correctOptionIndex;
    state.explanation = payload.explanation || '';
  }
  return state;
};

const hydratePollStates = async ({ deliveredMessages, storedMessages, userId }) => {
  const pollMessages = deliveredMessages.filter(message => message.type === 'poll' && message.richPayload);
  if (!pollMessages.length) return;
  const pollIds = pollMessages.map(message => message._id);
  const [rows, totals, ownVotes] = await Promise.all([
    MessagePollVote.aggregate([
      { $match: { message: { $in: pollIds } } },
      { $unwind: '$optionIndexes' },
      { $group: { _id: { message: '$message', option: '$optionIndexes' }, count: { $sum: 1 } } },
    ]),
    MessagePollVote.aggregate([{ $match: { message: { $in: pollIds } } }, { $group: { _id: '$message', total: { $sum: 1 } } }]),
    MessagePollVote.find({ message: { $in: pollIds }, user: userId }).select('message optionIndexes').lean(),
  ]);
  const ownByMessage = new Map(ownVotes.map(vote => [String(vote.message), vote.optionIndexes]));
  const totalsByMessage = new Map(totals.map(total => [String(total._id), total.total]));
  const storedById = new Map(storedMessages.map(message => [String(message._id), message]));
  pollMessages.forEach(message => {
    const counts = Array(message.richPayload.options.length).fill(0);
    rows.filter(row => String(row._id.message) === String(message._id)).forEach(row => { if (row._id.option < counts.length) counts[row._id.option] = row.count; });
    const myOptionIndexes = ownByMessage.get(String(message._id)) || [];
    message.pollState = { messageId: message._id, version: message.version, counts, totalVoters: totalsByMessage.get(String(message._id)) || 0, myOptionIndexes, anonymous: message.richPayload.anonymous !== false, closed: Boolean(storedById.get(String(message._id))?.pollClosedAt) };
    if (message.richPayload.quiz && myOptionIndexes.length) {
      const fullPayload = readPollPayload(storedById.get(String(message._id)));
      message.pollState.correctOptionIndex = fullPayload.correctOptionIndex;
      message.pollState.explanation = fullPayload.explanation || '';
    }
  });
};

const hydrateViewOnceStates = async ({ deliveredMessages, userId }) => {
  const ids = deliveredMessages.filter(message => message.viewOnce).map(message => message._id);
  if (!ids.length) return;
  const receipts = await ChatMediaViewReceipt.find({ message: { $in: ids }, viewer: userId }).select('message consumedAt').lean().maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
  const byMessage = new Map(receipts.map(receipt => [String(receipt.message), receipt.consumedAt]));
  deliveredMessages.forEach(message => {
    if (!message.viewOnce) return;
    message.viewOnceConsumed = byMessage.has(String(message._id));
    message.viewOnceConsumedAt = byMessage.get(String(message._id)) || null;
  });
};

const emitGroupMessageToOnlineMembers = (req, group, senderId, message) => {
  const io = req.app?.get?.('io');
  if (!io) return;

  (group.members || []).forEach((memberId) => {
    const memberIdStr = memberId.toString();
    if (memberIdStr === senderId.toString()) return;
    io.to(`user:${memberIdStr}`).emit('message:receive:group', message);
  });
};

const directConversationQuery = (currentUserId, otherUserId) => ({
  $or: [
    { sender: currentUserId, receiver: otherUserId },
    { sender: otherUserId, receiver: currentUserId },
  ],
});

const cleanupBothDeletedDirectMessages = async ({ currentUserId, otherUserId }) => {
  const bothDeletedQuery = {
    ...directConversationQuery(currentUserId, otherUserId),
    deletedBy: { $all: [currentUserId, otherUserId], $size: 2 },
  };

  const messagesToDelete = await Message.find({ ...bothDeletedQuery, $nor: [pendingTombstoneMedia] })
    .select('_id cloudinaryPublicId mediaAsset')
    .sort({ createdAt: 1 })
    .limit(MESSAGE_CLEAR_DELETE_BATCH_LIMIT)
    .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS)
    .lean();

  const ids = [];
  for (const msg of messagesToDelete) {
    let cleanupSucceeded = true;
    if (msg.cloudinaryPublicId) {
      try {
        await deleteCloudinaryPublicIdAcrossResourceTypes(msg.cloudinaryPublicId, { requireConfirmation: true });
      } catch (error) {
        cleanupSucceeded = false;
        logMessageError('[message] Failed to delete associated Cloudinary file:', error);
      }
    }
    if (msg.mediaAsset) {
      try {
        await deleteNormalizedMessageMedia(msg);
      } catch (error) {
        cleanupSucceeded = false;
        logMessageError('[message] Failed to delete normalized media asset:', error);
      }
    }
    if (cleanupSucceeded) ids.push(msg._id);
  }

  const deleteResult = ids.length > 0
    ? await Message.deleteMany({ _id: { $in: ids }, $nor: [pendingTombstoneMedia] }).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS)
    : { deletedCount: 0 };
  const cleanupPending = Boolean(await Message.exists(bothDeletedQuery).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS));

  return {
    permanentlyDeleted: deleteResult.deletedCount || 0,
    cleanupPending,
    cleanupLimit: MESSAGE_CLEAR_DELETE_BATCH_LIMIT,
  };
};

const deleteNormalizedMessageMedia = async message => {
  if (!message?.mediaAsset) return true;
  const asset = await ChatMediaAsset.findById(message.mediaAsset).select('storageKey storageProvider message').maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
  if (!asset) return true;
  await deleteRetentionMediaAsset(asset, message._id);
  await ChatMediaAsset.deleteOne({ _id: asset._id, message: message._id }).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
  return true;
};

const canAccessMessage = async (message, userId) => {
  if (!message || !userId) return false;
  if (message.group) {
    return Boolean(await Group.exists({ _id: message.group, members: userId })
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS));
  }
  return isSameId(message.sender, userId) || isSameId(message.receiver, userId);
};

const checkTopicAction = (message, userId, session = null) => requireTopicMessageAccess({ message, userId, session, maxTimeMs: MESSAGE_QUERY_MAX_TIME_MS });
const requireRichMessageAccess = async (message, userId, session = null) => {
  const scope = await checkTopicAction(message, userId, session);
  if (!scope) await requireActiveConversationMember({ conversationId: message.conversation, userId, session });
  return scope;
};

const emitTopicUpdate = async (io, topicScope, eventName, payload) => {
  if (io) await broadcastToActiveConversationMembers({ io, ...topicScope, eventName, payload })
    .catch(error => logMessageError('[message] Topic update fan-out failed after acceptance:', error));
};

const recordRichMutation = async ({ message, eventType, topicScope, session }) => {
  if (topicScope) {
    await enqueueTopicMessageInvalidation({ message, scope: topicScope, eventType, session });
    return [];
  }
  const memberIds = (await mongoose.model('ConversationMember').find({ conversation: message.conversation, status: 'active' })
    .select('user').session(session).lean().maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS)).map(member => member.user);
  await ChatOutboxEvent.create([{
    eventId: require('crypto').randomUUID(), aggregateType: 'message', aggregateId: message._id, conversation: message.conversation, eventType,
    payload: { messageId: message._id, conversationId: message.conversation, version: message.version, memberIds },
  }], { session });
  return memberIds.map(String);
};

const resolveDirectDraftConversation = async (ownerId, peerId) => {
  if (!mongoose.isValidObjectId(peerId) || isSameId(ownerId, peerId)) {
    const error = new Error('Invalid draft recipient');
    error.statusCode = 400;
    throw error;
  }
  const [owner, peer] = await Promise.all([
    User.findById(ownerId).select('blockedUsers').lean().maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS),
    User.findById(peerId).select('blockedUsers').lean().maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS),
  ]);
  if (!owner || !peer) { const error = new Error('Draft recipient not found'); error.statusCode = 404; throw error; }
  if (idListHas(owner.blockedUsers, peerId) || idListHas(peer.blockedUsers, ownerId)) { const error = new Error('Draft is unavailable for this conversation'); error.statusCode = 403; throw error; }
  return ensureDirectConversation({ leftUserId: ownerId, rightUserId: peerId });
};

exports.getDirectDraft = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('chatOrganization')) return res.status(404).json({ message: 'Chat organization is unavailable' });
    const conversation = await resolveDirectDraftConversation(req.user._id, req.params.receiverId);
    await requireActiveConversationMember({ conversationId: conversation._id, userId: req.user._id });
    const draft = await ChatDraft.findOne({ owner: req.user._id, conversation: conversation._id }).select('+encryptedContent').lean().maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
    return res.json({ draft: draft ? { conversationId: conversation._id, content: decrypt(draft.encryptedContent), replyTo: draft.replyTo, version: draft.version, updatedAt: draft.updatedAt } : null });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    return sendServerError(res, error);
  }
};

exports.putDirectDraft = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('chatOrganization')) return res.status(404).json({ message: 'Chat organization is unavailable' });
    const conversation = await resolveDirectDraftConversation(req.user._id, req.params.receiverId);
    await requireActiveConversationMember({ conversationId: conversation._id, userId: req.user._id });
    const content = String(req.body.content || '').replace(/\r\n/g, '\n');
    if (content.length > CHAT_DRAFT_MAX_LENGTH) return res.status(400).json({ message: `Draft must be ${CHAT_DRAFT_MAX_LENGTH} characters or fewer` });
    const expectedVersion = req.body.expectedVersion == null ? null : Number(req.body.expectedVersion);
    if (expectedVersion !== null && (!Number.isInteger(expectedVersion) || expectedVersion < 1)) return res.status(400).json({ message: 'Invalid draft version' });
    if (!content.trim()) {
      const existing = await ChatDraft.findOne({ owner: req.user._id, conversation: conversation._id }).select('version').lean().maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
      if (!existing) return res.json({ draft: null });
      if (expectedVersion !== existing.version) return res.status(409).json({ message: 'Draft changed on another device', currentVersion: existing.version });
      const result = await ChatDraft.deleteOne({ owner: req.user._id, conversation: conversation._id, version: existing.version }).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
      if (result.deletedCount !== 1) return res.status(409).json({ message: 'Draft changed on another device' });
      return res.json({ draft: null });
    }
    const existing = await ChatDraft.findOne({ owner: req.user._id, conversation: conversation._id }).select('version').lean().maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
    if (existing && expectedVersion !== existing.version) return res.status(409).json({ message: 'Draft changed on another device', currentVersion: existing.version });
    if (!existing && expectedVersion !== null) return res.status(409).json({ message: 'Draft changed on another device' });
    let draft;
    if (existing) {
      draft = await ChatDraft.findOneAndUpdate(
        { owner: req.user._id, conversation: conversation._id, version: existing.version },
        { $set: { encryptedContent: encrypt(content), replyTo: null }, $inc: { version: 1 } },
        { returnDocument: 'after' }
      ).select('+encryptedContent').maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
      if (!draft) return res.status(409).json({ message: 'Draft changed on another device' });
    } else {
      try { draft = await ChatDraft.create({ owner: req.user._id, conversation: conversation._id, encryptedContent: encrypt(content), version: 1 }); }
      catch (error) { if (error.code === 11000) return res.status(409).json({ message: 'Draft changed on another device' }); throw error; }
    }
    return res.json({ draft: { conversationId: conversation._id, content, version: draft.version, updatedAt: draft.updatedAt } });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    return sendServerError(res, error);
  }
};

exports.createScheduledMessage = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('chatOrganization')) return res.status(404).json({ message: 'Scheduled messages are unavailable' });
    const contentValidation = validateTextMessageContent(req.body.content);
    if (contentValidation.error) return res.status(400).json({ message: contentValidation.error });
    let clientMessageId;
    try { clientMessageId = normalizeClientMessageId(req.body.clientMessageId || req.get('Idempotency-Key')); }
    catch (error) { return res.status(error.statusCode || 400).json({ message: error.message }); }
    const scheduledAt = new Date(req.body.scheduledAt);
    const now = Date.now();
    if (!Number.isFinite(scheduledAt.getTime()) || scheduledAt.getTime() < now + CHAT_SCHEDULE_MIN_LEAD_MS || scheduledAt.getTime() > now + CHAT_SCHEDULE_MAX_AHEAD_MS) {
      return res.status(400).json({ message: 'Scheduled time must be within the allowed future window' });
    }
    const conversation = await resolveDirectDraftConversation(req.user._id, req.body.receiverId);
    await requireActiveConversationMember({ conversationId: conversation._id, userId: req.user._id });
    let scheduled;
    try {
      scheduled = await ScheduledChatMessage.create({
        sender: req.user._id, receiver: req.body.receiverId, conversation: conversation._id,
        encryptedContent: encrypt(contentValidation.value), clientMessageId, scheduledAt,
        nextAttemptAt: scheduledAt, silent: req.body.silent === true,
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      scheduled = await ScheduledChatMessage.findOne({ sender: req.user._id, conversation: conversation._id, clientMessageId }).select('+encryptedContent').lean();
      if (!scheduled || decrypt(scheduled.encryptedContent) !== contentValidation.value || scheduled.scheduledAt.getTime() !== scheduledAt.getTime() || scheduled.silent !== (req.body.silent === true)) {
        return res.status(409).json({ message: 'Scheduled message ID was already used' });
      }
    }
    return res.status(201).json({ scheduled: { _id: scheduled._id, conversation: scheduled.conversation, receiver: scheduled.receiver, content: contentValidation.value, scheduledAt: scheduled.scheduledAt, silent: scheduled.silent, status: scheduled.status, clientMessageId: scheduled.clientMessageId } });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    return sendServerError(res, error);
  }
};

exports.listScheduledMessages = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('chatOrganization')) return res.status(404).json({ message: 'Scheduled messages are unavailable' });
    const filter = { sender: req.user._id, status: { $in: ['pending', 'processing', 'failed'] } };
    if (req.query.receiverId) {
      if (!mongoose.isValidObjectId(req.query.receiverId)) return res.status(400).json({ message: 'Invalid receiver' });
      filter.receiver = req.query.receiverId;
    }
    const scheduled = await ScheduledChatMessage.find(filter).select('+encryptedContent').sort({ scheduledAt: 1, _id: 1 }).limit(100).lean().maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
    return res.json({ scheduled: scheduled.map(item => ({ _id: item._id, conversation: item.conversation, receiver: item.receiver, content: decrypt(item.encryptedContent), scheduledAt: item.scheduledAt, silent: item.silent, status: item.status, clientMessageId: item.clientMessageId })) });
  } catch (error) { return sendServerError(res, error); }
};

exports.cancelScheduledMessage = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('chatOrganization')) return res.status(404).json({ message: 'Scheduled messages are unavailable' });
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid scheduled message' });
    const canceled = await ScheduledChatMessage.findOneAndUpdate(
      { _id: req.params.id, sender: req.user._id, status: { $in: ['pending', 'failed'] } },
      { $set: { status: 'canceled', canceledAt: new Date(), lockedAt: null } },
      { returnDocument: 'after' }
    ).select('_id status canceledAt').lean().maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
    if (!canceled) return res.status(409).json({ message: 'Scheduled message is already dispatching or unavailable' });
    return res.json({ scheduled: canceled });
  } catch (error) { return sendServerError(res, error); }
};

exports.sendSavedMessage = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('chatOrganization')) return res.status(404).json({ message: 'Saved Messages is unavailable' });
    const result = await sendSavedTextCommand({
      userId: req.user._id, content: req.body.content,
      clientMessageId: req.body.clientMessageId || req.get('Idempotency-Key'),
      senderDeviceId: req.get('X-Chat-Device-ID') ? hashDeviceId(req.get('X-Chat-Device-ID')) : null,
    });
    return res.status(result.idempotentReplay ? 200 : 201).json({ message: result.message, idempotentReplay: result.idempotentReplay });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message, code: error.code });
    return sendServerError(res, error);
  }
};

exports.forwardToSavedMessages = async (req, res) => {
  if (!isChatPhase2FeatureEnabled('chatOrganization') || !isChatPhase2FeatureEnabled('messageLifecycle')) {
    return res.status(404).json({ message: 'Forwarding to Saved Messages is unavailable' });
  }
  if (!isOrderedChatEnabled()) return res.status(503).json({ message: 'Ordered messaging is required for Saved Messages forwarding' });
  try {
    const { messageId, clientMessageId, content, receiverId } = req.body || {};
    if (!mongoose.isObjectIdOrHexString(messageId) || content != null || receiverId != null) {
      return res.status(400).json({ message: 'A source message ID is required, without content or a recipient' });
    }
    const result = await sendSavedTextCommand({
      userId: req.user._id, sourceMessageId: messageId, clientMessageId: clientMessageId || req.get('Idempotency-Key'),
      senderDeviceId: req.get('X-Chat-Device-ID') ? hashDeviceId(req.get('X-Chat-Device-ID')) : null,
    });
    res.set('Cache-Control', 'private, no-store');
    return res.status(result.idempotentReplay ? 200 : 201).json(result);
  } catch (error) {
    return sendServerError(res, error);
  }
};

const mediaAssetFields = '_id kind status mimeType originalName byteSize width height durationMs readyAt';

const getSavedMessagesCore = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('chatOrganization')) return res.status(404).json({ message: 'Saved Messages is unavailable' });
    const limit = parseBoundedLimit(req.query.limit, MESSAGE_LIST_DEFAULT_LIMIT, MESSAGE_LIST_MAX_LIMIT);
    const decodedCursor = req.query.cursor ? decodeCursor(req.query.cursor) : null;
    if (req.query.cursor && !decodedCursor) return res.status(400).json({ message: 'Invalid message cursor' });
    const conversation = await ensureSavedConversation({ userId: req.user._id });
    await requireActiveConversationMember({ conversationId: conversation._id, userId: req.user._id });
    const baseFilter = { conversation: conversation._id, sender: req.user._id, deletedBy: { $ne: req.user._id },
      $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] };
    const cursorFilter = buildDescendingCursorFilter(decodedCursor);
    const rows = await Message.find(cursorFilter ? { $and: [baseFilter, cursorFilter] } : baseFilter)
      .populate('sender', 'name username fullName profileImage')
      .populate({ path: 'mediaAsset', select: mediaAssetFields, match: { conversation: conversation._id, owner: req.user._id, status: 'ready' } })
      .sort({ createdAt: -1, _id: -1 }).limit(limit + 1).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
    const { pageItems, hasMore, nextCursor } = extractNextCursor(rows, limit);
    const messages = pageItems.reverse().map(message => ({
      _id: message._id, conversation: message.conversation, sequence: message.sequence, clientMessageId: message.clientMessageId,
      sender: message.sender, receiver: null, type: message.type, content: message.encrypted ? decrypt(message.content) : message.content,
      ...(message.mediaAsset && !message.deletedForEveryone ? {
        caption: message.caption ? decrypt(message.caption) : null, mediaAsset: message.mediaAsset,
        mediaGroupId: message.mediaGroupId, fileName: message.fileName, fileSize: message.fileSize, mimeType: message.mimeType,
      } : {}),
      version: message.version, editedAt: message.editedAt, deletedForEveryone: message.deletedForEveryone,
      ...(!message.deletedForEveryone && message.forwardedFrom ? {
        forwardedFrom: message.forwardedFrom, forwardedFromSender: message.forwardedFromSender,
        forwardedAt: message.forwardedAt, forwardChainDepth: message.forwardChainDepth,
      } : {}),
      spoiler: Boolean(message.spoiler),
      delivered: true, read: true, createdAt: message.createdAt, updatedAt: message.updatedAt,
    }));
    res.set('Cache-Control', 'private, no-store');
    return res.json({ conversation: { _id: conversation._id, type: conversation.type, title: conversation.title }, messages, pagination: { mode: 'cursor', limit, hasMore, nextCursor } });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    return sendServerError(res, error);
  }
};
exports.getSavedMessages = instrumentHistoryController(getSavedMessagesCore);

const loadNormalizedUnreadCounts = async ({ conversations, userId }) => {
  const conversationIds = [...new Set(conversations
    .map(item => item.lastMessage?.conversation)
    .filter(id => mongoose.isValidObjectId(id))
    .map(String))]
    .map(id => new mongoose.Types.ObjectId(id));
  if (!conversationIds.length) return new Map();
  const rows = await Message.aggregate([
    { $match: {
      conversation: { $in: conversationIds },
      sequence: { $type: 'number' },
      sender: { $ne: userId },
      deletedForEveryone: { $ne: true },
      deletedBy: { $ne: userId },
    } },
    { $lookup: {
      from: ReadCursor.collection.name,
      let: { conversationId: '$conversation' },
      pipeline: [
        { $match: { $expr: { $and: [
          { $eq: ['$conversation', '$$conversationId'] },
          { $eq: ['$user', userId] },
          { $eq: ['$topicKey', ''] },
        ] } } },
        { $project: { _id: 0, readSequence: 1 } },
        { $limit: 1 },
      ],
      as: 'readCursor',
    } },
    { $set: { readSequence: { $ifNull: [{ $first: '$readCursor.readSequence' }, 0] } } },
    { $match: { $expr: { $gt: ['$sequence', '$readSequence'] } } },
    { $group: { _id: '$conversation', count: { $sum: 1 } } },
  ]).option({ maxTimeMS: MESSAGE_QUERY_MAX_TIME_MS });
  const counts = new Map(rows.map(row => [String(row._id), row.count]));
  conversationIds.forEach(id => { if (!counts.has(String(id))) counts.set(String(id), 0); });
  return counts;
};

const isDirectReplyForMessage = (message, reply) => {
  if (!message || !reply || reply.group) return false;

  const messageSenderId = message.sender?._id || message.sender;
  const messageReceiverId = message.receiver?._id || message.receiver;
  const replySenderId = reply.sender?._id || reply.sender;
  const replyReceiverId = reply.receiver?._id || reply.receiver;

  return (
    isSameId(messageSenderId, replySenderId) &&
    isSameId(messageReceiverId, replyReceiverId)
  ) || (
    isSameId(messageSenderId, replyReceiverId) &&
    isSameId(messageReceiverId, replySenderId)
  );
};

// Send message
exports.sendMessage = async (req, res) => {
  let orderedClientMessageId;
  try {
    const { receiverId, content, clientMessageId } = req.body;

    if (!receiverId) {
      return res.status(400).json({ message: 'Receiver is required' });
    }

    const contentValidation = validateTextMessageContent(content);
    if (contentValidation.error) {
      return res.status(400).json({ message: contentValidation.error });
    }
    const messageContent = contentValidation.value;

    if (!mongoose.Types.ObjectId.isValid(receiverId)) {
      return res.status(400).json({ message: 'Invalid receiver ID format' });
    }

    if (receiverId === req.user._id.toString()) {
      return res.status(400).json({ message: 'Cannot send message to yourself' });
    }

    if (isOrderedChatEnabled()) orderedClientMessageId = normalizeClientMessageId(clientMessageId || req.get('Idempotency-Key'));

    const receiver = await User.findById(receiverId)
      .select('blockedUsers email username emailNotifications oauthProviders.telegram.id')
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS)
      .lean();
    if (!receiver) {
      return res.status(404).json({ message: 'Receiver not found' });
    }

    // Check if sender is blocked by receiver
    if (idListHas(receiver.blockedUsers, req.user._id)) {
      return res.status(403).json({ message: 'You cannot send messages to this user' });
    }

    // Check if receiver is blocked by sender
    const sender = await User.findById(req.user._id)
      .select('blockedUsers')
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS)
      .lean();
    if (idListHas(sender?.blockedUsers, receiverId)) {
      return res.status(403).json({ message: 'You have blocked this user' });
    }

    let message;
    let idempotentReplay = false;
    if (orderedClientMessageId) {
      const result = await sendDirectTextCommand({
        senderId: req.user._id,
        receiverId,
        content: messageContent,
        clientMessageId: orderedClientMessageId,
        senderDeviceId: req.get('X-Chat-Device-ID') ? hashDeviceId(req.get('X-Chat-Device-ID')) : null,
      });
      idempotentReplay = result.idempotentReplay;
      message = await Message.findById(result.message._id);
      if (!message) throw new Error('Ordered message was not found after commit');
    } else {
      message = await Message.create({
        sender: req.user._id,
        receiver: receiverId,
        content: encrypt(messageContent),
        encrypted: true
      });
    }

    await message.populate('sender', 'username profileImage');
    await message.populate('receiver', 'username profileImage');
    if (idempotentReplay) {
      return res.status(200).json({ success: true, idempotentReplay: true, message: 'Message sent successfully', data: message });
    }

    // Create notification
    await Notification.create({
      recipient: receiverId,
      sender: req.user._id,
      type: 'message',
      message: `${req.user.username} sent you a message`
    });

    if (shouldSendNewMessageEmail(receiver)) {
      sendAccountMessage({
        user: receiver,
        emailJobType: 'new-message',
        emailPayload: {
          username: receiver.username,
          senderName: req.user.username,
          messagePreview: messageContent,
          chatUrl: '/chat',
        },
        emailJobOptions: { jobId: `new-message:${message._id}` },
        telegramText: `${req.user.username} sent you a new message on Lekhon. Open Lekhon Chat to read and reply.`,
        telegramErrorContext: 'Telegram new message notification',
      }).catch((error) => {
        logMessageError('Failed to send new message update:', error);
      });
    }

    res.status(201).json({ success: true, message: 'Message sent successfully', data: message });
  } catch (error) {
    const retry = orderedClientMessageId && orderedTextSendRetry(error);
    if (retry) {
      console.warn('[messageController] ordered direct text send unconfirmed');
      return res.status(503).json(retry);
    }
    return sendServerError(res, error);
  }
};

// Get conversations
exports.getConversations = async (req, res) => {
  try {
    if (!req.user || !req.user._id) {
      return res.status(401).json({ message: 'User not authenticated' });
    }
    const limit = parseBoundedLimit(
      req.query.limit,
      CONVERSATION_LIST_DEFAULT_LIMIT,
      CONVERSATION_LIST_MAX_LIMIT
    );
    const decodedCursor = req.query.cursor ? decodeCursor(req.query.cursor) : null;
    if (req.query.cursor && !decodedCursor) return res.status(400).json({ message: 'Invalid conversation cursor' });
    const conversationCursorFilter = buildDescendingCursorFilter(
      decodedCursor, 'lastMessage.createdAt', 'lastMessage._id'
    );

    const aggregatedMessages = await Message.aggregate([
      {
        $match: {
          $or: [
            { sender: req.user._id },
            { receiver: req.user._id }
          ],
          deletedBy: { $ne: req.user._id }
        }
      },
      {
        $sort: { createdAt: -1 }
      },
      {
        $group: {
          _id: {
            $cond: [
              { $eq: ['$sender', req.user._id] },
              '$receiver',
              '$sender'
            ]
          },
          lastMessage: { $first: '$$ROOT' },
          unreadCount: {
            $sum: {
              $cond: [
                { $and: [{ $eq: ['$receiver', req.user._id] }, { $eq: ['$read', false] }] },
                1,
                0
              ]
            }
          }
        }
      },
      ...(conversationCursorFilter ? [{ $match: conversationCursorFilter }] : []),
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'user'
        }
      },
      {
        $unwind: '$user'
      },
      {
        $project: {
          user: {
            _id: 1,
            name: 1,
            username: 1,
            fullName: 1,
            profileImage: 1,
            description: 1
          },
          lastMessage: 1,
          unreadCount: 1
        }
      },
      {
        $sort: { 'lastMessage.createdAt': -1, 'lastMessage._id': -1 }
      },
      {
        $limit: limit + 1
      }
    ]).option({ maxTimeMS: MESSAGE_QUERY_MAX_TIME_MS });

    const conversationCursorPage = extractNextCursor(
      aggregatedMessages.map(item => ({ _id: item.lastMessage._id, createdAt: item.lastMessage.createdAt })),
      limit
    );
    const messages = aggregatedMessages.slice(0, limit);

    const normalizedUnreadCounts = await loadNormalizedUnreadCounts({ conversations: messages, userId: req.user._id });
    messages.forEach(conversation => {
      const conversationId = conversation.lastMessage?.conversation;
      if (conversationId && normalizedUnreadCounts.has(String(conversationId))) {
        conversation.unreadCount = normalizedUnreadCounts.get(String(conversationId));
      }
    });

    const conversationUserIds = messages
      .map((conv) => conv.user?._id)
      .filter(Boolean);
    const lastCalls = conversationUserIds.length
      ? await CallLog.aggregate([
        {
          $match: {
            deletedBy: { $ne: req.user._id },
            $or: [
              { caller: req.user._id, receiver: { $in: conversationUserIds } },
              { receiver: req.user._id, caller: { $in: conversationUserIds } }
            ]
          }
        },
        { $sort: { createdAt: -1 } },
        {
          $group: {
            _id: {
              $cond: [
                { $eq: ['$caller', req.user._id] },
                '$receiver',
                '$caller'
              ]
            },
            lastCall: { $first: '$$ROOT' }
          }
        }
      ]).option({ maxTimeMS: MESSAGE_QUERY_MAX_TIME_MS })
      : [];
    const lastCallByUser = new Map(
      lastCalls.map((entry) => [String(entry._id), entry.lastCall])
    );

    // For each conversation, check if there's a more recent call log
    const conversationsWithCalls = messages.map((conv) => {
      const lastCall = lastCallByUser.get(String(conv.user._id));

      // Compare timestamps and use the most recent
      if (lastCall && new Date(lastCall.createdAt) > new Date(conv.lastMessage.createdAt)) {
        const isOutgoing = lastCall.caller.toString() === req.user._id.toString();
        return {
          ...conv,
          lastMessage: {
            type: 'call',
            callType: lastCall.type,
            status: lastCall.status,
            duration: lastCall.duration,
            createdAt: lastCall.createdAt,
            isOutgoing: isOutgoing,
            content: lastCall.status === 'missed' ? 'Missed call' : (isOutgoing ? 'Outgoing call' : 'Incoming call')
          }
        };
      }

      return {
        ...conv,
        lastMessage: sanitizeMessageMediaForDelivery({
          ...conv.lastMessage,
          content: conv.lastMessage.encrypted ? decrypt(conv.lastMessage.content) : conv.lastMessage.content
        })
      };
    });

    res.json({
      conversations: conversationsWithCalls,
      pagination: {
        mode: 'cursor',
        limit,
        hasMore: conversationCursorPage.hasMore,
        nextCursor: conversationCursorPage.nextCursor,
      }
    });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Get messages with specific user
const getMessagesCore = async (req, res) => {
  try {
    const { userId } = req.params;
    const limit = parseBoundedLimit(req.query.limit, MESSAGE_LIST_DEFAULT_LIMIT, MESSAGE_LIST_MAX_LIMIT);

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'Invalid user ID format' });
    }

    const decodedCursor = req.query.cursor ? decodeCursor(req.query.cursor) : null;
    if (req.query.cursor && !decodedCursor) return res.status(400).json({ message: 'Invalid message cursor' });
    const baseFilter = {
      $or: [
        { sender: req.user._id, receiver: userId },
        { sender: userId, receiver: req.user._id }
      ],
      $and: [{ $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] }],
      deletedBy: { $ne: req.user._id }
    };
    const cursorFilter = buildDescendingCursorFilter(decodedCursor);

    const messages = await Message.find(cursorFilter ? { $and: [baseFilter, cursorFilter] } : baseFilter)
      .select('+botReplyMarkupEncrypted')
      .populate('sender', 'name username fullName profileImage')
      .populate('receiver', 'name username fullName profileImage')
      .populate('mediaAsset', 'kind status mimeType originalName byteSize width height durationMs readyAt')
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);

    const { pageItems, hasMore, nextCursor } = extractNextCursor(messages, limit);

    const decryptedMessages = pageItems.reverse().map(msg => ({
      _id: msg._id,
      conversation: msg.conversation,
      sequence: msg.sequence,
      clientMessageId: msg.clientMessageId,
      version: msg.version,
      editedAt: msg.editedAt,
      forwardedFrom: msg.forwardedFrom,
      forwardedFromSender: msg.forwardedFromSender,
      forwardedAt: msg.forwardedAt,
      forwardChainDepth: msg.forwardChainDepth,
      sender: msg.sender,
      viaBot: msg.viaBot || null,
      viaBotAuthor: msg.viaBot ? msg.viaBotAuthor : null,
      inlineResultId: msg.inlineResultId || null,
      botReplyMarkup: replyMarkupForDelivery(
        msg.botReplyMarkupEncrypted
      ),
      receiver: msg.receiver,
      content: msg.encrypted ? decrypt(msg.content) : msg.content,
      type: msg.type,
      richPayload: richPayloadForDelivery(msg),
      linkPreview: linkPreviewForDelivery(msg),
      silent: Boolean(msg.silent),
      spoiler: Boolean(msg.spoiler),
      richPayloadVersion: msg.richPayloadVersion,
      pollClosedAt: msg.pollClosedAt || null,
      liveLocationExpiresAt: msg.liveLocationExpiresAt,
      liveLocationStoppedAt: msg.liveLocationStoppedAt,
      mediaAsset: msg.deletedForEveryone ? null : msg.mediaAsset,
      viewOnce: Boolean(msg.viewOnce),
      allowDownload: msg.allowDownload !== false,
      mediaGroupId: msg.mediaGroupId,
      voiceUrl: '',
      voiceDuration: msg.voiceDuration,
      fileUrl: '',
      fileName: msg.fileName,
      fileSize: msg.fileSize,
      mimeType: msg.mimeType,
      caption: msg.encrypted && msg.caption ? decrypt(msg.caption) : msg.caption,
      deletedForEveryone: msg.deletedForEveryone,
      delivered: msg.delivered,
      read: msg.read,
      readAt: msg.readAt,
      reactions: msg.reactions,
      replyTo: msg.replyTo,
      mentionedUsers: msg.mentionedUsers || [],
      quotedSelection: quotedSelectionForDelivery(msg.quotedSelection),
      createdAt: msg.createdAt,
      updatedAt: msg.updatedAt
    }));

    // Populate replyTo messages
    await Message.populate(decryptedMessages, {
      path: 'replyTo',
      select: 'content sender receiver group createdAt type fileUrl caption encrypted',
      populate: { path: 'sender', select: 'name username fullName' }
    });

    // Decrypt replyTo content if exists
    decryptedMessages.forEach(msg => {
      if (msg.replyTo && msg.replyTo.content) {
        if (!isDirectReplyForMessage(msg, msg.replyTo)) {
          msg.replyTo = null;
          return;
        }
        msg.replyTo.content = msg.replyTo.encrypted ? decrypt(msg.replyTo.content) : msg.replyTo.content;
        msg.replyTo = sanitizeMessageMediaForDelivery(msg.replyTo);
      }
    });

    if (isChatPhase2FeatureEnabled('richMessages')) await hydratePollStates({ deliveredMessages: decryptedMessages, storedMessages: pageItems, userId: req.user._id });
    if (isChatPhase2FeatureEnabled('retentionControls')) await hydrateViewOnceStates({ deliveredMessages: decryptedMessages, userId: req.user._id });

    res.json({
      messages: decryptedMessages,
      pagination: {
        mode: 'cursor',
        limit,
        hasMore,
        nextCursor,
      }
    });
  } catch (error) {
    return sendServerError(res, error);
  }
};
exports.getMessages = instrumentHistoryController(getMessagesCore);

// Forward a server-authoritative source message to direct recipients.
exports.sendRichMessage = async (req, res) => {
  if (!isChatPhase2FeatureEnabled('richMessages')) return res.status(404).json({ message: 'Rich messages are unavailable' });
  if (!isOrderedChatEnabled()) return res.status(503).json({ message: 'Ordered messaging is required for rich messages' });
  try {
    const { receiverId, type, payload, clientMessageId } = req.body || {};
    const result = await sendDirectRichCommand({
      senderId: req.user._id,
      receiverId,
      type,
      payload,
      clientMessageId: clientMessageId || req.get('Idempotency-Key'),
      delivered: false,
    });
    const sender = await User.findById(req.user._id).select('username name fullName profileImage').lean();
    const responseMessage = { ...result.message, sender: sender || req.user._id };
    if (!result.idempotentReplay) {
      const io = req.app.get('io');
      if (io) io.to(`user:${receiverId}`).emit('message:receive', responseMessage);
    }
    res.set('Cache-Control', 'private, no-store');
    return res.status(result.idempotentReplay ? 200 : 201).json({ success: true, idempotentReplay: result.idempotentReplay, message: responseMessage });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message, code: error.code });
    return sendServerError(res, error);
  }
};

const sendMediaMessages = (type, forwardCopy = false) => async (req, res) => {
  const saved = type === 'saved';
  if (forwardCopy && !isMediaForwardTargetEnabled(type)) return res.status(404).json({ message: 'Attachment forwarding is unavailable' });
  if (saved ? !isSavedMediaEnabled() : (!isChatPhase2FeatureEnabled('richMessages') || !isChatPhase2FeatureEnabled('mediaPipeline'))) return res.status(404).json({ message: 'Secure media messages are unavailable' });
  if (!isOrderedChatEnabled()) return res.status(503).json({ message: 'Ordered messaging is required for media messages' });
  try {
    const { receiverId, assetIds, clientMessageId, caption, viewOnce, allowDownload } = req.body || {};
    if (saved && (receiverId != null || req.body?.conversationId != null || viewOnce === true || allowDownload === false)) {
      return res.status(400).json({ message: 'Saved media does not accept a recipient, conversation ID or restricted delivery' });
    }
    if (saved && caption != null && typeof caption !== 'string') return res.status(400).json({ message: 'Invalid media caption' });
    if (forwardCopy && (caption != null || req.body?.conversationId != null || viewOnce != null || allowDownload != null)) {
      return res.status(400).json({ message: 'Forwarded attachments do not accept overrides to the source or delivery' });
    }
    const target = forwardCopy ? readMediaForwardTarget(req.body, type) : { receiverId };
    const args = { assetIds, clientMessageId: clientMessageId || req.get('Idempotency-Key'), caption };
    const retentionControlsEnabled = isChatPhase2FeatureEnabled('retentionControls');
    const result = type === 'group' || type === 'topic'
      ? await sendGroupForwardedMediaCommand({ ...args, ...target, senderId: req.user._id })
      : saved
      ? await sendSavedMediaCommand({ ...args, userId: req.user._id, forwardCopy })
      : await sendDirectMediaCommand({ ...args, senderId: req.user._id, receiverId, forwardCopy, viewOnce: viewOnce === true && retentionControlsEnabled, allowDownload: retentionControlsEnabled ? allowDownload !== false : true });
    const [sender, assets] = await Promise.all([
      User.findById(req.user._id).select('username name fullName profileImage').lean(),
      ChatMediaAsset.find({ _id: { $in: result.messages.map(message => message.mediaAsset) }, status: 'ready' }).select(mediaAssetFields).lean(),
    ]);
    const assetsById = new Map(assets.map(asset => [String(asset._id), asset]));
    const messages = result.messages.map(message => ({ ...message, sender: sender || req.user._id, mediaAsset: assetsById.get(String(message.mediaAsset)) || null }));
    if (type === 'direct') {
      const io = req.app.get('io');
      messages.filter(message => !message.idempotentReplay).forEach(message => io?.to(`user:${message.receiver}`).emit('message:receive', message));
    }
    res.set('Cache-Control', 'private, no-store');
    return res.status(messages.some(message => !message.idempotentReplay) ? 201 : 200).json({ success: true, mediaGroupId: result.mediaGroupId, messages });
  } catch (error) {
    if ((type === 'group' || type === 'topic') && error.retryAfterSeconds) return sendServerError(res, error);
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message, code: error.code });
    return sendServerError(res, error);
  }
};
exports.sendMediaMessages = sendMediaMessages('direct');
exports.sendSavedMediaMessages = sendMediaMessages('saved');
exports.sendSavedForwardedMedia = sendMediaMessages('saved', true);
exports.sendDirectForwardedMedia = sendMediaMessages('direct', true);
exports.sendGroupForwardedMedia = sendMediaMessages('group', true);
exports.sendTopicForwardedMedia = sendMediaMessages('topic', true);

exports.getPollState = async (req, res) => {
  if (!isChatPhase2FeatureEnabled('richMessages')) return res.status(404).json({ message: 'Polls are unavailable' });
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid poll ID' });
    const message = await Message.findOne({ _id: req.params.id, type: 'poll', deletedForEveryone: { $ne: true } })
      .select(`_id conversation type richPayload encrypted version pollClosedAt ${TOPIC_ACTION_FIELDS}`).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
    if (!message?.conversation) return res.status(404).json({ message: 'Poll not found' });
    await requireRichMessageAccess(message, req.user._id);
    const state = await aggregatePollState({ message, userId: req.user._id });
    res.set('Cache-Control', 'private, no-store');
    return res.json({ success: true, state });
  } catch (error) {
    if (error.statusCode === 403) return res.status(404).json({ message: 'Poll not found' });
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    return sendServerError(res, error);
  }
};

exports.votePoll = async (req, res) => {
  if (!isChatPhase2FeatureEnabled('richMessages')) return res.status(404).json({ message: 'Polls are unavailable' });
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid poll ID' });
    const requested = Array.isArray(req.body?.optionIndexes) ? req.body.optionIndexes.map(Number) : [];
    if (!requested.length || requested.length > 10 || requested.some(index => !Number.isInteger(index)) || new Set(requested).size !== requested.length) return res.status(400).json({ message: 'Invalid poll selection' });
    const result = await runTransactionWithRetry(async session => {
      const message = await Message.findOne({ _id: req.params.id, type: 'poll', deletedForEveryone: { $ne: true } })
        .select(`_id conversation sender receiver group botSender type richPayload encrypted version pollClosedAt ${TOPIC_ACTION_FIELDS}`).session(session);
      if (!message?.conversation) { const error = new Error('Poll not found'); error.statusCode = 404; throw error; }
      const topicScope = await requireRichMessageAccess(message, req.user._id, session);
      if (message.pollClosedAt) { const error = new Error('Poll is closed'); error.statusCode = 409; throw error; }
      const poll = readPollPayload(message);
      const optionIndexes = [...requested].sort((left, right) => left - right);
      if (optionIndexes.some(index => index < 0 || index >= poll.options.length)) { const error = new Error('Invalid poll selection'); error.statusCode = 400; throw error; }
      if ((!poll.multipleChoice || poll.quiz) && optionIndexes.length !== 1) { const error = new Error('Choose exactly one option'); error.statusCode = 400; throw error; }
      const vote = await MessagePollVote.findOneAndUpdate(
        { message: message._id, user: req.user._id },
        { $set: { conversation: message.conversation, optionIndexes }, $inc: { version: 1 } },
        { upsert: true, returnDocument: 'after', runValidators: true, session, setDefaultsOnInsert: true }
      );
      const updated = await Message.findByIdAndUpdate(message._id, { $inc: { version: 1 } }, { returnDocument: 'after', session })
        .select(`_id conversation sender receiver group botSender type richPayload encrypted version pollClosedAt ${TOPIC_ACTION_FIELDS}`);
      const memberIds = await recordRichMutation({ message: updated, eventType: 'message.poll_updated', topicScope, session });
      await projectBotPollVoteInTransaction({
        message: updated,
        vote,
        userId: req.user._id,
        session,
      });
      return { state: await aggregatePollState({ message: updated, userId: req.user._id, session }), memberIds, topicScope };
    });
    const publicState = { ...result.state, myOptionIndexes: [] };
    delete publicState.correctOptionIndex;
    delete publicState.explanation;
    const io = req.app.get('io');
    if (result.topicScope) await emitTopicUpdate(io, result.topicScope, 'message:poll-updated', publicState);
    else result.memberIds.forEach(memberId => io?.to(`user:${memberId}`).emit('message:poll-updated', publicState));
    res.set('Cache-Control', 'private, no-store');
    return res.json({ success: true, state: result.state });
  } catch (error) {
    if (error.statusCode === 403) return res.status(404).json({ message: 'Poll not found' });
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    return sendServerError(res, error);
  }
};

exports.updateLiveLocation = async (req, res) => {
  if (!isChatPhase2FeatureEnabled('richMessages')) return res.status(404).json({ message: 'Live location is unavailable' });
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid location message ID' });
    const expectedVersion = Number(req.body?.expectedVersion);
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) return res.status(400).json({ message: 'A valid expectedVersion is required' });
    const result = await runTransactionWithRetry(async session => {
      const current = await Message.findOne({ _id: req.params.id, sender: req.user._id, type: 'location', deletedForEveryone: { $ne: true } })
        .select(`_id conversation sender receiver group type richPayload encrypted richPayloadVersion version liveLocationExpiresAt liveLocationStoppedAt ${TOPIC_ACTION_FIELDS}`).session(session);
      if (!current?.conversation) { const error = new Error('Live location not found'); error.statusCode = 404; throw error; }
      const topicScope = await requireRichMessageAccess(current, req.user._id, session);
      const original = JSON.parse(current.encrypted ? decrypt(current.richPayload) : current.richPayload);
      if (!original.livePeriodSeconds || !current.liveLocationExpiresAt || current.liveLocationStoppedAt || current.liveLocationExpiresAt <= new Date()) { const error = new Error('Live location sharing has ended'); error.statusCode = 409; throw error; }
      const validation = validateRichMessage('location', { ...req.body?.location, livePeriodSeconds: original.livePeriodSeconds, label: req.body?.location?.label ?? original.label });
      if (validation.error) { const error = new Error(validation.error); error.statusCode = 400; throw error; }
      const updated = await Message.findOneAndUpdate(
        { _id: current._id, sender: req.user._id, type: 'location', version: expectedVersion, liveLocationStoppedAt: null, liveLocationExpiresAt: { $gt: new Date() } },
        { $set: { richPayload: encrypt(JSON.stringify(validation.value)), encrypted: true }, $inc: { version: 1, richPayloadVersion: 1 } },
        { returnDocument: 'after', session }
      ).select('_id conversation sender receiver group type richPayload encrypted richPayloadVersion version liveLocationExpiresAt liveLocationStoppedAt updatedAt');
      if (!updated) { const error = new Error('Location changed on another device or sharing ended'); error.statusCode = 409; throw error; }
      const memberIds = await recordRichMutation({ message: updated, eventType: 'message.live_location_updated', topicScope, session });
      return { message: updated, memberIds, topicScope };
    });
    const payload = { _id: result.message._id, version: result.message.version, richPayloadVersion: result.message.richPayloadVersion, richPayload: richPayloadForDelivery(result.message), liveLocationExpiresAt: result.message.liveLocationExpiresAt, liveLocationStoppedAt: result.message.liveLocationStoppedAt, updatedAt: result.message.updatedAt };
    const io = req.app.get('io');
    if (result.topicScope) await emitTopicUpdate(io, result.topicScope, 'message:live-location', payload);
    else result.memberIds.forEach(memberId => io?.to(`user:${memberId}`).emit('message:live-location', payload));
    return res.json({ success: true, message: payload });
  } catch (error) {
    if (error.statusCode === 403) return res.status(404).json({ message: 'Live location not found' });
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    return sendServerError(res, error);
  }
};

exports.stopLiveLocation = async (req, res) => {
  if (!isChatPhase2FeatureEnabled('richMessages')) return res.status(404).json({ message: 'Live location is unavailable' });
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid location message ID' });
    const expectedVersion = Number(req.body?.expectedVersion);
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) return res.status(400).json({ message: 'A valid expectedVersion is required' });
    const stoppedAt = new Date();
    const result = await runTransactionWithRetry(async session => {
      const current = await Message.findOne({ _id: req.params.id, sender: req.user._id, type: 'location', version: expectedVersion, liveLocationStoppedAt: null })
        .select(`_id conversation sender receiver group type richPayload encrypted richPayloadVersion version liveLocationExpiresAt ${TOPIC_ACTION_FIELDS}`).session(session);
      if (!current?.conversation) { const error = new Error('Live location not found or already stopped'); error.statusCode = 409; throw error; }
      const topicScope = await requireRichMessageAccess(current, req.user._id, session);
      if (!current.liveLocationExpiresAt || current.liveLocationExpiresAt <= stoppedAt) { const error = new Error('Live location sharing has ended'); error.statusCode = 409; throw error; }
      const updated = await Message.findOneAndUpdate({ _id: current._id, version: expectedVersion, liveLocationStoppedAt: null }, { $set: { liveLocationStoppedAt: stoppedAt }, $inc: { version: 1 } }, { returnDocument: 'after', session })
        .select('_id conversation sender receiver group type richPayload encrypted richPayloadVersion version liveLocationExpiresAt liveLocationStoppedAt updatedAt');
      if (!updated) { const error = new Error('Location changed on another device'); error.statusCode = 409; throw error; }
      const memberIds = await recordRichMutation({ message: updated, eventType: 'message.live_location_stopped', topicScope, session });
      return { message: updated, memberIds, topicScope };
    });
    const payload = { _id: result.message._id, version: result.message.version, richPayloadVersion: result.message.richPayloadVersion, richPayload: richPayloadForDelivery(result.message), liveLocationExpiresAt: result.message.liveLocationExpiresAt, liveLocationStoppedAt: result.message.liveLocationStoppedAt, updatedAt: result.message.updatedAt };
    const io = req.app.get('io');
    if (result.topicScope) await emitTopicUpdate(io, result.topicScope, 'message:live-location', payload);
    else result.memberIds.forEach(memberId => io?.to(`user:${memberId}`).emit('message:live-location', payload));
    return res.json({ success: true, message: payload });
  } catch (error) {
    if (error.statusCode === 403) return res.status(404).json({ message: 'Live location not found' });
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    return sendServerError(res, error);
  }
};

exports.forwardMessages = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('messageLifecycle')) return res.status(404).json({ message: 'Message forwarding is not available' });
    if (!mongoose.Types.ObjectId.isValid(req.body?.messageId)) return res.status(400).json({ message: 'Invalid source message' });
    const targets = Array.isArray(req.body?.targets) ? req.body.targets : [];
    if (targets.length < 1 || targets.length > 20) return res.status(400).json({ message: 'Select between 1 and 20 recipients' });
    const seenRecipients = new Set();
    for (const target of targets) {
      const receiverId = String(target?.receiverId || '');
      const clientMessageId = String(target?.clientMessageId || '');
      if (!mongoose.Types.ObjectId.isValid(receiverId) || receiverId === String(req.user._id) || seenRecipients.has(receiverId)) return res.status(400).json({ message: 'Invalid or duplicate recipient' });
      if (!clientMessageId || clientMessageId.length > 160 || !/^[A-Za-z0-9:._-]+$/.test(clientMessageId)) return res.status(400).json({ message: 'Invalid client message ID' });
      seenRecipients.add(receiverId);
    }

    const { source, author: originSenderId, legacyDeadline } = await loadForwardableTextSource({ sourceMessageId: req.body.messageId, userId: req.user._id });
    const content = source.encrypted ? decrypt(source.content) : source.content;
    const originMessageId = source.forwardedFrom || source._id;
    const chainDepth = Math.min(100, Number(source.forwardChainDepth || 0) + 1);
    const results = [];
    const forwardingUser = await User.findById(req.user._id).select('_id username name fullName profileImage').maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS).lean();
    const io = req.app?.get?.('io');

    for (const target of targets) {
      try {
        const result = await sendDirectTextCommand({ senderId: req.user._id, receiverId: target.receiverId, content, clientMessageId: target.clientMessageId, forwardedFrom: originMessageId, forwardedFromSender: originSenderId, forwardChainDepth: chainDepth, forwardExpiresAt: legacyDeadline, spoiler: Boolean(source.spoiler) });
        if (source.channel) {
          await recordChannelPostForward({
            sourceMessageId: source._id,
            destinationMessageId: result.message._id,
            userId: req.user._id,
          });
        }
        const payload = { ...result.message, sender: forwardingUser, forwardedFrom: originMessageId, forwardedFromSender: originSenderId, forwardedAt: result.message.forwardedAt || new Date(), forwardChainDepth: chainDepth };
        if (!result.idempotentReplay) {
          try {
            await Notification.create({ recipient: target.receiverId, sender: req.user._id, type: 'message', message: 'forwarded you a message', createdAt: new Date() });
          } catch (notificationError) {
            logMessageError('[message] Failed to create forward notification:', notificationError);
          }
          io?.to(`user:${target.receiverId}`).emit('message:receive', payload);
          io?.to(`user:${target.receiverId}`).emit('notification:message', { sender: forwardingUser });
        }
        results.push({ receiverId: target.receiverId, ok: true, message: payload, idempotentReplay: result.idempotentReplay });
      } catch (error) {
        results.push({ receiverId: target.receiverId, ok: false, error: error?.message || 'Forward failed' });
      }
    }
    const succeeded = results.filter(result => result.ok).length;
    return res.status(succeeded === results.length ? 200 : 207).json({ succeeded, failed: results.length - succeeded, results });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Edit an owned text message with compare-and-swap versioning.
exports.editMessage = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('messageLifecycle')) {
      return res.status(404).json({ message: 'Message editing is not available' });
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Invalid message ID format' });
    }
    const contentValidation = validateTextMessageContent(req.body?.content);
    if (contentValidation.error) return res.status(400).json({ message: contentValidation.error });
    const expectedVersion = Number(req.body?.expectedVersion);
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      return res.status(400).json({ message: 'A valid expectedVersion is required' });
    }

    const existing = await Message.findById(req.params.id)
      .select(`_id sender receiver group conversation type content encrypted version deletedForEveryone ${TOPIC_ACTION_FIELDS}`)
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS)
      .lean();
    if (!existing) return res.status(404).json({ message: 'Message not found' });
    const isTopicMessage = hasTopicScope(existing);
    if (isTopicMessage) await checkTopicAction(existing, req.user._id);
    if (!isSameId(existing.sender, req.user._id)) return res.status(403).json({ message: 'You can only edit your own messages' });
    if (existing.type !== 'text' || existing.deletedForEveryone) return res.status(409).json({ message: 'This message cannot be edited' });
    if (!existing.conversation) return res.status(409).json({ message: 'Message migration is required before editing' });
    if (existing.group && !isTopicMessage) {
      const isMember = await Group.exists({ _id: existing.group, members: req.user._id }).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
      if (!isMember) return res.status(403).json({ message: 'You are no longer a member of this group' });
    }

    const editedAt = new Date();
    const result = await runTransactionWithRetry(async session => {
      const topicScope = await checkTopicAction(existing, req.user._id, session);
      const next = await Message.findOneAndUpdate(
        { _id: existing._id, sender: req.user._id, type: 'text', deletedForEveryone: { $ne: true }, version: expectedVersion,
          ...(topicScope ? { deletedBy: { $ne: req.user._id }, ...unexpiredMedia() } : {}),
        },
        { $set: { content: encrypt(contentValidation.value), encrypted: true, editedAt }, $inc: { version: 1 } },
        { returnDocument: 'after', session }
      ).select('_id sender receiver group conversation topic topicKey topicSequence sequence type content encrypted version createdAt editedAt updatedAt').maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS).lean();
      if (!next) return null;
      await MessageRevision.create([{
        conversation: next.conversation,
        message: next._id,
        version: next.version,
        editedBy: req.user._id,
        previousContent: existing.content,
        previousEncrypted: existing.encrypted !== false,
        reason: 'user_edit'
      }], { session });
      await upsertMessageSearchIndex({ message: next, content: contentValidation.value, session });
      if (topicScope) await enqueueTopicMessageInvalidation({ message: next, scope: topicScope, eventType: 'message.updated', session });
      return { updated: next, topicScope };
    });

    if (!result) return res.status(409).json({ message: 'Message changed on another device', currentVersion: existing.version });
    const { updated, topicScope } = result;
    const payload = { ...updated, content: updated.encrypted ? decrypt(updated.content) : updated.content, encrypted: undefined };
    const io = req.app?.get?.('io');
    if (io && !topicScope) {
      if (updated.group) {
        const group = await Group.findById(updated.group).select('members').maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS).lean();
        (group?.members || []).forEach(memberId => io.to(`user:${memberId}`).emit('message:edited', payload));
      } else {
        io.to(`user:${updated.sender}`).emit('message:edited', payload);
        io.to(`user:${updated.receiver}`).emit('message:edited', payload);
      }
    }
    return res.json({ message: payload });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Delete message
exports.deleteMessage = async (req, res) => {
  try {
    const { deleteFor } = req.body;
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Invalid message ID format' });
    }

    const message = await Message.findOne({ _id: req.params.id, channel: null })
      .select(`sender receiver group conversation mediaAsset cloudinaryPublicId ${TOPIC_ACTION_FIELDS}`)
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);

    if (!message) {
      return res.status(404).json({ message: 'Message not found' });
    }

    const currentUserId = req.user._id.toString();
    const isSender = isSameId(message.sender, currentUserId);
    const isGroupMessage = Boolean(message.group);
    const topicScope = await checkTopicAction(message, req.user._id);
    const isParticipant = Boolean(topicScope) || await canAccessMessage(message, req.user._id);

    if (!isParticipant) {
      return res.status(403).json({ message: 'Not authorized' });
    }

    if (deleteFor === 'everyone') {
      if (!isSender) {
        return res.status(403).json({ message: 'You can only delete your own messages for everyone' });
      }
      
      const writeTombstone = async session => {
        const scope = topicScope && await checkTopicAction(message, req.user._id, session);
        const row = await Message.findOneAndUpdate(
          { _id: message._id, sender: req.user._id, deletedForEveryone: { $ne: true },
            ...(topicScope ? { deletedBy: { $ne: req.user._id }, ...unexpiredMedia() } : {}),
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
              linkPreview: null
            },
            $inc: { version: 1 }
          },
          { returnDocument: 'after', session }
        ).select('_id sender receiver group version deletedForEveryone updatedAt').maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS).lean();
        if (row && scope) await enqueueTopicMessageInvalidation({ message: row, scope, eventType: 'message.deleted', session });
        return row;
      };
      const tombstone = isGroupMessage && groupExperienceEnabled()
        ? await tombstoneGroupMessageForEveryone({ messageId: message._id, senderId: req.user._id, groupId: message.group })
        : topicScope ? await runTransactionWithRetry(writeTombstone) : await writeTombstone(null);
      if (!tombstone) return res.status(409).json({ message: 'Message was already deleted' });
      await ChatMessageSearchIndex.deleteOne({ message: message._id })
        .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
      await ChatMediaViewReceipt.deleteMany({ message: message._id })
        .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
      if (message.cloudinaryPublicId || message.mediaAsset) {
        try {
          await cleanupTombstoneMedia(message._id);
        } catch (error) {
          logMessageError('[message] Tombstone media cleanup will need a retry:', error);
        }
      }
      const tombstonePayload = { ...tombstone, content: 'This message was deleted', type: 'text' };
      const io = req.app?.get?.('io');
      if (io && !topicScope) {
        if (tombstone.group) {
          const group = await Group.findById(tombstone.group).select('members').maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS).lean();
          (group?.members || []).forEach(memberId => io.to(`user:${memberId}`).emit('message:deleted', tombstonePayload));
        } else {
          io.to(`user:${tombstone.sender}`).emit('message:deleted', tombstonePayload);
          io.to(`user:${tombstone.receiver}`).emit('message:deleted', tombstonePayload);
        }
      }
      return res.json({ message: 'Message deleted for everyone', tombstone: tombstonePayload });
    }

    // Delete for me
    const hideMessage = async session => {
      const scope = topicScope && await checkTopicAction(message, req.user._id, session);
      const updated = await Message.updateOne({ _id: message._id, ...(scope ? { deletedBy: { $ne: req.user._id }, ...unexpiredMedia() } : {}) },
        { $addToSet: { deletedBy: req.user._id } }, { session }).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
      if (scope && updated.modifiedCount) await enqueueTopicMessageInvalidation({ message, scope, eventType: 'message.hidden', onlyUserId: req.user._id, session });
    };
    if (topicScope) await runTransactionWithRetry(hideMessage);
    else await hideMessage(null);
    await dismissAttentionForMessage({
      conversationId: message.conversation,
      messageId: message._id,
      userId: req.user._id,
    });

    if (isGroupMessage) {
      return res.json({ message: 'Message deleted' });
    }

    // Check if both users have deleted - permanently delete from DB
    const otherUserId = isSender
      ? message.receiver?.toString()
      : message.sender?.toString();
    if (!otherUserId) {
      return res.json({ message: 'Message deleted' });
    }

    const deletionState = await Message.findOne({ _id: message._id, $nor: [pendingTombstoneMedia] })
      .select('sender receiver deletedBy cloudinaryPublicId mediaAsset')
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS)
      .lean();
    if (!deletionState) {
      return res.json({ message: 'Message deleted' });
    }
    const deletedByIds = (deletionState?.deletedBy || []).map((userId) => userId.toString());
    
    if (deletedByIds.includes(currentUserId) && deletedByIds.includes(otherUserId)) {
      let mediaCleanupSucceeded = true;
      // Delete from Cloudinary if exists
      if (deletionState.cloudinaryPublicId) {
        try {
          await deleteCloudinaryPublicIdAcrossResourceTypes(deletionState.cloudinaryPublicId, { requireConfirmation: true });
        } catch (error) {
          mediaCleanupSucceeded = false;
          logMessageError('[message] Failed to delete associated Cloudinary file:', error);
        }
      }
      if (deletionState.mediaAsset) {
        try {
          await deleteNormalizedMessageMedia({ ...deletionState, _id: message._id });
        } catch (error) {
          mediaCleanupSucceeded = false;
          logMessageError('[message] Failed to delete normalized media asset:', error);
        }
      }
      
      if (mediaCleanupSucceeded) {
        await Message.deleteOne({
          _id: message._id,
          $nor: [pendingTombstoneMedia],
          deletedBy: { $all: [req.user._id, otherUserId] }
        }).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
      }
    }

    res.json({ message: 'Message deleted' });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Get unread count
exports.getUnreadCount = async (req, res) => {
  try {
    const count = await Message.countDocuments({
      receiver: req.user._id,
      read: false
    }).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);

    res.json({ unreadCount: count });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Search users for chat
exports.searchUsers = async (req, res) => {
  try {
    const query = String(req.query.query || '').trim().slice(0, CHAT_SEARCH_MAX_QUERY_LENGTH);
    
    if (!query) {
      return res.json({ users: [] });
    }

    const escapedQuery = escapeRegex(query);

    const users = await User.find({
      _id: { $ne: req.user._id },
      $or: [
        { name: { $regex: escapedQuery, $options: 'i' } },
        { username: { $regex: escapedQuery, $options: 'i' } },
        { fullName: { $regex: escapedQuery, $options: 'i' } }
      ]
    })
    .select('name username fullName profileImage description')
    .limit(10)
    .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);

    res.json({ users });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Hide conversation for the current user.
exports.deleteConversation = async (req, res) => {
  try {
    const { userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'Invalid user ID format' });
    }
    
    await Message.updateMany(
      {
        ...directConversationQuery(req.user._id, userId),
        deletedBy: { $ne: req.user._id }
      },
      { $addToSet: { deletedBy: req.user._id } }
    ).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);

    const cleanup = await cleanupBothDeletedDirectMessages({
      currentUserId: req.user._id,
      otherUserId: userId,
    });

    res.json({ message: 'Conversation deleted successfully', cleanup });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Clear chat (mark all as deleted for current user)
exports.clearChat = async (req, res) => {
  try {
    const { userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'Invalid user ID format' });
    }
    
    // Mark messages as deleted by current user
    await Message.updateMany(
      {
        ...directConversationQuery(req.user._id, userId),
        deletedBy: { $ne: req.user._id }
      },
      { $addToSet: { deletedBy: req.user._id } }
    ).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);

    const cleanup = await cleanupBothDeletedDirectMessages({
      currentUserId: req.user._id,
      otherUserId: userId,
    });

    res.json({ message: 'Chat cleared successfully', cleanup });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Block user
exports.blockUser = async (req, res) => {
  try {
    const { userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'Invalid user ID format' });
    }
    if (isSameId(userId, req.user._id)) {
      return res.status(400).json({ message: 'Cannot block yourself' });
    }
    const targetUser = await User.exists({ _id: userId }).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
    if (!targetUser) {
      return res.status(404).json({ message: 'User not found' });
    }
    
    await User.findByIdAndUpdate(req.user._id, {
      $addToSet: { blockedUsers: userId }
    }).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);

    // Don't delete messages - keep conversation history

    res.json({ message: 'User blocked successfully' });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Unblock user
exports.unblockUser = async (req, res) => {
  try {
    const { userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'Invalid user ID format' });
    }
    
    await User.findByIdAndUpdate(req.user._id, {
      $pull: { blockedUsers: userId }
    }).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);

    res.json({ message: 'User unblocked successfully' });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Get blocked users list
exports.getBlockedUsers = async (req, res) => {
  try {
    const user = await User.findById(req.user._id)
      .populate('blockedUsers', 'name username fullName profileImage')
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
    
    res.json({ blockedUsers: user.blockedUsers || [] });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Mute user
exports.muteUser = async (req, res) => {
  try {
    const { userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'Invalid user ID format' });
    }
    if (isSameId(userId, req.user._id)) {
      return res.status(400).json({ message: 'Cannot mute yourself' });
    }
    const targetUser = await User.exists({ _id: userId }).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
    if (!targetUser) {
      return res.status(404).json({ message: 'User not found' });
    }
    
    await User.findByIdAndUpdate(req.user._id, {
      $addToSet: { mutedUsers: userId }
    }).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);

    res.json({ message: 'User muted successfully' });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Unmute user
exports.unmuteUser = async (req, res) => {
  try {
    const { userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'Invalid user ID format' });
    }
    
    await User.findByIdAndUpdate(req.user._id, {
      $pull: { mutedUsers: userId }
    }).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);

    res.json({ message: 'User unmuted successfully' });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Get muted users list
exports.getMutedUsers = async (req, res) => {
  try {
    const user = await User.findById(req.user._id)
      .populate('mutedUsers', 'name username fullName profileImage')
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
    
    res.json({ mutedUsers: user.mutedUsers || [] });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Mark all messages from a user as read
exports.markMessagesAsRead = async (req, res) => {
  try {
    const { userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'Invalid user ID format' });
    }
    
    await Message.updateMany(
      {
        sender: userId,
        receiver: req.user._id,
        read: false
      },
      {
        read: true,
        readAt: new Date()
      }
    ).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);

    res.json({ message: 'Messages marked as read' });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Add reaction to message
exports.addReaction = async (req, res) => {
  try {
    const { messageId } = req.params;
    const { emoji } = req.body;

    if (!mongoose.Types.ObjectId.isValid(messageId)) {
      return res.status(400).json({ message: 'Invalid message ID format' });
    }

    const reactionValidation = validateReactionEmoji(emoji);
    if (reactionValidation.error) {
      return res.status(400).json({ message: reactionValidation.error });
    }
    const reactionEmoji = reactionValidation.value;

    const message = await Message.findById(messageId)
      .select(`sender receiver group conversation ${TOPIC_ACTION_FIELDS}`)
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS)
      .lean();
    if (!message) {
      return res.status(404).json({ message: 'Message not found' });
    }
    const topicScope = await checkTopicAction(message, req.user._id);
    if (!topicScope && !await canAccessMessage(message, req.user._id)) {
      return res.status(403).json({ message: 'Not authorized' });
    }

    const updatePipeline = [
        {
          $set: {
            reactions: {
              $concatArrays: [
                {
                  $filter: {
                    input: { $ifNull: ['$reactions', []] },
                    as: 'reaction',
                    cond: { $ne: ['$$reaction.user', req.user._id] },
                  },
                },
                [{ user: req.user._id, emoji: reactionEmoji }],
              ],
            },
          },
        },
      ];
    const dualWrite = isNormalizedMutationsDualWriteEnabled() && message.conversation;
    let updatedMessage;
    if (dualWrite || topicScope) {
      await runTransactionWithRetry(async session => {
        if (topicScope) await checkTopicAction(message, req.user._id, session);
        updatedMessage = await Message.findOneAndUpdate(
          { _id: messageId, deletedForEveryone: { $ne: true }, ...(topicScope ? { deletedBy: { $ne: req.user._id }, ...unexpiredMedia() } : {}) }, updatePipeline, { updatePipeline: true, returnDocument: 'after', session }
        ).select('reactions');
        if (!updatedMessage || !dualWrite) return;
        await MessageReaction.findOneAndUpdate(
          { message: messageId, user: req.user._id },
          { $set: { conversation: message.conversation, emoji: reactionEmoji }, $inc: { version: 1 } },
          { upsert: true, session, setDefaultsOnInsert: true }
        );
      });
      if (updatedMessage) {
        updatedMessage = await Message.findById(messageId).select('reactions')
          .populate('reactions.user', 'name username fullName').maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
      }
    } else {
      updatedMessage = await Message.findOneAndUpdate(
        { _id: messageId, deletedForEveryone: { $ne: true } }, updatePipeline, { updatePipeline: true, returnDocument: 'after' }
      )
      .select('reactions')
      .populate('reactions.user', 'name username fullName')
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
    }
    if (!updatedMessage) {
      return res.status(404).json({ message: 'Message not found' });
    }

    res.json({ message: 'Reaction added', reactions: updatedMessage.reactions });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Remove reaction from message
exports.removeReaction = async (req, res) => {
  try {
    const { messageId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(messageId)) {
      return res.status(400).json({ message: 'Invalid message ID format' });
    }

    const message = await Message.findById(messageId)
      .select(`sender receiver group conversation ${TOPIC_ACTION_FIELDS}`)
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS)
      .lean();
    if (!message) {
      return res.status(404).json({ message: 'Message not found' });
    }
    const topicScope = await checkTopicAction(message, req.user._id);
    if (!topicScope && !await canAccessMessage(message, req.user._id)) {
      return res.status(403).json({ message: 'Not authorized' });
    }

    const dualWrite = isNormalizedMutationsDualWriteEnabled() && message.conversation;
    let updatedMessage;
    if (dualWrite || topicScope) {
      await runTransactionWithRetry(async session => {
        if (topicScope) await checkTopicAction(message, req.user._id, session);
        updatedMessage = await Message.findOneAndUpdate(
          { _id: messageId, deletedForEveryone: { $ne: true }, ...(topicScope ? { deletedBy: { $ne: req.user._id }, ...unexpiredMedia() } : {}) },
          { $pull: { reactions: { user: req.user._id } } },
          { returnDocument: 'after', session }
        ).select('reactions');
        if (updatedMessage && dualWrite) await MessageReaction.deleteOne({ message: messageId, user: req.user._id }).session(session);
      });
      if (updatedMessage) {
        updatedMessage = await Message.findById(messageId).select('reactions')
          .populate('reactions.user', 'name username fullName').maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
      }
    } else {
      updatedMessage = await Message.findOneAndUpdate(
        { _id: messageId, deletedForEveryone: { $ne: true } },
        { $pull: { reactions: { user: req.user._id } } },
        { returnDocument: 'after' }
      )
      .select('reactions')
      .populate('reactions.user', 'name username fullName')
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
    }
    if (!updatedMessage) {
      return res.status(404).json({ message: 'Message not found' });
    }

    res.json({ message: 'Reaction removed', reactions: updatedMessage.reactions });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Update last seen
exports.updateLastSeen = async (req, res) => {
  try {
    await recordChatLastSeen(req.user._id, MESSAGE_QUERY_MAX_TIME_MS);

    res.json({ message: 'Last seen updated' });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Pin message
exports.pinMessage = async (req, res) => {
  try {
    const { messageId } = req.params;
    const { duration } = req.body;

    if (!messageId) {
      return res.status(400).json({ message: 'Message ID is required' });
    }

    if (!mongoose.Types.ObjectId.isValid(messageId)) {
      return res.status(400).json({ message: 'Invalid message ID format' });
    }

    const durationValidation = parsePinDurationHours(duration);
    if (durationValidation.error) {
      return res.status(400).json({ message: durationValidation.error });
    }
    const durationHours = durationValidation.value;

    const message = await Message.findById(messageId)
      .select('sender receiver group conversation')
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS)
      .lean();
    if (!message) {
      return res.status(404).json({ message: 'Message not found' });
    }
    if (message.group) {
      return res.status(400).json({ message: 'Pinning group messages is not supported here' });
    }

    const isParticipant = isSameId(message.sender, req.user._id) ||
                          isSameId(message.receiver, req.user._id);

    if (!isParticipant) {
      return res.status(403).json({ message: 'Not authorized to pin this message' });
    }

    // Get other user ID
    const otherUserId = isSameId(message.sender, req.user._id)
      ? message.receiver?.toString()
      : message.sender?.toString();
    if (!otherUserId) {
      return res.status(400).json({ message: 'Invalid direct message participants' });
    }

    // Check total pinned messages in conversation (max 5)
    const now = new Date();
    const pinnedCount = await Message.countDocuments({
      $or: [
        { sender: req.user._id, receiver: otherUserId },
        { sender: otherUserId, receiver: req.user._id }
      ],
      pinnedBy: { $exists: true, $ne: [] },
      'pinnedBy.expiresAt': { $gt: now }
    }).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);

    if (pinnedCount >= 5) {
      return res.status(400).json({ message: 'Maximum 5 messages can be pinned per conversation' });
    }

    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + durationHours);
    const pinFilter = {
        _id: messageId,
        group: null,
        $or: [{ sender: req.user._id }, { receiver: req.user._id }],
      };
    const pinPipeline = [
        {
          $set: {
            pinnedBy: {
              $concatArrays: [
                {
                  $filter: {
                    input: { $ifNull: ['$pinnedBy', []] },
                    as: 'pin',
                    cond: { $ne: ['$$pin.user', req.user._id] },
                  },
                },
                [{ user: req.user._id, expiresAt }],
              ],
            },
          },
        },
      ];
    let pinResult;
    if (isNormalizedMutationsDualWriteEnabled() && message.conversation) {
      await runTransactionWithRetry(async session => {
        pinResult = await Message.updateOne(pinFilter, pinPipeline, { updatePipeline: true, session }).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
        if (pinResult.matchedCount === 1) {
          await ConversationPin.findOneAndUpdate(
            { conversation: message.conversation, message: messageId, pinnedBy: req.user._id },
            { $set: { scope: 'personal', expiresAt }, $inc: { version: 1 } },
            { upsert: true, session, setDefaultsOnInsert: true }
          );
        }
      });
    } else {
      pinResult = await Message.updateOne(pinFilter, pinPipeline, { updatePipeline: true }).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
    }
    if (pinResult.matchedCount !== 1) {
      return res.status(404).json({ message: 'Message not found' });
    }

    res.json({ success: true, message: 'Message pinned successfully' });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Unpin message
exports.unpinMessage = async (req, res) => {
  try {
    const { messageId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(messageId)) {
      return res.status(400).json({ message: 'Invalid message ID format' });
    }

    const message = await Message.findById(messageId)
      .select('sender receiver group conversation')
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS)
      .lean();
    if (!message) {
      return res.status(404).json({ message: 'Message not found' });
    }
    if (message.group) {
      return res.status(400).json({ message: 'Unpinning group messages is not supported here' });
    }
    const isParticipant = isSameId(message.sender, req.user._id) ||
                          isSameId(message.receiver, req.user._id);

    if (!isParticipant) {
      return res.status(403).json({ message: 'Not authorized to unpin this message' });
    }

    const unpinFilter = {
        _id: messageId,
        group: null,
        $or: [{ sender: req.user._id }, { receiver: req.user._id }],
      };
    if (isNormalizedMutationsDualWriteEnabled() && message.conversation) {
      await runTransactionWithRetry(async session => {
        await Message.updateOne(
          unpinFilter, { $pull: { pinnedBy: { user: req.user._id } } }, { session }
        ).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
        await ConversationPin.deleteOne({
          conversation: message.conversation, message: messageId, pinnedBy: req.user._id,
        }).session(session);
      });
    } else {
      await Message.updateOne(
        unpinFilter, { $pull: { pinnedBy: { user: req.user._id } } }
      ).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
    }

    res.json({ message: 'Message unpinned successfully' });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Get pinned messages
exports.getPinnedMessages = async (req, res) => {
  try {
    const { userId } = req.params;
    const now = new Date();

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'Invalid user ID format' });
    }

    const messages = await Message.find({
      $or: [
        { sender: req.user._id, receiver: userId },
        { sender: userId, receiver: req.user._id }
      ],
      pinnedBy: { $exists: true, $ne: [] },
      deletedBy: { $ne: req.user._id }
    })
      .populate('sender', 'name username fullName profileImage')
      .sort({ createdAt: -1 })
      .limit(20)
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS)
      .lean();

    const validMessages = [];
    const messagesWithExpiredPins = [];
    for (const msg of messages) {
      if (msg.pinnedBy) {
        msg.pinnedBy = msg.pinnedBy.filter(pin => pin && pin.user);
      }
      
      // Check if any pin is still valid (not expired) from EITHER user
      const validPins = msg.pinnedBy?.filter(pin => pin.expiresAt > now) || [];
      if (validPins.length !== (msg.pinnedBy?.length || 0)) {
        messagesWithExpiredPins.push(msg._id);
      }
      msg.pinnedBy = validPins;

      if (validPins.length > 0) {
        validMessages.push(msg);
      }
    }

    if (messagesWithExpiredPins.length > 0) {
      await Message.updateMany(
        { _id: { $in: messagesWithExpiredPins } },
        { $pull: { pinnedBy: { expiresAt: { $lte: now } } } }
      ).maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);
    }

    // Sort by most recent pin and limit to 5
    const sortedMessages = validMessages
      .sort((a, b) => {
        const aLatest = Math.max(...a.pinnedBy.map(p => p.expiresAt));
        const bLatest = Math.max(...b.pinnedBy.map(p => p.expiresAt));
        return bLatest - aLatest;
      })
      .slice(0, 5);

    const decryptedMessages = sortedMessages.map(msg => ({
      _id: msg._id,
      sender: msg.sender,
      content: msg.encrypted ? decrypt(msg.content) : msg.content,
      createdAt: msg.createdAt
    }));

    res.json({ pinnedMessages: decryptedMessages });
  } catch (error) {
    return sendServerError(res, error);
  }
};

// Get group messages
const getGroupMessagesCore = async (req, res) => {
  try {
    const { groupId } = req.params;
    const limit = parseBoundedLimit(req.query.limit, MESSAGE_LIST_DEFAULT_LIMIT, MESSAGE_LIST_MAX_LIMIT);

    if (!mongoose.Types.ObjectId.isValid(groupId)) {
      return res.status(400).json({ message: 'Invalid group ID format' });
    }

    const decodedCursor = req.query.cursor ? decodeCursor(req.query.cursor) : null;
    if (req.query.cursor && !decodedCursor) return res.status(400).json({ message: 'Invalid message cursor' });

    const group = await Group.findById(groupId)
      .select('members')
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS)
      .lean();
    if (!group) {
      return res.status(404).json({ message: 'Group not found' });
    }

    if (!group.members || !Array.isArray(group.members) || group.members.length === 0) {
      return res.status(400).json({ message: 'Invalid group data' });
    }

    const isMember = group.members.some(m => m.toString() === req.user._id.toString());
    if (!isMember) {
      return res.status(403).json({ message: 'Not a member of this group' });
    }
    const historyAccess = await getGroupHistoryAccess({
      groupId,
      userId: req.user._id,
    });

    const baseFilter = {
      group: groupId,
      topic: null,
      topicKey: { $in: ['', null] },
      deletedForEveryone: { $ne: true },
      deletedBy: { $ne: req.user._id },
      ...unexpiredMedia(),
      ...(historyAccess?.historyStartSequence > 0
        ? { conversation: historyAccess.conversationId, sequence: { $gte: historyAccess.historyStartSequence } }
        : {}),
    };
    const cursorFilter = buildDescendingCursorFilter(decodedCursor);
    const messages = await Message.find(cursorFilter ? { $and: [baseFilter, cursorFilter] } : baseFilter)
      .select('+botReplyMarkupEncrypted')
      .populate({
        path: 'sender',
        select: 'name username fullName profileImage',
        options: { maxTimeMS: MESSAGE_QUERY_MAX_TIME_MS },
      })
      .populate('mediaAsset', 'kind status mimeType originalName byteSize width height durationMs readyAt')
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS);

    const { pageItems, hasMore, nextCursor } = extractNextCursor(messages, limit);
    const decryptedMessages = pageItems.reverse().map(msg => ({
      _id: msg._id,
      conversation: msg.conversation,
      sequence: msg.sequence,
      clientMessageId: msg.clientMessageId,
      version: msg.version,
      editedAt: msg.editedAt,
      forwardedFrom: msg.forwardedFrom,
      forwardedFromSender: msg.forwardedFromSender,
      forwardedAt: msg.forwardedAt,
      forwardChainDepth: msg.forwardChainDepth,
      sender: msg.sender,
      senderType: msg.senderType || 'user',
      botSender: msg.botSender || null,
      botAuthor: msg.senderType === 'bot' ? msg.botAuthor : null,
      viaBot: msg.viaBot || null,
      viaBotAuthor: msg.viaBot ? msg.viaBotAuthor : null,
      inlineResultId: msg.inlineResultId || null,
      botReplyMarkup: replyMarkupForDelivery(
        msg.botReplyMarkupEncrypted
      ),
      group: msg.group,
      content: msg.encrypted ? decrypt(msg.content) : msg.content,
      type: msg.type,
      richPayload: richPayloadForDelivery(msg),
      linkPreview: linkPreviewForDelivery(msg),
      silent: Boolean(msg.silent),
      spoiler: Boolean(msg.spoiler),
      richPayloadVersion: msg.richPayloadVersion,
      pollClosedAt: msg.pollClosedAt || null,
      liveLocationExpiresAt: msg.liveLocationExpiresAt,
      liveLocationStoppedAt: msg.liveLocationStoppedAt,
      mediaAsset: msg.deletedForEveryone ? null : msg.mediaAsset,
      viewOnce: Boolean(msg.viewOnce),
      allowDownload: msg.allowDownload !== false,
      mediaGroupId: msg.mediaGroupId,
      voiceUrl: '',
      voiceDuration: msg.voiceDuration,
      fileUrl: '',
      fileName: msg.fileName,
      fileSize: msg.fileSize,
      mimeType: msg.mimeType,
      caption: msg.encrypted && msg.caption ? decrypt(msg.caption) : msg.caption,
      callData: msg.callData,
      reactions: msg.reactions,
      replyTo: msg.replyTo,
      quotedSelection: quotedSelectionForDelivery(msg.quotedSelection),
      createdAt: msg.createdAt,
      updatedAt: msg.updatedAt
    }));

    if (isChatPhase2FeatureEnabled('richMessages')) await hydratePollStates({ deliveredMessages: decryptedMessages, storedMessages: pageItems, userId: req.user._id });
    if (isChatPhase2FeatureEnabled('retentionControls')) await hydrateViewOnceStates({ deliveredMessages: decryptedMessages, userId: req.user._id });

    res.json({
      messages: decryptedMessages,
      pagination: {
        mode: 'cursor',
        limit,
        hasMore,
        nextCursor,
      },
      history: {
        startsAtSequence: historyAccess?.historyStartSequence || 0,
      },
      contentProtectionEnabled: historyAccess?.contentProtectionEnabled === true,
    });
  } catch (error) {
    return sendServerError(res, error);
  }
};
exports.getGroupMessages = instrumentHistoryController(getGroupMessagesCore);

// Send group message
exports.sendGroupMessage = async (req, res) => {
  try {
    const {
      groupId,
      content,
      type = 'text',
      clientMessageId,
      replyTo,
      mentionedUserIds,
    } = req.body;

    if (!groupId) {
      return res.status(400).json({ message: 'Group is required' });
    }

    if (!mongoose.Types.ObjectId.isValid(groupId)) {
      return res.status(400).json({ message: 'Invalid group ID format' });
    }

    const typeValidation = validateTextMessageType(type);
    if (typeValidation.error) {
      return res.status(400).json({ message: typeValidation.error });
    }

    const contentValidation = validateTextMessageContent(content);
    if (contentValidation.error) {
      return res.status(400).json({ message: contentValidation.error });
    }
    const messageContent = contentValidation.value;

    const group = await Group.findById(groupId)
      .select('members admins coAdmins settings')
      .maxTimeMS(MESSAGE_QUERY_MAX_TIME_MS)
      .lean();
    if (!group) {
      return res.status(404).json({ message: 'Group not found' });
    }

    // Fix: Convert ObjectId to string for comparison
    const isMember = group.members.some(memberId => memberId.toString() === req.user._id.toString());
    if (!isMember) {
      return res.status(403).json({ message: 'Not a member of this group' });
    }

    const normalizedActor = await requireGroupPermission({
      groupId,
      userId: req.user._id,
      permission: 'sendMessages',
    });
    const isAdmin = groupPermissionsEnabled()
      ? ['owner', 'admin'].includes(normalizedActor?.membership?.role)
      : [...(group.admins || []), ...(group.coAdmins || [])]
        .some(adminId => adminId.toString() === req.user._id.toString());
    if (group.settings?.onlyAdminsCanSend && !isAdmin) {
      return res.status(403).json({ message: 'Only admins can send messages in this group' });
    }

    let message;
    let idempotentReplay = false;
    if (isOrderedChatEnabled()) {
      const result = await sendGroupTextCommand({
        senderId: req.user._id,
        groupId,
        content: messageContent,
        clientMessageId: clientMessageId || req.get('Idempotency-Key'),
        replyTo,
        mentionedUserIds,
      });
      idempotentReplay = result.idempotentReplay;
      message = await Message.findById(result.message._id);
      if (!message) throw new Error('Ordered group message was not found after commit');
    } else {
      message = await Message.create({
        sender: req.user._id,
        group: groupId,
        content: encrypt(messageContent),
        type: typeValidation.value,
        encrypted: true
      });
    }

    await message.populate('sender', 'username fullName profileImage');
    const responseMessage = {
      ...message.toObject(),
      content: idempotentReplay ? (message.encrypted ? decrypt(message.content) : message.content) : messageContent,
    };
    if (idempotentReplay) {
      return res.status(200).json({ success: true, idempotentReplay: true, message: 'Message sent', data: responseMessage });
    }
    await incrementGroupUnreadCounts({ groupId, senderId: req.user._id, memberIds: group.members });
    emitGroupMessageToOnlineMembers(req, group, req.user._id, responseMessage);

    res.status(201).json({ success: true, message: 'Message sent', data: responseMessage });
  } catch (error) {
    return sendServerError(res, error);
  }
};
