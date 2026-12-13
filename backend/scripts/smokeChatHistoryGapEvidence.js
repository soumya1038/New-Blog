const assert = require('node:assert/strict');
const { inspectHistoryGaps, summarizeHistoryGap } = require('./chatHistoryGapEvidence');

const events = [
  { _id: 'event-personal', aggregateId: 'message-missing', sequence: 4, status: 'published' },
  { _id: 'event-duplicate', aggregateId: 'message-missing', sequence: 4 },
  { _id: 'event-conflict', aggregateId: 'message-other', sequence: 5 },
  { _id: 'event-shared', aggregateId: 'message-deletion-signal', sequence: 7, audienceType: 'active_conversation_members', status: 'published', syncCursor: 10 },
  { _id: 'event-invalid', aggregateId: 'message-invalid', sequence: '6' },
  { _id: 'event-outside', aggregateId: 'message-outside', sequence: 8 },
].map(event => ({ ...event, conversation: 'fixture-conversation' }));

const result = summarizeHistoryGap({
  lastSequence: 7,
  latestSequence: 3,
  events,
  storedMessages: [{ _id: 'message-other', conversation: 'different-fixture-conversation', sequence: 5 }],
  replaySources: new Set(['event-personal']),
  deleteTargets: new Set(['message-deletion-signal']),
});
assert.deepEqual(result, {
  tailSlots: 4,
  tailSlotsWithCreation: 3,
  creationRowsWithoutValidSequence: 1,
  creationRowsWithMissingMessage: 3,
  creationRowsWithConflictingMessage: 1,
  missingMessageRowsWithPublishedOutbox: 2,
  missingMessageRowsWithRetainedReplay: 2,
  missingMessageRowsWithDeleteSignal: 1,
});
assert.doesNotMatch(JSON.stringify(result), /fixture|event-personal|message-missing/);
console.log('History gap evidence grouping separates conflicting rows, duplicate witnesses, replay and delete signals.');

const checkMongo = async () => {
  require('dotenv').config();
  if (!process.env.MONGODB_URI || process.env.NODE_ENV === 'production') throw new Error('A non-production MongoDB is required');
  const mongoose = require('mongoose');
  const { randomInt, randomUUID } = require('node:crypto');
  const Conversation = require('../models/Conversation');
  const Message = require('../models/Message');
  const ChatOutboxEvent = require('../models/ChatOutboxEvent');
  const SyncEvent = require('../models/SyncEvent');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });
  const id = () => new mongoose.Types.ObjectId();
  const [conversation, survivor, missingA, missingB, replayId, sender, receiver] = Array.from({ length: 7 }, id);
  const fixtures = [
    { aggregateId: missingA, eventType: 'message.created', payload: { sequence: 2, fixtureContent: 'exclude-this-fixture' } },
    { aggregateId: missingB, eventType: 'message.created', conversationSequence: 3, payload: {} },
    { aggregateId: missingB, eventType: 'message.deleted', payload: {} },
  ].map(event => ({ ...event, _id: id(), eventId: `qa-gap-${randomUUID()}`, conversation, aggregateType: 'message', status: 'published' }));
  try {
    await Conversation.collection.insertOne({ _id: conversation, type: 'direct', lastSequence: 4 });
    await Message.collection.insertOne({ _id: survivor, conversation, sequence: 1, sender, receiver, clientMessageId: `qa-gap-${randomUUID()}`, createdAt: new Date() });
    await ChatOutboxEvent.create(fixtures);
    await SyncEvent.create({ _id: replayId, user: receiver, conversation, cursor: Number.MAX_SAFE_INTEGER - randomInt(1, 2 ** 40), sourceOutboxEvent: fixtures[0]._id, eventType: 'message.created' });
    const evidence = await inspectHistoryGaps([conversation], 5000);
    assert.deepEqual(evidence, {
      sampledConversations: 1, stillAhead: 1, changedOrUnavailable: 0, truncatedCreationSamples: 0,
      tailSlots: 3, tailSlotsWithCreation: 2, creationRowsWithoutValidSequence: 0,
      creationRowsWithMissingMessage: 2, creationRowsWithConflictingMessage: 0,
      missingMessageRowsWithPublishedOutbox: 2, missingMessageRowsWithRetainedReplay: 1,
      missingMessageRowsWithDeleteSignal: 1, tailSlotsWithoutSampledCreation: 1,
    });
    assert.equal((await Conversation.findById(conversation).select('lastSequence').lean()).lastSequence, 4);
    assert.equal(await ChatOutboxEvent.countDocuments({ _id: { $in: fixtures.map(row => row._id) } }), 3);
    console.log('MongoDB snapshot classified known missing-message evidence without changing the fixtures.');
  } finally {
    try {
      await SyncEvent.deleteOne({ _id: replayId });
      await ChatOutboxEvent.deleteMany({ _id: { $in: fixtures.map(row => row._id) } });
      await Message.deleteOne({ _id: survivor });
      await Conversation.deleteOne({ _id: conversation });
    } finally {
      await mongoose.disconnect();
    }
  }
};

if (process.argv.includes('--integration')) checkMongo().catch(error => {
  console.error('[history-gap-evidence-test] Failed:', error.message);
  process.exitCode = 1;
});
