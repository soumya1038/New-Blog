const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const SyncEvent = require('../models/SyncEvent');
const { runTransactionWithRetry, syncTransactionOptions } = require('../utils/chatTransaction');

const CONVERSATION_LIMIT = 20;
const CREATION_LIMIT = 200;

const summarizeHistoryGap = ({ lastSequence, latestSequence, events, storedMessages, replaySources, deleteTargets }) => {
  const messages = new Map(storedMessages.map(message => [String(message._id), message]));
  const slots = new Set();
  const result = {
    tailSlots: lastSequence - latestSequence,
    tailSlotsWithCreation: 0,
    creationRowsWithoutValidSequence: 0,
    creationRowsWithMissingMessage: 0,
    creationRowsWithConflictingMessage: 0,
    missingMessageRowsWithPublishedOutbox: 0,
    missingMessageRowsWithRetainedReplay: 0,
    missingMessageRowsWithDeleteSignal: 0,
  };
  for (const event of events) {
    if (!Number.isSafeInteger(event.sequence) || event.sequence < 1) {
      result.creationRowsWithoutValidSequence += 1;
      continue;
    }
    if (event.sequence <= latestSequence || event.sequence > lastSequence) continue;
    slots.add(event.sequence);
    const target = String(event.aggregateId);
    const message = messages.get(target);
    if (message) {
      if (String(message.conversation) !== String(event.conversation) || message.sequence !== event.sequence) {
        result.creationRowsWithConflictingMessage += 1;
      }
      continue;
    }
    result.creationRowsWithMissingMessage += 1;
    if (event.status === 'published') result.missingMessageRowsWithPublishedOutbox += 1;
    if (replaySources.has(String(event._id)) || (
      event.status === 'published' && event.audienceType === 'active_conversation_members'
      && Number.isSafeInteger(event.syncCursor) && event.syncCursor > 0
    )) result.missingMessageRowsWithRetainedReplay += 1;
    if (deleteTargets.has(target)) result.missingMessageRowsWithDeleteSignal += 1;
  }
  result.tailSlotsWithCreation = slots.size;
  return result;
};

const inspectHistoryGaps = async (conversationIds, maxTimeMs) => {
  const evidence = { sampledConversations: 0, stillAhead: 0, changedOrUnavailable: 0, truncatedCreationSamples: 0 };
  for (const conversationId of conversationIds) {
    evidence.sampledConversations += 1;
    const snapshot = await runTransactionWithRetry(async session => {
      const conversation = await Conversation.findById(conversationId).select('lastSequence').session(session).lean().maxTimeMS(maxTimeMs);
      const latest = await Message.findOne({ conversation: conversationId, sequence: { $type: 'number' } })
        .sort({ sequence: -1 }).select('sequence').session(session).lean().maxTimeMS(maxTimeMs);
      const lastSequence = conversation?.lastSequence;
      const latestSequence = latest?.sequence ?? 0;
      if (!Number.isSafeInteger(lastSequence) || !Number.isSafeInteger(latestSequence) || latestSequence < 0 || lastSequence <= latestSequence) return null;

      const events = await ChatOutboxEvent.aggregate([
        { $match: { conversation: conversationId, aggregateType: 'message', eventType: 'message.created' } },
        { $sort: { createdAt: -1, _id: -1 } },
        { $limit: CREATION_LIMIT + 1 },
        { $project: {
          aggregateId: 1, conversation: 1, status: 1, audienceType: 1, syncCursor: 1,
          sequence: { $ifNull: ['$conversationSequence', '$payload.sequence'] },
        } },
      ]).session(session).option({ maxTimeMS: maxTimeMs });
      const sampledEvents = events.slice(0, CREATION_LIMIT);
      const tail = sampledEvents.filter(event => Number.isSafeInteger(event.sequence) && event.sequence > latestSequence && event.sequence <= lastSequence);
      const messageIds = tail.map(event => event.aggregateId).filter(Boolean);
      const storedMessages = messageIds.length ? await Message.find({ _id: { $in: messageIds } })
        .select('_id conversation sequence').session(session).lean().maxTimeMS(maxTimeMs) : [];
      const replay = tail.length ? await SyncEvent.aggregate([
        { $match: { sourceOutboxEvent: { $in: tail.map(event => event._id) } } },
        { $group: { _id: '$sourceOutboxEvent' } },
      ]).session(session).option({ maxTimeMS: maxTimeMs }) : [];
      const deletes = messageIds.length ? await ChatOutboxEvent.aggregate([
        { $match: { conversation: conversationId, aggregateType: 'message', eventType: 'message.deleted', aggregateId: { $in: messageIds } } },
        { $group: { _id: '$aggregateId' } },
      ]).session(session).option({ maxTimeMS: maxTimeMs }) : [];
      return {
        truncated: events.length > CREATION_LIMIT,
        counts: summarizeHistoryGap({
          lastSequence, latestSequence, events: sampledEvents, storedMessages,
          replaySources: new Set(replay.map(row => String(row._id))),
          deleteTargets: new Set(deletes.map(row => String(row._id))),
        }),
      };
    }, syncTransactionOptions);
    if (!snapshot) {
      evidence.changedOrUnavailable += 1;
      continue;
    }
    evidence.stillAhead += 1;
    if (snapshot.truncated) evidence.truncatedCreationSamples += 1;
    for (const [key, count] of Object.entries(snapshot.counts)) evidence[key] = (evidence[key] || 0) + count;
  }
  evidence.tailSlotsWithoutSampledCreation = (evidence.tailSlots || 0) - (evidence.tailSlotsWithCreation || 0);
  return evidence;
};

module.exports = { inspectHistoryGaps, summarizeHistoryGap, CONVERSATION_LIMIT };
