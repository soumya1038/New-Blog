const mongoose = require('mongoose');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ConversationMember = require('../models/ConversationMember');
const ConversationTopic = require('../models/ConversationTopic');
const Message = require('../models/Message');
const { decrypt } = require('../utils/encryption');
const { isChatPhase2FeatureEnabled } = require('../utils/chatFeatureFlags');
const { buildQueryTokenHashes, normalizeSearchText } = require('../services/chatSearchIndexService');
const { topicLookupStages, authorizedTopicMatch, requireTopicMessageAccess } = require('../services/chatTopicVisibilityService');
const { logError } = require('../utils/safeErrorLog');
const {
  classifyHttpOutcome,
  instrumentChatOperation,
} = require('../utils/chatOperationalTelemetry');

const maxQueryLength = Math.max(2, Number(process.env.CHAT_SEARCH_MAX_QUERY_LENGTH) || 80);
const maxTimeMs = Math.max(100, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const unexpired = () => ({ $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] });
const parseLimit = value => Math.max(1, Math.min(50, Number.parseInt(value, 10) || 20));
const searchTypes = new Set(['text', 'image', 'video', 'audio', 'voice', 'video_note', 'document', 'gif', 'sticker', 'contact', 'location', 'poll']);
const parseDate = value => { if (!value) return null; const date = new Date(String(value)); return Number.isFinite(date.getTime()) ? date : null; };
const decodeCursor = value => {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(String(value), 'base64url').toString('utf8'));
    const date = new Date(parsed.createdAt);
    return Number.isFinite(date.getTime()) && mongoose.isValidObjectId(parsed.messageId) ? { date, messageId: new mongoose.Types.ObjectId(parsed.messageId) } : null;
  } catch (_) { return null; }
};
const encodeCursor = item => Buffer.from(JSON.stringify({ createdAt: item.messageCreatedAt, messageId: item.message }), 'utf8').toString('base64url');
const fail = (res, error) => { logError('[chat-search] Request failed:', error); return res.status(500).json({ message: 'Server error' }); };
const snippetFor = (content, query) => {
  const text = String(content || '').replace(/\s+/g, ' ').trim();
  const needle = normalizeSearchText(query).split(' ')[0] || '';
  const normalized = normalizeSearchText(text);
  const found = needle ? normalized.indexOf(needle) : -1;
  const start = Math.max(0, found < 0 ? 0 : found - 60);
  const snippet = text.slice(start, start + 180);
  return `${start > 0 ? '…' : ''}${snippet}${start + 180 < text.length ? '…' : ''}`;
};

const activeMemberships = userId => ConversationMember.find({
  user: userId,
  status: 'active',
})
  .select('conversation historyStartSequence role')
  .lean()
  .maxTimeMS(maxTimeMs);

