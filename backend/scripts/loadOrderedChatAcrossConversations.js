#!/usr/bin/env node

const assert = require('assert/strict');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const mongoose = require('mongoose');

const fixtureUri = process.env.CHAT_DISTRIBUTED_LOAD_MONGODB_URI;
if (process.env.NODE_ENV === 'production' || !fixtureUri || !process.argv.includes('--confirm-isolated')) {
  console.error('[distributed-chat-load] Use a dedicated CHAT_DISTRIBUTED_LOAD_MONGODB_URI and --confirm-isolated outside production');
  process.exit(1);
}
process.env.CHAT_PHASE2_PUSH_ENABLED = 'false';

const User = require('../models/User');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatSequenceCounter = require('../models/ChatSequenceCounter');
const SyncEvent = require('../models/SyncEvent');
const { ensureDirectConversation } = require('../services/conversationFoundationService');
const { buildDirectConversationKey } = require('../utils/conversationIdentity');
const { sendDirectTextCommand } = require('../services/orderedMessageCommandService');
const { processChatOutboxBatch } = require('../services/chatOutboxProcessor');

const readPositiveInteger = (name, fallback, maximum) => {
  const value = Number(process.env[name] || fallback);
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new Error(`${name} must be from 1 to ${maximum}`);
  return value;
};

const messageCount = readPositiveInteger('CHAT_DISTRIBUTED_LOAD_MESSAGE_COUNT', 100, 10000);
const conversationCount = Math.min(messageCount, readPositiveInteger('CHAT_DISTRIBUTED_LOAD_CONVERSATION_COUNT', 25, 500));
const concurrency = readPositiveInteger('CHAT_DISTRIBUTED_LOAD_CONCURRENCY', 50, 500);
const profilePublication = process.env.CHAT_DISTRIBUTED_LOAD_PROFILE_PUBLICATION === 'true';
const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
const cleanup = { users: [], directKeys: [] };
const commandTimings = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const percentile = (values, fraction) => {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)] || 0;
};

const measurePublicationCommands = async work => {
  if (!profilePublication) return { result: await work() };
  const client = mongoose.connection.getClient();
  const outbox = ChatOutboxEvent.collection.name;
  const replay = SyncEvent.collection.name;
  const counter = ChatSequenceCounter.collection.name;
  const pending = new Map();
  const stages = new Map();
  const onStart = ({ commandName, command, requestId }) => {
    // Retain only fixed labels, never the Mongo command or reply.
    let stage = 'other';
    if (commandName === 'commitTransaction') stage = 'commit';
    else if (commandName === 'abortTransaction') stage = 'abort';
    else if (commandName === 'findAndModify' && command.findAndModify === outbox) stage = 'claim';
    else if (commandName === 'findAndModify' && command.findAndModify === counter) stage = 'allocateCursor';
    else if (commandName === 'find' && command.find === replay) stage = 'readReplay';
    else if (commandName === 'insert' && command.insert === replay) stage = 'writeReplay';
    else if (commandName === 'update' && command.update === outbox) stage = 'updateOutbox';
    else if (commandName === 'find' && command.find === outbox) stage = 'readOutbox';
    else if (commandName === 'aggregate' && command.aggregate === outbox) stage = 'countPublished';
    pending.set(requestId, stage);
  };
  const onFinish = ({ requestId, duration }, failed) => {
    const stage = pending.get(requestId);
    if (!stage) return;
    pending.delete(requestId);
    if (!stages.has(stage)) stages.set(stage, { durations: [], failed: 0 });
    const row = stages.get(stage);
    if (Number.isFinite(duration)) row.durations.push(duration);
    if (failed) row.failed += 1;
  };
  const onSuccess = event => onFinish(event, false);
  const onFailure = event => onFinish(event, true);
  client.on('commandStarted', onStart);
  client.on('commandSucceeded', onSuccess);
  client.on('commandFailed', onFailure);
  try {
    const result = await work();
    const commands = Object.fromEntries([...stages].map(([stage, { durations, failed }]) => [stage, {
      count: durations.length, failed,
      totalMs: Number(durations.reduce((sum, duration) => sum + duration, 0).toFixed(2)),
      p95Ms: Number(percentile(durations, 0.95).toFixed(2)),
    }]));
    return { result, commands };
  } finally {
    client.off('commandStarted', onStart);
    client.off('commandSucceeded', onSuccess);
    client.off('commandFailed', onFailure);
  }
};

