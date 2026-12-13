const mongoose = require('mongoose');
const ConversationMember = require('../models/ConversationMember');
const { loadTopicAudience, historyAudience } = require('./chatTopicVisibilityService');
const {
  instrumentChatOperation,
} = require('../utils/chatOperationalTelemetry');
const {
  emitChatSyncAvailability,
} = require('./chatRealtimeReceiptService');

const batchSize = Math.max(
  50,
  Math.min(2000, Number(process.env.CHAT_GROUP_FANOUT_BATCH_SIZE) || 500)
);
const maxTimeMs = Math.max(
  500,
  Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000
);

const filterPersonalTopicHints = async ({ conversationId, topicKey, topicId, conversationSequence, syncEvents }) => {
  const scope = await loadTopicAudience({ conversationId, topicKey, topicId, conversationSequence, maxTimeMs });
  if (!scope || !syncEvents.length) return [];
  const allowed = await ConversationMember.find({ conversation: conversationId, status: 'active',
    user: { $in: syncEvents.map(row => row.userId) }, ...scope, ...historyAudience(conversationSequence),
  }).select('user').lean().maxTimeMS(maxTimeMs);
  const userIds = new Set(allowed.map(row => String(row.user)));
  return syncEvents.filter(row => userIds.has(String(row.userId)));
};

const broadcastToActiveConversationMembersCore = async ({
  io,
  conversationId,
  eventName,
  payload,
  excludeSocketId = null,
  conversationSequence = null,
  topicKey = null,
  topicId = null,
} = {}) => {
  if (!io || typeof io.to !== 'function') {
    throw new TypeError('A Socket.IO server is required');
  }
  if (!mongoose.isValidObjectId(conversationId)) {
    throw new TypeError('A valid conversation is required');
  }
  const safeEventName = String(eventName || '').trim();
  if (!safeEventName || safeEventName.length > 120) {
    throw new TypeError('A valid realtime event name is required');
  }
  const safeSequence = conversationSequence === null
    ? null
    : Number(conversationSequence);
  if (
    safeSequence !== null
    && (!Number.isSafeInteger(safeSequence) || safeSequence < 1)
  ) {
    throw new TypeError('A valid conversation sequence is required');
  }

  let lastId = null;
  let recipients = 0;
  let batches = 0;
  while (true) {
    const scope = topicKey || topicId ? await loadTopicAudience({ conversationId, topicKey, topicId, conversationSequence: safeSequence, maxTimeMs }) : {};
    if (!scope) break;
    const rows = await ConversationMember.find({
      conversation: conversationId,
      status: 'active',
      ...(lastId ? { _id: { $gt: lastId } } : {}),
      ...scope,
      ...historyAudience(safeSequence),
    })
      .select('_id user')
      .sort({ _id: 1 })
      .limit(batchSize)
      .lean()
      .maxTimeMS(maxTimeMs);
    if (!rows.length) break;

    const rooms = rows.map(member => `user:${String(member.user)}`);
    let operator = io.to(rooms);
    if (excludeSocketId && typeof operator.except === 'function') {
      operator = operator.except(String(excludeSocketId));
    }
    if (safeEventName === 'chat:sync:available') {
      emitChatSyncAvailability({ operator, payload });
    } else {
      operator.emit(safeEventName, payload);
    }

    recipients += rooms.length;
    batches += 1;
    lastId = rows[rows.length - 1]._id;
    if (rows.length < batchSize) break;
  }
  return { recipients, batches, batchSize };
};

const broadcastToActiveConversationMembers = instrumentChatOperation(
  { service: 'sockets', operation: 'socket_dispatch' },
  broadcastToActiveConversationMembersCore
);

module.exports = {
  broadcastToActiveConversationMembers,
  broadcastToActiveConversationMembersCore,
  filterPersonalTopicHints,
};