const searchMessages = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('search')) return res.status(404).json({ message: 'Chat search is unavailable' });
    const query = String(req.query.q || '').trim();
    if (query.length < 2 || query.length > maxQueryLength) return res.status(400).json({ message: `Search query must be between 2 and ${maxQueryLength} characters` });
    const tokenHashes = buildQueryTokenHashes(query);
    if (!tokenHashes.length) return res.json({ results: [], pagination: { hasMore: false, nextCursor: null } });
    const memberships = await activeMemberships(req.user._id);
    const membershipByConversation = new Map(memberships.map(membership => [
      String(membership.conversation),
      membership,
    ]));
    const allowed = memberships.map(membership => membership.conversation);
    const requestedConversation = req.query.conversationId;
    const requestedMembership = requestedConversation
      ? membershipByConversation.get(String(requestedConversation))
      : null;
    if (requestedConversation && (!mongoose.isValidObjectId(requestedConversation) || !requestedMembership)) return res.status(403).json({ message: 'Conversation is unavailable' });
    if (!memberships.length) {
      return res.json({
        results: [],
        pagination: { hasMore: false, nextCursor: null },
      });
    }
    const topicKey = req.query.topicKey
      ? String(req.query.topicKey).trim().toLowerCase()
      : '';
    if (topicKey && (!requestedConversation || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(topicKey))) {
      return res.status(400).json({ message: 'A valid conversation and topic are required for topic search' });
    }
    if (topicKey) {
      const topic = await ConversationTopic.findOne({
        conversation: requestedMembership.conversation,
        key: topicKey,
      }).select('status').lean().maxTimeMS(maxTimeMs);
      if (
        !topic
        || (
          topic.status === 'hidden'
          && !['owner', 'admin'].includes(requestedMembership.role)
        )
      ) {
        return res.status(404).json({ message: 'Topic not found' });
      }
    }
    const limit = parseLimit(req.query.limit);
    const senderId = req.query.senderId ? String(req.query.senderId) : null;
    if (senderId && !mongoose.isValidObjectId(senderId)) return res.status(400).json({ message: 'Invalid sender filter' });
    const messageType = req.query.type ? String(req.query.type) : null;
    if (messageType && !searchTypes.has(messageType)) return res.status(400).json({ message: 'Invalid message type filter' });
    const dateFrom = parseDate(req.query.dateFrom); const dateTo = parseDate(req.query.dateTo);
    if ((req.query.dateFrom && !dateFrom) || (req.query.dateTo && !dateTo) || (dateFrom && dateTo && dateFrom > dateTo)) return res.status(400).json({ message: 'Invalid search date range' });
    const cursor = decodeCursor(req.query.cursor);
    if (req.query.cursor && !cursor) return res.status(400).json({ message: 'Invalid search cursor' });
    const visibility = requestedConversation
      ? {
        conversation: requestedMembership.conversation,
        ...(Number(requestedMembership.historyStartSequence) > 0
          ? { sequence: { $gte: Number(requestedMembership.historyStartSequence) } }
          : {}),
      }
      : {
        $or: memberships.map(membership => ({
          conversation: membership.conversation,
          ...(Number(membership.historyStartSequence) > 0
            ? { sequence: { $gte: Number(membership.historyStartSequence) } }
            : {}),
        })),
      };
    const cursorFilter = cursor
      ? {
        $or: [
          { messageCreatedAt: { $lt: cursor.date } },
          {
            messageCreatedAt: cursor.date,
            message: { $lt: cursor.messageId },
          },
        ],
      }
      : null;
    const filter = {
      tokenHashes: { $all: tokenHashes },
      ...(topicKey ? { topicKey } : {}),
      ...(senderId ? { sender: new mongoose.Types.ObjectId(senderId) } : {}),
      ...(messageType ? { messageType } : {}),
      ...((dateFrom || dateTo)
        ? {
          messageCreatedAt: {
            ...(dateFrom ? { $gte: dateFrom } : {}),
            ...(dateTo ? { $lte: dateTo } : {}),
          },
        }
        : {}),
      $and: [visibility, ...(cursorFilter ? [cursorFilter] : [])],
    };
    const searchableFields = '_id conversation sequence topic topicKey topicSequence group sender senderType botSender botAuthor viaBot viaBotAuthor inlineResultId type content caption encrypted spoiler createdAt';
    const indexes = await ChatMessageSearchIndex.aggregate([
      { $match: filter },
      { $sort: { messageCreatedAt: -1, message: -1 } },
      { $lookup: { from: Message.collection.name, localField: 'message', foreignField: '_id', as: '_messages', pipeline: [
        { $match: { conversation: { $in: allowed }, ...(topicKey ? { topicKey } : {}), deletedBy: { $ne: req.user._id }, deletedForEveryone: { $ne: true }, ...unexpired() } },
        { $project: Object.fromEntries(searchableFields.split(' ').map(field => [field, 1])) },
      ] } },
      { $set: { _message: { $first: '$_messages' } } },
      ...topicLookupStages,
      { $match: { '_message._id': { $type: 'objectId' }, $expr: { $eq: ['$_message.conversation', '$conversation'] },
        $or: [
          { '_message.topic': null, '_message.topicKey': { $in: [null, ''] }, '_message.topicSequence': null },
          authorizedTopicMatch(requestedMembership ? [requestedMembership] : memberships),
        ],
      } },
      // Do not include hidden or deleted identifiers in the serialized search cursor.
      { $limit: limit + 1 },
      { $project: { message: 1, messageCreatedAt: 1, _message: 1 } },
    ]).option({ maxTimeMS: maxTimeMs });
    const page = indexes.slice(0, limit);
    const results = page.map(({ _message: message }) => { const content = message.encrypted ? decrypt(message.caption || message.content) : (message.caption || message.content); return { messageId: message._id, conversationId: message.conversation, sequence: message.sequence, topicKey: message.topicKey || '', topicSequence: message.topicSequence || null, route: message.topicKey && message.group ? `/groups/${message.group}/topics/${message.topicKey}?message=${message.topicSequence}` : '/chat', sender: message.sender, senderType: message.senderType || 'user', botSender: message.botSender || null, botAuthor: message.senderType === 'bot' ? message.botAuthor : null, viaBot: message.viaBot || null, viaBotAuthor: message.viaBot ? message.viaBotAuthor : null, inlineResultId: message.inlineResultId || null, type: message.type, snippet: message.spoiler ? 'Spoiler message' : snippetFor(content, query), spoiler: Boolean(message.spoiler), createdAt: message.createdAt }; });
    return res.json({ results, pagination: { hasMore: indexes.length > limit, nextCursor: indexes.length > limit && page.length ? encodeCursor(page[page.length - 1]) : null } });
  } catch (error) { return fail(res, error); }
};

