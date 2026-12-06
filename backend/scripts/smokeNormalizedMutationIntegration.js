#!/usr/bin/env node

const assert = require('assert/strict');
const crypto = require('crypto');
const path = require('path');
const dotenv = require('dotenv');
const mongoose = require('mongoose');

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });
process.env.CHAT_NORMALIZED_MUTATIONS_DUAL_WRITE = 'true';

const User = require('../models/User');
const Message = require('../models/Message');
const MessageReaction = require('../models/MessageReaction');
const ConversationPin = require('../models/ConversationPin');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ReadCursor = require('../models/ReadCursor');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const SyncEvent = require('../models/SyncEvent');
const controller = require('../controllers/messageController');
const chatSyncController = require('../controllers/chatSyncController');
const { sendDirectTextCommand } = require('../services/orderedMessageCommandService');

const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
const cleanup = { users: [], messages: [], conversations: [], outbox: [] };

const invoke = async (handler, req, expectedStatus = 200) => {
  const result = { statusCode: 200, body: null };
  const res = {
    status(code) { result.statusCode = code; return this; },
    json(body) { result.body = body; return this; },
  };
  await handler(req, res);
  assert.equal(result.statusCode, expectedStatus, JSON.stringify(result.body));
  return result.body;
};

const clean = async () => {
  if (cleanup.messages.length) {
    const outbox = await ChatOutboxEvent.find({ aggregateId: { $in: cleanup.messages } }).select('_id').lean();
    cleanup.outbox.push(...outbox.map(item => item._id));
    await Promise.all([
      MessageReaction.deleteMany({ message: { $in: cleanup.messages } }),
      ConversationPin.deleteMany({ message: { $in: cleanup.messages } }),
    ]);
  }
  if (cleanup.outbox.length) await SyncEvent.deleteMany({ sourceOutboxEvent: { $in: cleanup.outbox } });
  if (cleanup.outbox.length) await ChatOutboxEvent.deleteMany({ _id: { $in: cleanup.outbox } });
  if (cleanup.messages.length) await Message.deleteMany({ _id: { $in: cleanup.messages } });
  if (cleanup.conversations.length) {
    await ReadCursor.deleteMany({ conversation: { $in: cleanup.conversations } });
    await ConversationMember.deleteMany({ conversation: { $in: cleanup.conversations } });
    await Conversation.deleteMany({ _id: { $in: cleanup.conversations } });
  }
  if (cleanup.users.length) await User.deleteMany({ _id: { $in: cleanup.users }, username: /^qa_mutation_/ });
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') throw new Error('Synthetic mutation integration is disabled in production');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });
  const users = await User.create([
    { username: `qa_mutation_${runId}_a`, password: `Strong-${runId}-Password!A1` },
    { username: `qa_mutation_${runId}_b`, password: `Strong-${runId}-Password!B2` },
    { username: `qa_mutation_${runId}_c`, password: `Strong-${runId}-Password!C3` },
  ]);
  cleanup.users.push(...users.map(user => user._id));
  const sent = await sendDirectTextCommand({
    senderId: users[0]._id, receiverId: users[1]._id,
    content: 'Normalized mutation integration probe',
    clientMessageId: `mutation:${runId}:1`, senderDeviceId: `mutation-device:${runId}`,
  });
  cleanup.messages.push(sent.message._id);
  cleanup.conversations.push(sent.message.conversation);
  for (const sequence of [2, 3]) {
    const extra = await sendDirectTextCommand({
      senderId: users[0]._id, receiverId: users[1]._id,
      content: `Cursor integration probe ${sequence}`,
      clientMessageId: `mutation:${runId}:${sequence}`, senderDeviceId: `mutation-device:${runId}`,
    });
    cleanup.messages.push(extra.message._id);
  }
  const otherConversationMessage = await sendDirectTextCommand({
    senderId: users[2]._id, receiverId: users[1]._id,
    content: 'Second conversation pagination probe',
    clientMessageId: `mutation:${runId}:other:1`, senderDeviceId: `mutation-device:${runId}:other`,
  });
  cleanup.messages.push(otherConversationMessage.message._id);
  cleanup.conversations.push(otherConversationMessage.message.conversation);

  const historyReq = { params: { userId: String(users[1]._id) }, user: { _id: users[0]._id }, query: { limit: '2' } };
  const firstPage = await invoke(controller.getMessages, historyReq);
  assert.deepEqual(firstPage.messages.map(message => message.sequence), [2, 3]);
  assert.equal(firstPage.pagination.hasMore, true);
  assert.ok(firstPage.pagination.nextCursor);
  assert.ok(firstPage.messages.every(message => String(message.conversation) === String(sent.message.conversation)));
  const secondPage = await invoke(controller.getMessages, {
    ...historyReq, query: { limit: '2', cursor: firstPage.pagination.nextCursor },
  });
  assert.deepEqual(secondPage.messages.map(message => message.sequence), [1]);
  assert.equal(secondPage.pagination.hasMore, false);
  await invoke(controller.getMessages, { ...historyReq, query: { cursor: 'invalid' } }, 400);

  const conversationPageOne = await invoke(controller.getConversations, {
    user: { _id: users[1]._id }, query: { limit: '1' },
  });
  assert.equal(conversationPageOne.conversations.length, 1);
  assert.equal(conversationPageOne.pagination.hasMore, true);
  const conversationPageTwo = await invoke(controller.getConversations, {
    user: { _id: users[1]._id }, query: { limit: '1', cursor: conversationPageOne.pagination.nextCursor },
  });
  assert.equal(conversationPageTwo.conversations.length, 1);
  assert.notEqual(String(conversationPageOne.conversations[0].user._id), String(conversationPageTwo.conversations[0].user._id));
  await invoke(controller.getConversations, { user: { _id: users[1]._id }, query: { cursor: 'invalid' } }, 400);

  const unreadBefore = await invoke(controller.getConversations, { user: { _id: users[1]._id }, query: {} });
  const directBefore = unreadBefore.conversations.find(item => String(item.lastMessage?.conversation) === String(sent.message.conversation));
  assert.equal(directBefore.unreadCount, 3);
  const readAck = await invoke(chatSyncController.updateConversationReadCursor, {
    user: { _id: users[1]._id }, body: { conversationId: sent.message.conversation, sequence: 2 },
  });
  assert.equal(readAck.cursor.readSequence, 2);
  const staleAck = await invoke(chatSyncController.updateConversationReadCursor, {
    user: { _id: users[1]._id }, body: { conversationId: sent.message.conversation, sequence: 1 },
  });
  assert.equal(staleAck.cursor.readSequence, 2);
  const unreadAfter = await invoke(controller.getConversations, { user: { _id: users[1]._id }, query: {} });
  const directAfter = unreadAfter.conversations.find(item => String(item.lastMessage?.conversation) === String(sent.message.conversation));
  assert.equal(directAfter.unreadCount, 1);

  const baseReq = { params: { messageId: String(sent.message._id) }, user: { _id: users[0]._id } };

  await invoke(controller.addReaction, { ...baseReq, body: { emoji: '👍' } });
  let [message, reaction] = await Promise.all([
    Message.findById(sent.message._id).select('reactions').lean(),
    MessageReaction.findOne({ message: sent.message._id, user: users[0]._id }).lean(),
  ]);
  assert.equal(message.reactions.length, 1);
  assert.equal(reaction.emoji, '👍');

  await invoke(controller.pinMessage, { ...baseReq, body: { duration: 1 } });
  let pin = await ConversationPin.findOne({ message: sent.message._id, pinnedBy: users[0]._id }).lean();
  message = await Message.findById(sent.message._id).select('pinnedBy').lean();
  assert.equal(message.pinnedBy.length, 1);
  assert.equal(pin.scope, 'personal');
  assert.ok(pin.expiresAt instanceof Date);

  await invoke(controller.removeReaction, { ...baseReq, body: {} });
  await invoke(controller.unpinMessage, { ...baseReq, body: {} });
  const [finalMessage, reactionCount, pinCount] = await Promise.all([
    Message.findById(sent.message._id).select('reactions pinnedBy').lean(),
    MessageReaction.countDocuments({ message: sent.message._id }),
    ConversationPin.countDocuments({ message: sent.message._id }),
  ]);
  assert.equal(finalMessage.reactions.length, 0);
  assert.equal(finalMessage.pinnedBy.length, 0);
  assert.equal(reactionCount, 0);
  assert.equal(pinCount, 0);
  console.log('normalized mutation dual-write integration smoke ok');
};

run()
  .catch(error => {
    console.error('[normalized-mutation-integration] Failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await clean().catch(error => {
      console.error('[normalized-mutation-integration] Cleanup failed:', error.message);
      process.exitCode = 1;
    });
    await mongoose.disconnect().catch(() => {});
  });