const waitForFanout = async (eventIds, timeoutMs = 60000) => {
  const deadline = Date.now() + timeoutMs;
  let failedAttempts = 0;
  while (Date.now() < deadline) {
    const batch = await processChatOutboxBatch(null, undefined, { eventIds });
    failedAttempts += batch.failed;
    const published = await ChatOutboxEvent.countDocuments({ _id: { $in: eventIds }, status: 'published' });
    if (published === eventIds.length) return failedAttempts;
    await wait(100);
  }
  throw new Error(`Fixture outbox did not finish publishing before the deadline (${failedAttempts} failed attempts)`);
};

const clean = async () => {
  if (cleanup.directKeys.length) {
    const conversations = await Conversation.find({ type: 'direct', directKey: { $in: cleanup.directKeys }, createdBy: cleanup.users[0] }).select('_id').lean();
    const conversationScope = { conversation: { $in: conversations.map(row => row._id) } };
    const outbox = await ChatOutboxEvent.find(conversationScope).select('_id').lean();
    await SyncEvent.deleteMany({ sourceOutboxEvent: { $in: outbox.map(row => row._id) } });
    await ChatOutboxEvent.deleteMany(conversationScope);
    await ChatMessageSearchIndex.deleteMany(conversationScope);
    await Message.deleteMany(conversationScope);
    await ConversationMember.deleteMany(conversationScope);
    await Conversation.deleteMany({ _id: conversationScope.conversation });
  }
  if (cleanup.users.length) await User.deleteMany({ _id: { $in: cleanup.users }, username: new RegExp(`^qa_dist_${runId}_`) });
};

const finishBatch = async work => {
  const settled = await Promise.allSettled(work);
  const failed = settled.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
  return settled.map(result => result.value);
};