exports.searchMessages = instrumentChatOperation(
  {
    service: 'search',
    operation: 'search_query',
    requestIdFromArgs: req => req?.operationalContext?.requestId,
    outcomeFromResult: (_result, _req, res) =>
      classifyHttpOutcome(res?.statusCode),
  },
  searchMessages
);

exports.getJumpContext = async (req, res) => {
  try {
    if (!isChatPhase2FeatureEnabled('search')) return res.status(404).json({ message: 'Chat search is unavailable' });
    if (!mongoose.isValidObjectId(req.params.messageId)) return res.status(400).json({ message: 'Invalid message' });
    const target = await Message.findOne({ _id: req.params.messageId, ...unexpired() }).select('_id conversation sequence topic topicKey topicSequence group deletedBy deletedForEveryone').lean().maxTimeMS(maxTimeMs);
    if (!target?.conversation || !Number.isSafeInteger(target.sequence) || target.deletedForEveryone || target.deletedBy?.some(id => String(id) === String(req.user._id))) return res.status(404).json({ message: 'Message not found' });
    const membership = await ConversationMember.findOne({ conversation: target.conversation, user: req.user._id, status: 'active' }).select('historyStartSequence role').lean().maxTimeMS(maxTimeMs);
    if (!membership) return res.status(404).json({ message: 'Message not found' });
    const historyStart = Math.max(1, Number(membership.historyStartSequence) || 1);
    if (target.sequence < historyStart) return res.status(404).json({ message: 'Message not found' });
    await requireTopicMessageAccess({ message: target, userId: req.user._id, maxTimeMs });
    const timelineFilter = target.topic
      ? {
        topic: target.topic,
        topicKey: target.topicKey,
        topicSequence: {
          $gte: Math.max(1, target.topicSequence - 20),
          $lte: target.topicSequence + 20,
        },
      }
      : {
        topic: null,
        topicKey: { $in: ['', null] },
        topicSequence: null,
        sequence: {
          $gte: Math.max(historyStart, target.sequence - 20),
          $lte: target.sequence + 20,
        },
      };
    const rows = await Message.find({ conversation: target.conversation, ...timelineFilter, sequence: { ...(timelineFilter.sequence || {}), $gte: Math.max(historyStart, timelineFilter.sequence?.$gte || 1) }, deletedBy: { $ne: req.user._id }, ...unexpired() }).sort(target.topic ? { topicSequence: 1 } : { sequence: 1 }).select('_id conversation sequence topic topicKey topicSequence group sender senderType botSender botAuthor viaBot viaBotAuthor inlineResultId type content encrypted spoiler deletedForEveryone createdAt').lean().maxTimeMS(maxTimeMs);
    const messages = rows.map(message => ({ _id: message._id, conversation: message.conversation, sequence: message.sequence, topicKey: message.topicKey || '', topicSequence: message.topicSequence || null, sender: message.sender, senderType: message.senderType || 'user', botSender: message.botSender || null, botAuthor: message.senderType === 'bot' ? message.botAuthor : null, viaBot: message.viaBot || null, viaBotAuthor: message.viaBot ? message.viaBotAuthor : null, inlineResultId: message.inlineResultId || null, type: message.type, content: message.deletedForEveryone ? 'This message was deleted' : message.encrypted ? decrypt(message.content) : message.content, spoiler: Boolean(message.spoiler), deletedForEveryone: message.deletedForEveryone, createdAt: message.createdAt }));
    return res.json({ targetMessageId: target._id, conversationId: target.conversation, topicKey: target.topicKey || '', messages });
  } catch (error) {
    if (error.statusCode === 404) return res.status(404).json({ message: 'Message not found' });
    return fail(res, error);
  }
};
