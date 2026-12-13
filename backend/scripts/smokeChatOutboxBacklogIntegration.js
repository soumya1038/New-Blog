#!/usr/bin/env node
process.env.CHAT_OUTBOX_MAX_ATTEMPTS = '2';
process.env.CHAT_OUTBOX_LOCK_MS = '60000';
process.env.CHAT_OUTBOX_BATCH_LIMIT = '2';
process.env.CHAT_OUTBOX_INTERVAL_MS = '3000';
process.env.CHAT_OUTBOX_ENABLED = 'true';
process.env.CHAT_OUTBOX_SMALL_BATCH_ENABLED = 'false';
process.env.CHAT_OUTBOX_DRAIN_WHEN_BUSY_ENABLED = 'false';
process.env.CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED = 'true';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setTimeout: wait } = require('node:timers/promises');
const mongoose = require('mongoose');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const ChatSequenceCounter = require('../models/ChatSequenceCounter');
const SyncEvent = require('../models/SyncEvent');
const { processChatOutboxBatch, publishClaimedEvent, startChatOutboxProcessor, stopChatOutboxProcessor } = require('../services/chatOutboxProcessor');
const { outboxStateFilters } = require('../utils/chatOutboxState');
const { sampleChatOperationalBacklog } = require('../services/chatOperationalBacklogService');
const { evaluateChatOperationalAlerts } = require('../utils/chatOperationalAlertPolicy');
const { getChatOperationalSnapshot } = require('../utils/chatOperationalTelemetry');
const fixtureUri = 'mongodb://127.0.0.1:27017/lekhon_ci?replicaSet=lekhon_ci_rs&directConnection=true';

