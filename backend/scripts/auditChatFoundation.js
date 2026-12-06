#!/usr/bin/env node

const path = require('path');
const dotenv = require('dotenv');
const mongoose = require('mongoose');

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const Message = require('../models/Message');
const MessageReaction = require('../models/MessageReaction');
const ConversationPin = require('../models/ConversationPin');
const { outboxStateFilters } = require('../utils/chatOutboxState');
const { inspectHistoryGaps, CONVERSATION_LIMIT } = require('./chatHistoryGapEvidence');

const QUERY_MAX_TIME_MS = Math.max(1000, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });

  const [eligibleMessages, linkedMessages, invalidLinkedMessages, duplicateSequences, failedOutbox,
    missingNormalizedReactions, missingNormalizedPins, orphanNormalizedReactions, orphanNormalizedPins] = await Promise.all([
    Message.countDocuments({
      $or: [
        { group: { $type: 'objectId' } },
        { sender: { $type: 'objectId' }, receiver: { $type: 'objectId' } },
      ],
    }).maxTimeMS(QUERY_MAX_TIME_MS),
    Message.countDocuments({ conversation: { $type: 'objectId' } }).maxTimeMS(QUERY_MAX_TIME_MS),
    Message.countDocuments({
      conversation: { $type: 'objectId' },
      $or: [
        { sequence: { $not: { $type: 'number' } } },
        { clientMessageId: { $not: { $type: 'string' } } },
      ],
    }).maxTimeMS(QUERY_MAX_TIME_MS),
    Message.aggregate([
      { $match: { conversation: { $type: 'objectId' }, sequence: { $type: 'number' } } },
      { $group: { _id: { conversation: '$conversation', sequence: '$sequence' }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 10 },
    ]).option({ maxTimeMS: QUERY_MAX_TIME_MS }),
    ChatOutboxEvent.countDocuments(outboxStateFilters().exhausted).maxTimeMS(QUERY_MAX_TIME_MS),
    Message.aggregate([
      { $match: { conversation: { $type: 'objectId' }, 'reactions.0': { $exists: true } } },
      { $unwind: '$reactions' },
      { $lookup: {
        from: MessageReaction.collection.name,
        let: { messageId: '$_id', userId: '$reactions.user' },
        pipeline: [{ $match: { $expr: { $and: [
          { $eq: ['$message', '$$messageId'] }, { $eq: ['$user', '$$userId'] },
        ] } } }],
        as: 'normalized',
      } },
      { $match: { normalized: { $size: 0 } } },
      { $count: 'count' },
    ]).option({ maxTimeMS: QUERY_MAX_TIME_MS }),
    Message.aggregate([
      { $match: { conversation: { $type: 'objectId' }, 'pinnedBy.0': { $exists: true } } },
      { $unwind: '$pinnedBy' },
      { $lookup: {
        from: ConversationPin.collection.name,
        let: { conversationId: '$conversation', messageId: '$_id', userId: '$pinnedBy.user' },
        pipeline: [{ $match: { $expr: { $and: [
          { $eq: ['$conversation', '$$conversationId'] }, { $eq: ['$message', '$$messageId'] },
          { $eq: ['$pinnedBy', '$$userId'] },
        ] } } }],
        as: 'normalized',
      } },
      { $match: { normalized: { $size: 0 } } },
      { $count: 'count' },
    ]).option({ maxTimeMS: QUERY_MAX_TIME_MS }),
    MessageReaction.aggregate([
      { $lookup: { from: Message.collection.name, localField: 'message', foreignField: '_id', as: 'source' } },
      { $match: { source: { $size: 0 } } }, { $count: 'count' },
    ]).option({ maxTimeMS: QUERY_MAX_TIME_MS }),
    ConversationPin.aggregate([
      { $lookup: { from: Message.collection.name, localField: 'message', foreignField: '_id', as: 'source' } },
      { $match: { source: { $size: 0 } } }, { $count: 'count' },
    ]).option({ maxTimeMS: QUERY_MAX_TIME_MS }),
  ]);

  const conversations = await Conversation.find({ type: { $in: ['direct', 'group'] } })
    .select('_id type legacyGroup lastSequence').lean().maxTimeMS(QUERY_MAX_TIME_MS);
  let membershipDivergence = 0;
  let invalidSequenceCounters = 0;
  let sequenceCountersBehindMessages = 0;
  let sequenceCountersAheadOfMessages = 0;
  const aheadCandidates = [];
  const explainHistoryGaps = process.argv.includes('--explain-history-gaps');
  for (const conversation of conversations) {
    const [memberships, maxMessage] = await Promise.all([
      ConversationMember.find({ conversation: conversation._id, status: 'active' })
        .select('user').lean().maxTimeMS(QUERY_MAX_TIME_MS),
      Message.findOne({ conversation: conversation._id, sequence: { $type: 'number' } })
        .select('sequence').sort({ sequence: -1 }).lean().maxTimeMS(QUERY_MAX_TIME_MS),
    ]);
    const sequence = conversation.lastSequence ?? 0;
    const latestMessageSequence = maxMessage?.sequence ?? 0;
    if (!Number.isSafeInteger(sequence) || sequence < 0) invalidSequenceCounters += 1;
    else if (sequence < latestMessageSequence) sequenceCountersBehindMessages += 1;
    else if (sequence > latestMessageSequence) {
      sequenceCountersAheadOfMessages += 1;
      if (explainHistoryGaps && aheadCandidates.length < CONVERSATION_LIMIT) aheadCandidates.push(conversation._id);
    }
    if (conversation.type === 'direct' && memberships.length !== 2) membershipDivergence += 1;
    if (conversation.type === 'group') {
      const group = await Group.findById(conversation.legacyGroup).select('members').lean().maxTimeMS(QUERY_MAX_TIME_MS);
      const legacyIds = new Set((group?.members || []).map(String));
      const normalizedIds = new Set(memberships.map(item => String(item.user)));
      if (legacyIds.size !== normalizedIds.size || [...legacyIds].some(id => !normalizedIds.has(id))) {
        membershipDivergence += 1;
      }
    }
  }

  const unlinkedEligibleMessages = Math.max(0, eligibleMessages - linkedMessages);
  const report = {
    conversations: conversations.length,
    eligibleMessages,
    linkedMessages,
    unlinkedEligibleMessages,
    invalidLinkedMessages,
    duplicateSequenceKeys: duplicateSequences.length,
    membershipDivergence,
    sequenceDivergence: invalidSequenceCounters + sequenceCountersBehindMessages + sequenceCountersAheadOfMessages,
    invalidSequenceCounters,
    sequenceCountersBehindMessages,
    sequenceCountersAheadOfMessages,
    exhaustedOutboxEvents: failedOutbox,
    missingNormalizedReactions: missingNormalizedReactions[0]?.count || 0,
    missingNormalizedPins: missingNormalizedPins[0]?.count || 0,
    orphanNormalizedReactions: orphanNormalizedReactions[0]?.count || 0,
    orphanNormalizedPins: orphanNormalizedPins[0]?.count || 0,
  };
  console.log('[chat-foundation-audit]');
  Object.entries(report).forEach(([key, value]) => console.log(`- ${key}: ${value}`));
  if (explainHistoryGaps) {
    const evidence = await inspectHistoryGaps(aheadCandidates, QUERY_MAX_TIME_MS).catch(() => {
      throw new Error('History gap evidence unavailable; readiness hold preserved');
    });
    console.log('[chat-history-gap-evidence]');
    console.log(`- unsampledAheadConversations: ${sequenceCountersAheadOfMessages - aheadCandidates.length}`);
    Object.entries(evidence).forEach(([key, value]) => console.log(`- ${key}: ${value}`));
    console.log('- A creation, replay, or delete signal does not prove why a message is absent.');
  }

  const failures = Object.entries(report).filter(([key, value]) => (
    !['conversations', 'eligibleMessages', 'linkedMessages'].includes(key) && value !== 0
  ));
  if (failures.length) {
    console.error(`- Readiness: FAILED (${failures.map(([key]) => key).join(', ')})`);
    process.exitCode = 1;
  } else {
    console.log('- Readiness: PASS');
  }
};

run()
  .catch(error => {
    console.error('[chat-foundation-audit] Failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => mongoose.disconnect().catch(() => {}));
