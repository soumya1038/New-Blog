#!/usr/bin/env node

const assert = require('assert/strict');
const crypto = require('crypto');
const path = require('path');
const dotenv = require('dotenv');
const mongoose = require('mongoose');

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';

const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const SyncEvent = require('../models/SyncEvent');
const User = require('../models/User');
const { processChatOutboxBatch } = require('../services/chatOutboxProcessor');
const { sendDirectTextCommand } = require('../services/orderedMessageCommandService');
const { buildDirectConversationKey } = require('../utils/conversationIdentity');
const { runChannelTransaction } = require('../services/channelFoundationService');
const { runBotTransaction } = require('../services/botFoundationService');
const { runGroupMembershipTransaction } = require('../services/groupMembershipFoundationService');

const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
const usernamePrefix = `qa_chat_${runId}`;
const cleanup = { userIds: [], conversationIds: [], messageIds: [], outboxIds: [] };
const directKeys = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const expectMajorityCommit = async command => {
  const client = mongoose.connection.getClient();
  const concerns = [];
  const observe = event => {
    if (event.commandName === 'commitTransaction') concerns.push(event.command.writeConcern);
  };
  client.on('commandStarted', observe);
  let result;
  try {
    result = await command();
  } finally {
    client.off('commandStarted', observe);
  }
  assert.ok(concerns.length, 'No transaction commit was observed');
  assert.ok(concerns.every(concern => concern?.w === 'majority' && concern.j === true && concern.wtimeout === 5000),
    'Commit must require majority and preserve the configured journaling/timeout');
  return result;
};

const readPositiveInteger = (name, fallback) => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
};

const totalMessageCount = readPositiveInteger('CHAT_INTEGRATION_MESSAGE_COUNT', 11);
const concurrency = readPositiveInteger('CHAT_INTEGRATION_CONCURRENCY', 10);
const fanoutTimeoutMs = readPositiveInteger('CHAT_INTEGRATION_FANOUT_TIMEOUT_MS', 60000);

const waitForSyncFanout = async (outboxIds, expectedEvents, timeoutMs = fanoutTimeoutMs) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await ChatOutboxEvent.updateMany(
      { _id: { $in: outboxIds }, status: 'failed' },
      { $set: { nextAttemptAt: new Date() } }
    );
    await processChatOutboxBatch(null, undefined, { eventIds: outboxIds });
    const counts = await SyncEvent.aggregate([
      { $match: { sourceOutboxEvent: { $in: outboxIds.map(id => new mongoose.Types.ObjectId(id)) } } },
      { $group: { _id: '$sourceOutboxEvent', count: { $sum: 1 } } },
    ]);
    if (counts.length === expectedEvents && counts.every(item => item.count === 2)) return counts;
    await wait(100);
  }
  return SyncEvent.aggregate([
    { $match: { sourceOutboxEvent: { $in: outboxIds.map(id => new mongoose.Types.ObjectId(id)) } } },
    { $group: { _id: '$sourceOutboxEvent', count: { $sum: 1 } } },
  ]);
};

