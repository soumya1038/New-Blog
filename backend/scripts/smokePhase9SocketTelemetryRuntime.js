#!/usr/bin/env node
const assert = require('assert/strict');
const mongoose = require('mongoose');

process.env.CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED = 'true';
process.env.CHAT_SOCKET_RECEIPT_ACK_ENABLED = 'true';
process.env.CHAT_SOCKET_RECEIPT_ACK_TIMEOUT_MS = '5000';
process.env.CHAT_PHASE2_PUSH_ENABLED = 'false';
process.env.CHAT_OUTBOX_BATCH_LIMIT = '3';
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const ChatSequenceCounter = require('../models/ChatSequenceCounter');
const ConversationMember = require('../models/ConversationMember');
const SyncEvent = require('../models/SyncEvent');
const {
  getChatOperationalSnapshot,
  resetChatOperationalTelemetryForTests,
} = require('../utils/chatOperationalTelemetry');
const {
  dispatchPersonalSyncEventsWithTelemetry,
  processChatOutboxBatch,
} = require('../services/chatOutboxProcessor');

resetChatOperationalTelemetryForTests();
const emissions = [];
const ackTimeouts = [];
const io = {
  to(room) {
    return {
      timeout(timeoutMs) {
        ackTimeouts.push(timeoutMs);
        return this;
      },
      emit(eventName, payload, acknowledge) {
        emissions.push({ room, eventName, payload });
        acknowledge?.(null, [{ status: 'received' }]);
      },
    };
  },
};

const checkPostCommitDispatchFailures = async () => {
  resetChatOperationalTelemetryForTests();
  const fixture = Array.from({ length: 3 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(), attempts: 1, status: 'processing', lockedAt: new Date(),
    createdAt: new Date(), conversation: new mongoose.Types.ObjectId(), conversationSequence: 1,
    audienceType: index === 1 ? 'active_conversation_members' : 'explicit_users',
    payload: { senderId: new mongoose.Types.ObjectId() },
  }));
  const query = resolve => {
    const chain = { maxTimeMS: async () => resolve() };
    for (const method of ['select', 'lean', 'sort', 'limit', 'session']) chain[method] = () => chain;
    return chain;
  };
  let cursor = 0;
  const pending = fixture.slice();
  const released = [];
  const durable = [];
  const hintCheckpoints = [];
  const warnings = [];
  const failHint = () => {
    const publication = getChatOperationalSnapshot().records.find(record => record.operation === 'outbox_delivery');
    hintCheckpoints.push({ durable: durable.slice(), measuredSuccess: publication?.outcomes.success });
    throw new Error('synthetic-private-dispatch-metadata');
  };
  const patch = (target, key, replacement) => {
    const original = target[key];
    target[key] = replacement;
    return () => { target[key] = original; };
  };
  const restores = [
    patch(console, 'warn', (...args) => warnings.push(args.join(' '))),
    patch(console, 'error', () => {}),
    patch(mongoose, 'startSession', async () => ({
      async withTransaction(work) {
        const result = await work();
        durable.push(this.eventId);
        return result;
      },
      async endSession() {},
    })),
    patch(ChatOutboxEvent, 'find', () => query(() => [])),
    patch(ChatOutboxEvent, 'findOneAndUpdate', () => query(() => pending.shift())),
    patch(SyncEvent, 'find', () => query(() => [])),
    patch(SyncEvent, 'insertMany', async () => {}),
    patch(ChatSequenceCounter, 'findOneAndUpdate', () => query(() => ({ value: ++cursor }))),
    patch(ChatOutboxEvent, 'updateOne', (filter, update, options) => query(() => {
      if (update.$set.status === 'failed') {
        released.push(filter._id);
        return { modifiedCount: 1 };
      }
      assert.equal(update.$set.status, 'published');
      if (filter._id === fixture[2]._id) return { modifiedCount: 0 };
      options.session.eventId = filter._id;
      return { modifiedCount: 1 };
    })),
    patch(ConversationMember, 'find', () => query(failHint)),
  ];
  try {
    const result = await processChatOutboxBatch({ to: failHint }, undefined, { eventIds: fixture.map(event => event._id) });
    assert.deepEqual(result, { skipped: false, processed: 2, failed: 1, syncEvents: 2 });
    assert.deepEqual(durable, [fixture[0]._id, fixture[1]._id]);
    assert.deepEqual(hintCheckpoints, [
      { durable: [fixture[0]._id], measuredSuccess: 1 },
      { durable: [fixture[0]._id, fixture[1]._id], measuredSuccess: 2 },
    ]);
    assert.deepEqual(released, [fixture[2]._id]);
    const { records } = getChatOperationalSnapshot();
    const publication = records.find(record => record.operation === 'outbox_delivery');
    const dispatch = records.find(record => record.operation === 'socket_dispatch');
    assert.equal(publication.outcomes.success, 2);
    assert.equal(publication.outcomes.server_error, 1);
    assert.equal(dispatch.outcomes.server_error, 2);
    assert.equal(warnings.filter(warning => warning.startsWith('[chat-outbox] Sync hint failed')).length, 2);
    assert.doesNotMatch(warnings.join(' '), /synthetic-private-dispatch-metadata/);
  } finally {
    restores.reverse().forEach(restore => restore());
    resetChatOperationalTelemetryForTests();
  }
};

Promise.resolve()
  .then(async () => {
    const count = await dispatchPersonalSyncEventsWithTelemetry(io, [
      { userId: 'private-account-a', cursor: 41 },
      { userId: 'private-account-b', cursor: 42 },
    ]);
    assert.equal(count, 2);
    assert.deepEqual(
      emissions.map(item => item.eventName),
      ['chat:sync:available', 'chat:sync:available']
    );
    assert.deepEqual(ackTimeouts, [5000, 5000]);
    const snapshot = getChatOperationalSnapshot();
    const dispatch = snapshot.records.find(record => (
      record.service === 'sockets'
      && record.operation === 'socket_dispatch'
    ));
    assert.equal(dispatch.total, 1);
    assert.equal(dispatch.outcomes.success, 1);
    const receipt = snapshot.records.find(record => (
      record.service === 'sockets'
      && record.operation === 'socket_receipt_ack'
    ));
    assert.equal(receipt.total, 2);
    assert.equal(receipt.outcomes.success, 2);
    assert.equal(
      snapshot.socket_receipt_semantics,
      'client_socket_handler_only_not_display_read_or_durable_storage'
    );
    const serialized = JSON.stringify(snapshot);
    assert.doesNotMatch(serialized, /private-account-a/);
    assert.doesNotMatch(serialized, /private-account-b/);
    await checkPostCommitDispatchFailures();
    console.log('phase9 sync receipt evidence and independent durable publication / post-commit dispatch failure runtime smoke ok');
  })
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
