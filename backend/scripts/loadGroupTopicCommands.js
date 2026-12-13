#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED = 'true';
process.env.CHAT_PHASE3_FORUM_TOPICS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_SCALE_ENABLED = 'true';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_SEARCH_HMAC_SECRET =
  process.env.CHAT_SEARCH_HMAC_SECRET || 'phase3-topic-load-search-secret-value';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationAttention = require('../models/ConversationAttention');
const ConversationMember = require('../models/ConversationMember');
const ConversationTopic = require('../models/ConversationTopic');
const ConversationTopicDraft = require('../models/ConversationTopicDraft');
const ConversationTopicPin = require('../models/ConversationTopicPin');
const ConversationTopicPreference = require('../models/ConversationTopicPreference');
const Group = require('../models/Group');
const GroupAdminAction = require('../models/GroupAdminAction');
const GroupServiceEvent = require('../models/GroupServiceEvent');
const Message = require('../models/Message');
const ReadCursor = require('../models/ReadCursor');
const User = require('../models/User');
const {
  reconcileNormalizedGroupState,
  runGroupMembershipTransaction,
} = require('../services/groupMembershipFoundationService');
const { createTopic } = require('../services/groupTopicService');
const { sendTopicTextCommand } = require('../services/orderedMessageCommandService');