const run = async () => {
  await mongoose.connect(fixtureUri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 15000, monitorCommands: profilePublication });
  const password = await bcrypt.hash(`Strong-${runId}-Distributed!A1`, 10);
  const now = new Date();
  const users = Array.from({ length: conversationCount + 1 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(), username: `qa_dist_${runId}_${index}`,
    password, isActive: true, blockedUsers: [], authVersion: 0, createdAt: now, updatedAt: now,
  }));
  cleanup.users.push(...users.map(user => user._id));
  const sender = users[0];
  cleanup.directKeys.push(...users.slice(1).map(receiver => buildDirectConversationKey(sender._id, receiver._id)));
  await User.collection.insertMany(users, { ordered: true });
  const conversations = [];
  for (let start = 1; start < users.length; start += 10) {
    const batch = await finishBatch(users.slice(start, start + 10).map(receiver => (
      ensureDirectConversation({ leftUserId: sender._id, rightUserId: receiver._id })
    )));
    conversations.push(...batch);
  }

  const results = [];
  const startedAt = process.hrtime.bigint();
  for (let start = 0; start < messageCount; start += concurrency) {
    const end = Math.min(messageCount, start + concurrency);
    const batch = await finishBatch(Array.from({ length: end - start }, (_, offset) => {
      const index = start + offset;
      const conversationIndex = index % conversationCount;
      return sendDirectTextCommand({
        senderId: sender._id, receiverId: users[conversationIndex + 1]._id,
        content: `Distributed ordered load ${index + 1}`,
        clientMessageId: `dist:${runId}:${index + 1}`, senderDeviceId: `dist-device:${runId}`,
        silent: true,
        onTiming: timing => commandTimings.push(timing),
      });
    }));
    results.push(...batch);
  }
  const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
  const messages = new Map(results.map(({ message }) => [String(message._id), message]));
  assert.equal(messages.size, messageCount);
  const stored = await Message.find({ conversation: { $in: conversations.map(conversation => conversation._id) } })
    .select('_id conversation sequence').lean();
  assert.equal(stored.length, messageCount);
  assert.ok(stored.every(row => row.sequence === messages.get(String(row._id))?.sequence), 'Accepted message is missing or has a different stored sequence');
  for (const conversation of conversations) {
    const sequences = results.filter(result => String(result.message.conversation) === String(conversation._id))
      .map(result => result.message.sequence).sort((left, right) => left - right);
    assert.deepEqual(sequences, Array.from({ length: sequences.length }, (_, index) => index + 1));
  }
  const outbox = await ChatOutboxEvent.find({ aggregateType: 'message', aggregateId: { $in: [...messages.keys()] }, eventType: 'message.created' })
    .select('_id aggregateId').lean();
  assert.equal(outbox.length, messageCount);
  assert.equal(new Set(outbox.map(event => String(event.aggregateId))).size, messageCount);
  const eventIds = outbox.map(event => event._id);
  const publishStartedAt = process.hrtime.bigint();
  const { result: publishFailedAttempts, commands: publishCommandProfile } = await measurePublicationCommands(() => waitForFanout(eventIds));
  const publishDrainMs = Number(process.hrtime.bigint() - publishStartedAt) / 1e6;
  const replay = await SyncEvent.find({ sourceOutboxEvent: { $in: eventIds } }).select('sourceOutboxEvent user conversation entityId cursor').lean();
  assert.equal(replay.length, messageCount * 2);
  const eventMessages = new Map(outbox.map(event => [String(event._id), messages.get(String(event.aggregateId))]));
  const recipients = new Map();
  for (const row of replay) {
    const eventId = String(row.sourceOutboxEvent);
    const message = eventMessages.get(eventId);
    const user = String(row.user);
    const seen = recipients.get(eventId) || new Set();
    assert.ok(String(row.entityId) === String(message._id) && String(row.conversation) === String(message.conversation), 'Replay row does not correspond to the accepted message');
    assert.ok(!seen.has(user) && [String(message.sender), String(message.receiver)].includes(user), 'Replay audience is wrong or duplicated');
    assert.ok(Number.isSafeInteger(row.cursor) && row.cursor > 0, 'Replay row has an invalid cursor');
    seen.add(user);
    recipients.set(eventId, seen);
  }
  assert.equal(new Set(replay.map(row => row.cursor)).size, replay.length);
  const timingSummary = {};
  for (const name of Object.keys(commandTimings[0] || {})) {
    const values = commandTimings.map(timing => timing[name]).filter(Number.isFinite);
    timingSummary[name] = {
      p50: Number(percentile(values, 0.5).toFixed(2)),
      p95: Number(percentile(values, 0.95).toFixed(2)),
      p99: Number(percentile(values, 0.99).toFixed(2)),
    };
  }
  return {
    result: 'ordered chat service load and replay probe passed', evidenceScope: 'non-production service and MongoDB only',
    messageCount, conversationCount, concurrency,
    elapsedMs: Number(elapsedMs.toFixed(2)),
    messagesPerSecond: Number((messageCount / (elapsedMs / 1000)).toFixed(2)),
    outboxEvents: outbox.length, syncEvents: replay.length, publishFailedAttempts,
    publishDrainMs: Number(publishDrainMs.toFixed(2)),
    publishedMessagesPerSecond: Number((messageCount / (publishDrainMs / 1000)).toFixed(2)),
    ...(publishCommandProfile ? { publishCommandProfile } : {}),
    timingMs: timingSummary,
  };
};

let report;
run()
  .then(result => { report = result; })
  .catch(error => {
    console.error('[distributed-chat-load] Failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await clean().catch(error => {
      console.error('[distributed-chat-load] Cleanup failed:', error.message);
      process.exitCode = 1;
    });
    await mongoose.disconnect().catch(() => {});
    if (!process.exitCode) console.log(JSON.stringify(report, null, 2));
  });