const cleanSyntheticRecords = async () => {
  if (directKeys.length) {
    const conversations = await Conversation.find({
      directKey: { $in: directKeys }, createdBy: { $in: cleanup.userIds },
    }).select('_id').lean();
    cleanup.conversationIds.push(...conversations.map(row => row._id));
  }
  if (cleanup.conversationIds.length) {
    const syntheticMessages = await Message.find({ conversation: { $in: cleanup.conversationIds } }).select('_id').lean();
    cleanup.messageIds.push(...syntheticMessages.map(message => message._id));
    const syntheticOutbox = await ChatOutboxEvent.find({ aggregateId: { $in: cleanup.messageIds } }).select('_id').lean();
    cleanup.outboxIds.push(...syntheticOutbox.map(event => event._id));
  }
  cleanup.messageIds = [...new Set(cleanup.messageIds.map(String))];
  cleanup.outboxIds = [...new Set(cleanup.outboxIds.map(String))];
  if (cleanup.outboxIds.length) await SyncEvent.deleteMany({ sourceOutboxEvent: { $in: cleanup.outboxIds } });
  if (cleanup.outboxIds.length) await ChatOutboxEvent.deleteMany({ _id: { $in: cleanup.outboxIds } });
  if (cleanup.messageIds.length) await Message.deleteMany({ _id: { $in: cleanup.messageIds } });
  if (cleanup.conversationIds.length) {
    await ChatMessageSearchIndex.deleteMany({ conversation: { $in: cleanup.conversationIds } });
    await ConversationMember.deleteMany({ conversation: { $in: cleanup.conversationIds } });
    await Conversation.deleteMany({ _id: { $in: cleanup.conversationIds } });
  }
  if (cleanup.userIds.length) await User.deleteMany({ _id: { $in: cleanup.userIds }, username: /^qa_chat_/ });
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') throw new Error('Synthetic chat integration smoke is disabled in production');
  await mongoose.connect(process.env.MONGODB_URI, {
    autoIndex: false, autoCreate: false, monitorCommands: true,
    writeConcern: { w: 1, journal: true, wtimeoutMS: 5000 },
  });
  assert.equal(mongoose.connection.getClient().writeConcern?.w, 1, 'Fixture must use a weaker connection default');
  const users = await User.create([
    { username: `${usernamePrefix}_a`, password: `Strong-${runId}-Password!A1` },
    { username: `${usernamePrefix}_b`, password: `Strong-${runId}-Password!B2` },
  ]);
  cleanup.userIds.push(...users.map(user => user._id));
  const missingUserId = new mongoose.Types.ObjectId();
  directKeys.push(buildDirectConversationKey(users[0]._id, users[1]._id), buildDirectConversationKey(users[1]._id, missingUserId));

  const command = {
    senderId: users[0]._id,
    receiverId: users[1]._id,
    content: 'Phase 1 ordered integration probe',
    clientMessageId: `integration:${runId}:1`,
    senderDeviceId: `integration-device:${runId}`,
    silent: true,
  };
  const first = await expectMajorityCommit(() => sendDirectTextCommand(command));
  cleanup.messageIds.push(first.message._id);
  cleanup.conversationIds.push(first.message.conversation);
  assert.equal(first.idempotentReplay, false);
  assert.equal(first.message.sequence, 1);
  for (const transaction of [runChannelTransaction, runBotTransaction, runGroupMembershipTransaction]) {
    const found = await expectMajorityCommit(() => transaction(session => (
      Conversation.exists({ _id: first.message.conversation }).session(session)
    )));
    assert.ok(found);
  }
  const members = await ConversationMember.find({ conversation: first.message.conversation, status: 'active' }).select('user').lean();
  assert.deepEqual(members.map(member => String(member.user)).sort(), users.map(user => String(user._id)).sort());

  const reversedCommand = {
    ...command, senderId: command.receiverId, receiverId: command.senderId,
    clientMessageId: `integration:${runId}:denied`,
  };
  const recipientScope = { _id: users[1]._id, username: `${usernamePrefix}_b` };
  await User.updateOne(recipientScope, { $set: { blockedUsers: [users[0]._id] } });
  await assert.rejects(() => sendDirectTextCommand(command), { statusCode: 403, code: 'BLOCKED_BY_RECEIVER' });
  await assert.rejects(() => sendDirectTextCommand(reversedCommand), { statusCode: 403, code: 'RECEIVER_BLOCKED' });
  await User.updateOne(recipientScope, { $set: { blockedUsers: [], suspendedUntil: new Date(Date.now() + 60000) } });
  await assert.rejects(() => sendDirectTextCommand(reversedCommand), { statusCode: 403, code: 'ACCOUNT_RESTRICTED' });
  await User.updateOne(recipientScope, { $set: { suspendedUntil: null, isActive: false } });
  await assert.rejects(() => sendDirectTextCommand(reversedCommand), { statusCode: 404, code: 'USER_NOT_FOUND' });
  await User.updateOne(recipientScope, { $set: { isActive: true } });
  await assert.rejects(() => sendDirectTextCommand({ ...reversedCommand, receiverId: missingUserId }), {
    statusCode: 404, code: 'USER_NOT_FOUND',
  });
  assert.equal(await Message.countDocuments({ conversation: first.message.conversation }), 1);
  assert.equal(await ChatOutboxEvent.countDocuments({ conversation: first.message.conversation }), 1);
  assert.equal((await Conversation.findById(first.message.conversation).select('lastSequence').lean()).lastSequence, 1);

  const replay = await sendDirectTextCommand(command);
  assert.equal(replay.idempotentReplay, true);
  assert.equal(String(replay.message._id), String(first.message._id));
  assert.equal(await Message.countDocuments({ conversation: first.message.conversation }), 1);

  const outbox = await ChatOutboxEvent.find({ aggregateId: first.message._id }).select('_id status').lean();
  assert.equal(outbox.length, 1);
  cleanup.outboxIds.push(outbox[0]._id);
  const firstSyncCounts = await waitForSyncFanout([outbox[0]._id], 1);
  assert.equal(firstSyncCounts.length, 1);
  assert.equal(firstSyncCounts[0].count, 2);

  const sent = [first];
  const sendStartedAt = process.hrtime.bigint();
  for (let start = 2; start <= totalMessageCount; start += concurrency) {
    const end = Math.min(totalMessageCount, start + concurrency - 1);
    const batch = await Promise.all(Array.from({ length: end - start + 1 }, (_, offset) => {
      const sequence = start + offset;
      return sendDirectTextCommand({
        ...command,
        content: `Concurrent ordered message ${sequence}`,
        clientMessageId: `integration:${runId}:${sequence}`,
      });
    }));
    sent.push(...batch);
    cleanup.messageIds.push(...batch.map(result => result.message._id));
  }
  const sendElapsedMs = Number(process.hrtime.bigint() - sendStartedAt) / 1e6;
  const measuredMessageCount = Math.max(0, totalMessageCount - 1);
  const messagesPerSecond = measuredMessageCount === 0 ? 0 : measuredMessageCount / (sendElapsedMs / 1000);
  const sequences = sent.map(result => result.message.sequence).sort((left, right) => left - right);
  assert.deepEqual(sequences, Array.from({ length: totalMessageCount }, (_, index) => index + 1));
  assert.equal(await Message.countDocuments({ conversation: first.message.conversation }), totalMessageCount);
  const allOutbox = await ChatOutboxEvent.find({ aggregateId: { $in: cleanup.messageIds } }).select('_id').lean();
  cleanup.outboxIds.push(...allOutbox.map(event => event._id));
  assert.equal(allOutbox.length, totalMessageCount, `Expected ${totalMessageCount} outbox events; found ${allOutbox.length}`);
  const syncCounts = await waitForSyncFanout(cleanup.outboxIds, totalMessageCount);
  const incomplete = syncCounts.filter(item => item.count !== 2);
  const incompleteDiagnostics = [];
  for (const item of incomplete) {
    const event = await ChatOutboxEvent.findById(item._id).select('+payload status attempts lastErrorCode').lean();
    incompleteDiagnostics.push({ id: String(item._id), count: item.count, event });
  }
  assert.equal(syncCounts.length, totalMessageCount, `Expected sync rows for ${totalMessageCount} outbox events; found ${syncCounts.length}`);
  assert.deepEqual(incomplete, [], `Incomplete per-user sync fan-out: ${JSON.stringify(incompleteDiagnostics)}`);

  console.log(JSON.stringify({
    result: 'ordered chat integration smoke ok',
    authorizationDenials: 5,
    verifiedMajorityCommitPaths: 4,
    totalMessageCount,
    concurrency,
    measuredMessageCount,
    sendElapsedMs: Number(sendElapsedMs.toFixed(2)),
    messagesPerSecond: Number(messagesPerSecond.toFixed(2)),
    outboxEvents: allOutbox.length,
    syncEvents: syncCounts.reduce((sum, item) => sum + item.count, 0),
  }, null, 2));
};

run()
  .catch(error => {
    console.error('[ordered-chat-integration] Failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanSyntheticRecords().catch(error => {
      console.error('[ordered-chat-integration] Cleanup failed:', error.message);
      process.exitCode = 1;
    });
    await mongoose.disconnect().catch(() => {});
  });