const run = async () => {
  if (process.env.NODE_ENV !== 'test' || process.env.MONGODB_URI !== fixtureUri) {
    throw new Error('Use only the isolated loopback CI replica-set fixture');
  }
  await mongoose.connect(fixtureUri, {
    autoIndex: false,
    autoCreate: false,
    serverSelectionTimeoutMS: 8000,
  });

  // Keep test claims in the future so a regular worker cannot pick up test rows.
  const now = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const due = new Date(now.getTime() - 120000);
  const future = new Date(now.getTime() + 120000);
  const user = new mongoose.Types.ObjectId();
  const fixture = [
    ['ready', 'pending', 0, null, due],
    ['retry', 'processing', 1, due, future],
    ['expired-final-a', 'processing', 2, due, future],
    ['expired-final-b', 'processing', 2, due, future],
    ['expired-final-c', 'processing', 2, due, future],
    ['active-final', 'processing', 2, now, future],
    ['failed-final', 'failed', 2, null, future],
    ['pending-at-limit', 'pending', 2, null, future],
    ['waiting-retry', 'failed', 1, null, future],
    ['already-published', 'published', 2, null, future],
    ['outside-ready', 'pending', 0, null, due],
    ['outside-final', 'processing', 2, due, future],
  ].map(([name, status, attempts, lockedAt, nextAttemptAt]) => ({
    _id: new mongoose.Types.ObjectId(),
    eventId: `qa-outbox-${randomUUID()}`,
    aggregateType: 'message',
    aggregateId: new mongoose.Types.ObjectId(),
    eventType: `qa.outbox.${name}`,
    payload: { audienceUserIds: [user], probe: 'fixture-payload-excluded' },
    status,
    attempts,
    lockedAt,
    nextAttemptAt,
    createdAt: due,
    updatedAt: due,
  }));
  const ids = fixture.map(event => event._id);
  const eventIds = ids.slice(0, -2);
  const scope = { _id: { $in: eventIds } };
  const sample = () => sampleChatOperationalBacklog({
    now,
    aggregateImpl: pipeline => ChatOutboxEvent.aggregate([{ $match: scope }, ...pipeline]).option({ maxTimeMS: 5000 }),
  });
  const scan = id => ChatOutboxEvent.findById(id).lean().maxTimeMS(5000);

  const hello = await mongoose.connection.db.command({ hello: 1 });
  if (hello.setName !== 'lekhon_ci_rs' || !hello.isWritablePrimary) {
    await mongoose.disconnect();
    throw new Error('The CI fixture must be writable');
  }

  try {
    await ChatOutboxEvent.collection.insertMany(fixture);
    assert.deepEqual(await sample(), {
      status: 'sampled', ready: 2, processing: 1, exhausted: 5, oldestReadyAgeMs: 120000,
    });
    const snapshot = getChatOperationalSnapshot();
    assert.ok(evaluateChatOperationalAlerts(snapshot).items.some(
      item => item.signal === 'outbox_exhausted_events' && item.severity === 'critical'
    ));
    assert.doesNotMatch(JSON.stringify(snapshot), /fixture-payload-excluded|qa\.outbox\./);

    assert.deepEqual(await processChatOutboxBatch(null, () => now, { eventIds: [] }), {
      skipped: true, processed: 0, failed: 0, syncEvents: 0,
    });
    assert.deepEqual(await processChatOutboxBatch(null, () => now, { eventIds }), {
      skipped: false, processed: 2, failed: 0, syncEvents: 2,
    });
    const finalIds = fixture.slice(2, 5).map(event => event._id);
    let finalRows = await ChatOutboxEvent.find({ _id: { $in: finalIds } }).lean();
    assert.equal(finalRows.filter(row => row.lastErrorCode === 'OUTBOX_LEASE_EXPIRED').length, 2);
    assert.equal((await scan(fixture[5]._id)).status, 'processing');
    assert.equal((await scan(fixture[8]._id)).status, 'failed');

    assert.deepEqual(await processChatOutboxBatch(null, () => now, { eventIds }), {
      skipped: false, processed: 0, failed: 0, syncEvents: 0,
    });
    finalRows = await ChatOutboxEvent.find({ _id: { $in: finalIds } }).lean();
    assert.equal(finalRows.length, 3);
    assert.ok(finalRows.every(row => (
      row.status === 'failed' && row.attempts === 2 && row.lockedAt === null
      && row.lastErrorCode === 'OUTBOX_LEASE_EXPIRED'
    )));
    await assert.rejects(() => publishClaimedEvent(fixture[2]), /claim was lost/);
    assert.equal(await SyncEvent.countDocuments({ sourceOutboxEvent: { $in: finalIds } }), 0);
    assert.equal(await SyncEvent.countDocuments({ sourceOutboxEvent: { $in: ids } }), 2);
    const outsideReady = await scan(ids.at(-2));
    const outsideFinal = await scan(ids.at(-1));
    assert.equal(outsideReady.status, 'pending');
    assert.equal(outsideReady.attempts, 0);
    assert.equal(outsideFinal.status, 'processing');
    assert.equal(outsideFinal.lockedAt.getTime(), due.getTime());
    assert.deepEqual(await sample(), {
      status: 'sampled', ready: 0, processing: 1, exhausted: 5, oldestReadyAgeMs: 0,
    });
    console.log('MongoDB outbox probe and worker agreed on recoverable, active and exhausted claims. Scoped runs left unrelated eligible rows untouched.');

    process.env.CHAT_OUTBOX_SMALL_BATCH_ENABLED = 'true';
    process.env.CHAT_OUTBOX_MAX_ATTEMPTS = '4';
    const conversation = new mongoose.Types.ObjectId();
    const peer = new mongoose.Types.ObjectId();
    const makeEvent = (i, audienceType = 'explicit') => ({
      _id: new mongoose.Types.ObjectId(), eventId: `qa-batch-${randomUUID()}`, aggregateType: 'message',
      aggregateId: new mongoose.Types.ObjectId(), conversation, conversationSequence: i + 1,
      audienceType, eventType: 'message.created', payload: { senderId: user, receiverIds: [peer], silent: true },
      status: 'pending', attempts: 0, nextAttemptAt: due, createdAt: new Date(due.getTime() + i),
    });
    const batch = [makeEvent(0), makeEvent(1), makeEvent(2, 'active_conversation_members')];
    const batchIds = batch.map(row => row._id);
    ids.push(...batchIds);
    await ChatOutboxEvent.collection.insertMany(batch);
    const sequence = async () => (await ChatSequenceCounter.findOne({ key: 'account-sync-global' }).lean()).value;
    const before = await sequence();
    const updateMany = ChatOutboxEvent.updateMany;
    let leaseMoved = false;
    try {
      ChatOutboxEvent.updateMany = function (filter, update, ...args) {
        const query = updateMany.call(this, filter, update, ...args);
        if (update.$set.status !== 'published' || leaseMoved) return query;
        const exec = query.exec;
        query.exec = async function (...execArgs) {
          leaseMoved = true;
          const moved = await ChatOutboxEvent.updateOne({ _id: batchIds[1], attempts: 1, status: 'processing' },
            { $inc: { attempts: 1 }, $set: { lockedAt: now } });
          assert.equal(moved.modifiedCount, 1);
          return exec.apply(this, execArgs);
        };
        return query;
      };
      assert.deepEqual(await processChatOutboxBatch(null, () => now, { eventIds: batchIds }), {
        skipped: false, processed: 1, failed: 1, syncEvents: 2,
      });
    } finally {
      ChatOutboxEvent.updateMany = updateMany;
    }
    assert.equal(leaseMoved, true);
    const moved = await scan(batchIds[1]);
    assert.equal(moved.attempts, 2);
    assert.equal(moved.status, 'processing');
    assert.equal(await SyncEvent.countDocuments({ sourceOutboxEvent: batchIds[1] }), 0);
    assert.equal(await sequence(), before + 2);
    assert.equal((await scan(batchIds[2])).status, 'pending');
    assert.deepEqual(await processChatOutboxBatch(null, () => new Date(now.getTime() + 61000), { eventIds: batchIds }), {
      skipped: false, processed: 2, failed: 0, syncEvents: 3,
    });
    const cursors = await SyncEvent.find({ sourceOutboxEvent: { $in: batchIds } }).select('cursor').sort({ cursor: 1 }).lean();
    assert.deepEqual(cursors.map(row => row.cursor), [before + 1, before + 2, before + 3, before + 4]);
    assert.equal((await scan(batchIds[2])).syncCursor, before + 5);
    console.log('A lost claim aborted the personal batch, kept the newer lease, and allowed exact replay on retry alongside the shared path.');

    const scheduled = async busyDrain => {
      const state = outboxStateFilters();
      assert.equal(await ChatOutboxEvent.exists({ $or: [state.ready, state.expiredFinalClaim] }), null,
        'Refusing to start an unscoped scheduled worker with unrelated eligible rows');
      process.env.CHAT_OUTBOX_DRAIN_WHEN_BUSY_ENABLED = String(busyDrain);
      const cases = Array.from({ length: 5 }, (_, i) => ({ ...makeEvent(i), nextAttemptAt: new Date(), createdAt: new Date() }));
      const groupIds = cases.map(row => row._id);
      ids.push(...groupIds);
      await ChatOutboxEvent.collection.insertMany(cases);
      const started = performance.now();
      startChatOutboxProcessor();
      try {
        let done = 0;
        while (done !== cases.length && performance.now() - started < 12000) {
          await wait(30);
          done = await ChatOutboxEvent.countDocuments({ _id: { $in: groupIds }, status: 'published', attempts: 1 });
        }
        assert.equal(done, cases.length);
      } finally {
        stopChatOutboxProcessor();
      }
      const elapsed = Math.round(performance.now() - started);
      assert.equal(await SyncEvent.countDocuments({ sourceOutboxEvent: { $in: groupIds } }), 10);
      // The timer may stop while the last partial pass is checking for more work.
      const emptyScope = [new mongoose.Types.ObjectId()];
      let idle = false;
      while (!idle && performance.now() - started < 12500) {
        idle = !(await processChatOutboxBatch(null, undefined, { eventIds: emptyScope })).skipped;
        if (!idle) await wait(30);
      }
      assert.equal(idle, true);
      return elapsed;
    };
    const fixedMs = await scheduled(false);
    const continuedMs = await scheduled(true);
    assert.ok(fixedMs >= 5500 && continuedMs < fixedMs,
      `Expected busy continuation to finish before fixed ticks: ${fixedMs} ms versus ${continuedMs} ms`);
    console.log(`Scheduled worker drained five events exactly once: fixed ${fixedMs} ms; busy continuation ${continuedMs} ms (local fixture).`);
  } finally {
    try {
      await SyncEvent.deleteMany({ sourceOutboxEvent: { $in: ids } });
      await ChatOutboxEvent.deleteMany({ _id: { $in: ids } });
    } finally {
      await mongoose.disconnect();
    }
  }
};

run().catch(async error => {
  await mongoose.disconnect().catch(() => {});
  console.error('[smoke-chat-outbox-backlog] Failed:', error.message);
  process.exitCode = 1;
});