const positiveInteger = (name, fallback, maximum) => {
  const parsed = Number(process.env[name] || fallback);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new Error(`${name} must be from 1 to ${maximum}`);
  }
  return parsed;
};
const messageCount = positiveInteger('CHAT_TOPIC_LOAD_MESSAGE_COUNT', 100, 5000);
const concurrency = Math.min(
  messageCount,
  positiveInteger('CHAT_TOPIC_LOAD_CONCURRENCY', 8, 100)
);
const memberCount = positiveInteger('CHAT_TOPIC_LOAD_MEMBER_COUNT', 10, 500);
const percentile = (values, fraction) => {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(sorted.length * fraction) - 1)
  )] || 0;
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Synthetic topic load is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const groupId = new mongoose.Types.ObjectId();
  const users = Array.from({ length: memberCount }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_topic_load_${runId}_${index}`,
    fullName: `QA Topic Load ${index}`,
    password: 'integration-only-not-a-login-secret',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  let conversationId = null;

  try {
    await User.collection.insertMany(users, { ordered: true });
    await runGroupMembershipTransaction(async session => {
      const group = new Group({
        _id: groupId,
        name: `QA topic load ${runId}`,
        createdBy: users[0]._id,
        owner: users[0]._id,
        members: users.map(user => user._id),
        admins: [users[0]._id],
      });
      await group.save({ session });
      const foundation = await reconcileNormalizedGroupState({ groupId, session });
      conversationId = foundation.conversation._id;
    });
    const topic = await createTopic({
      groupId,
      actorUserId: users[0]._id,
      title: `Topic load ${runId}`,
    });

    const durations = [];
    const results = [];
    const timingSamples = {};
    const startedAt = process.hrtime.bigint();
    let nextIndex = 0;
    const worker = async () => {
      while (true) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= messageCount) return;
        const commandStartedAt = process.hrtime.bigint();
        const result = await sendTopicTextCommand({
          senderId: users[index % users.length]._id,
          groupId,
          topicKey: topic.key,
          content: `Topic load message ${runId} ${index + 1}`,
          clientMessageId: `topic-load:${runId}:${index + 1}`,
          onTiming: timing => {
            for (const [name, value] of Object.entries(timing)) {
              if (!timingSamples[name]) timingSamples[name] = [];
              timingSamples[name].push(value);
            }
          },
        });
        durations.push(Number(process.hrtime.bigint() - commandStartedAt) / 1e6);
        results.push(result);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1e6;

    const messageIds = results.map(result => result.message._id);
    assert.equal(new Set(messageIds.map(String)).size, messageCount);
    const topicSequences = results
      .map(result => result.message.topicSequence)
      .sort((left, right) => left - right);
    assert.deepEqual(
      topicSequences,
      Array.from({ length: messageCount }, (_, index) => index + 1)
    );
    const storedTopic = await ConversationTopic.findById(topic.id).lean();
    const storedConversation = await Conversation.findById(conversationId).lean();
    assert.equal(storedTopic.lastSequence, messageCount);
    assert.equal(storedTopic.messageCount, messageCount);
    assert.equal(storedConversation.lastSequence, messageCount);
    assert.equal(
      await Message.countDocuments({
        conversation: conversationId,
        topic: topic.id,
      }),
      messageCount
    );
    assert.equal(
      await ChatOutboxEvent.countDocuments({
        conversation: conversationId,
        audienceType: 'active_conversation_members',
        'payload.topicKey': topic.key,
      }),
      messageCount
    );
    assert.equal(
      await ChatOutboxEvent.countDocuments({
        conversation: conversationId,
        'payload.memberIds.0': { $exists: true },
      }),
      0
    );
    assert.equal(
      await ChatMessageSearchIndex.countDocuments({
        conversation: conversationId,
        topicKey: topic.key,
      }),
      messageCount
    );

    const replaySample = Math.min(10, messageCount);
    for (let index = 0; index < replaySample; index += 1) {
      const replay = await sendTopicTextCommand({
        senderId: users[index % users.length]._id,
        groupId,
        topicKey: topic.key,
        content: `Topic load message ${runId} ${index + 1}`,
        clientMessageId: `topic-load:${runId}:${index + 1}`,
      });
      assert.equal(replay.idempotentReplay, true);
    }
    assert.equal(
      (await ConversationTopic.findById(topic.id).lean()).lastSequence,
      messageCount
    );
    assert.equal(
      (await Conversation.findById(conversationId).lean()).lastSequence,
      messageCount
    );
    const timingBreakdown = Object.fromEntries(
      Object.entries(timingSamples).map(([name, values]) => [
        name,
        {
          average: Number((values.reduce((total, value) => total + value, 0) / values.length).toFixed(2)),
          p50: Number(percentile(values, 0.5).toFixed(2)),
          p95: Number(percentile(values, 0.95).toFixed(2)),
          maximum: Number(Math.max(...values).toFixed(2)),
        },
      ])
    );

    console.log(JSON.stringify({
      result: 'group topic ordered command load ok',
      messageCount,
      memberCount,
      concurrency,
      elapsedMs: Number(elapsedMs.toFixed(2)),
      messagesPerSecond: Number((messageCount / (elapsedMs / 1000)).toFixed(2)),
      latencyMs: {
        p50: Number(percentile(durations, 0.5).toFixed(2)),
        p95: Number(percentile(durations, 0.95).toFixed(2)),
        p99: Number(percentile(durations, 0.99).toFixed(2)),
        maximum: Number(Math.max(...durations).toFixed(2)),
      },
      topicLastSequence: storedTopic.lastSequence,
      outboxEvents: messageCount,
      searchRows: messageCount,
      idempotentReplays: replaySample,
      timingBreakdown,
    }, null, 2));
  } finally {
    if (conversationId) {
      await ConversationAttention.deleteMany({ conversation: conversationId });
      await ConversationTopicPin.deleteMany({ conversation: conversationId });
      await ConversationTopicPreference.deleteMany({ conversation: conversationId });
      await ConversationTopicDraft.deleteMany({ conversation: conversationId });
      await ChatMessageSearchIndex.deleteMany({ conversation: conversationId });
      await ChatOutboxEvent.deleteMany({ conversation: conversationId });
      await GroupAdminAction.deleteMany({ conversation: conversationId });
      await GroupServiceEvent.deleteMany({ conversation: conversationId });
      await ReadCursor.deleteMany({ conversation: conversationId });
      await Message.deleteMany({ conversation: conversationId });
      await ConversationTopic.deleteMany({ conversation: conversationId });
      await ConversationMember.deleteMany({ conversation: conversationId });
      await Conversation.deleteOne({ _id: conversationId });
    }
    await Group.deleteOne({ _id: groupId });
    await User.deleteMany({ _id: { $in: users.map(user => user._id) } });
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[group-topic-load] Failed:', error);
  process.exitCode = 1;
});
