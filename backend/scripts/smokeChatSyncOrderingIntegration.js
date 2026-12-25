#!/usr/bin/env node
require('dotenv').config();

const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const ChatSequenceCounter = require('../models/ChatSequenceCounter');
const ConversationMember = require('../models/ConversationMember');
const DeviceSession = require('../models/DeviceSession');
const SyncEvent = require('../models/SyncEvent');
const {
  acknowledgeSyncCursor,
  getChatSync,
  registerChatDevice,
} = require('../controllers/chatSyncController');
const { publishClaimedEvent } = require('../services/chatOutboxProcessor');

const FIXTURE_PREFIX = 'qa-sync-ordering:';
const EXIT_BEFORE_SOCKET_HINT = 73;

const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

const waitForBoundary = (boundary, task) => Promise.race([
  boundary.promise,
  task.then(() => { throw new Error('Operation returned before reaching the test boundary'); }),
]);

const connectForSmoke = async () => {
  if (!process.env.MONGODB_URI || process.env.NODE_ENV === 'production') {
    throw new Error('A non-production MongoDB connection is required');
  }
  await mongoose.connect(process.env.MONGODB_URI, {
    autoIndex: false,
    autoCreate: false,
    maxPoolSize: 16,
    serverSelectionTimeoutMS: 8000,
  });
};

const runPublisher = async (id, eventId, mode) => {
  assert.ok(process.send && eventId?.startsWith(FIXTURE_PREFIX));
  assert.ok(['interrupt-after-commit', 'competing-publisher'].includes(mode));
  await connectForSmoke();
  try {
    const event = await ChatOutboxEvent.findOne({
      _id: id,
      eventId,
      status: 'processing',
      eventType: { $in: ['qa.ordering.personal', 'qa.ordering.shared'] },
    }).select('+payload');
    assert.ok(event, 'Synthetic publication fixture missing or unclaimed');
    if (mode === 'interrupt-after-commit') {
      const insertMany = SyncEvent.insertMany;
      SyncEvent.insertMany = async function (...args) {
        const inserted = await insertMany.apply(this, args);
        await new Promise((resolve, reject) => {
          const onMessage = message => {
            clearTimeout(timer);
            if (message?.type === 'continue') resolve();
            else reject(new Error('Invalid synthetic publisher instruction'));
          };
          const timer = setTimeout(() => {
            process.off('message', onMessage);
            reject(new Error('Synthetic publisher was not resumed'));
          }, 10000);
          process.once('message', onMessage);
          process.send({ type: 'boundary' });
        });
        return inserted;
      };
      await publishClaimedEvent(event, {
        to() {
          // The real publisher invokes this after commit and before emitting its hint.
          process.exit(EXIT_BEFORE_SOCKET_HINT);
        },
      });
      throw new Error('Synthetic publisher did not reach the socket hint boundary');
    }
    const findOneAndUpdate = ChatSequenceCounter.findOneAndUpdate;
    ChatSequenceCounter.findOneAndUpdate = function (...args) {
      ChatSequenceCounter.findOneAndUpdate = findOneAndUpdate;
      process.send({ type: 'boundary' });
      return findOneAndUpdate.apply(this, args);
    };
    assert.equal(await publishClaimedEvent(event), 1);
  } finally {
    await mongoose.disconnect();
    if (process.connected) process.disconnect();
  }
};

const startPublisher = (event, mode) => {
  const child = fork(__filename, ['--publish-fixture', String(event._id), event.eventId, mode], {
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    windowsHide: true,
  });
  const boundary = deferred();
  child.on('message', message => {
    if (message?.type === 'boundary') boundary.resolve();
  });
  const exit = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  return { child, boundary, exit };
};

const run = async () => {
  await connectForSmoke();
  const user = new mongoose.Types.ObjectId();
  const conversation = new mongoose.Types.ObjectId();
  const deviceId = `qa-sync-${randomUUID()}`;
  const fixtureIds = [];
  const tasks = [];
  const publishers = [];
  const find = SyncEvent.find;
  const resumeRead = deferred();

  const fixture = async (eventType, audienceType = 'explicit') => {
    const _id = new mongoose.Types.ObjectId();
    fixtureIds.push(_id);
    return ChatOutboxEvent.create({
      _id,
      eventId: `${FIXTURE_PREFIX}${randomUUID()}`,
      aggregateType: 'message',
      aggregateId: new mongoose.Types.ObjectId(),
      conversation,
      conversationSequence: 1,
      audienceType,
      eventType,
      payload: { audienceUserIds: [user] },
      status: 'processing',
      lockedAt: new Date(),
      attempts: 1,
    });
  };
  const invoke = async (handler, request, expectedStatus = 200) => {
    const response = {
      statusCode: 200,
      headers: {},
      set(name, value) { this.headers[name.toLowerCase()] = value; return this; },
      status(code) { this.statusCode = code; return this; },
      json(body) { return body; },
    };
    const body = await handler({
      user: { _id: user },
      get: header => header === 'X-Chat-Device-ID' ? deviceId : undefined,
      ...request,
    }, response);
    assert.equal(response.statusCode, expectedStatus);
    if (handler === getChatSync) assert.equal(response.headers['cache-control'], 'no-store');
    return body;
  };
  const readPage = (cursor = 0, limit = 100) => invoke(getChatSync, { query: { cursor, limit } });
  const track = job => {
    tasks.push(job);
    job.catch(() => {});
    return job;
  };
  const launchPublisher = (event, mode) => {
    const worker = startPublisher(event, mode);
    publishers.push(worker);
    track(worker.exit);
    return worker;
  };

  try {
    const counterIndexes = await ChatSequenceCounter.collection.indexes();
    const syncIndexes = await SyncEvent.collection.indexes();
    const hasUniqueIndex = (indexes, key) => indexes.some(index => (
      index.unique && !index.sparse && !index.partialFilterExpression
      && JSON.stringify(index.key) === JSON.stringify(key)
    ));
    assert.ok(hasUniqueIndex(counterIndexes, { key: 1 }), 'Global counter needs a unique key index');
    assert.ok(hasUniqueIndex(syncIndexes, { sourceOutboxEvent: 1, user: 1 }), 'Replay needs a unique event/user index');
    assert.ok(hasUniqueIndex(syncIndexes, { cursor: 1 }), 'Personal replay needs a unique cursor index');
    await ConversationMember.create({ user, conversation, status: 'active', role: 'member' });
    await invoke(registerChatDevice, { body: { deviceId } });
    const personal = await fixture('qa.ordering.personal');
    const shared = await fixture('qa.ordering.shared', 'active_conversation_members');
    const firstPublisher = launchPublisher(personal, 'interrupt-after-commit');
    await waitForBoundary(firstPublisher.boundary, firstPublisher.exit);
    const secondPublisher = launchPublisher(shared, 'competing-publisher');
    await waitForBoundary(secondPublisher.boundary, secondPublisher.exit);
    assert.notEqual(firstPublisher.child.pid, secondPublisher.child.pid);
    assert.deepEqual((await readPage()).events, []);
    firstPublisher.child.send({ type: 'continue' });
    assert.deepEqual(await Promise.all([firstPublisher.exit, secondPublisher.exit]), [
      { code: EXIT_BEFORE_SOCKET_HINT, signal: null },
      { code: 0, signal: null },
    ]);
    assert.equal((await ChatOutboxEvent.findById(personal._id).lean()).status, 'published');
    assert.equal(await SyncEvent.countDocuments({ sourceOutboxEvent: personal._id }), 1);

    const first = await readPage(0, 1);
    assert.equal(first.pagination.hasMore, true);
    assert.deepEqual(first.events.map(event => event.type), [personal.eventType]);
    const second = await readPage(first.pagination.nextCursor, 1);
    assert.equal(second.pagination.hasMore, false);
    assert.deepEqual(second.events.map(event => event.type), [shared.eventType]);
    const acknowledgement = { body: { deviceId, cursor: second.pagination.nextCursor } };
    assert.equal((await invoke(acknowledgeSyncCursor, acknowledgement)).cursor, second.pagination.nextCursor);
    await invoke(acknowledgeSyncCursor, {
      ...acknowledgement,
      user: { _id: new mongoose.Types.ObjectId() },
    }, 403);

    const nextPersonal = await fixture('qa.snapshot.personal');
    const nextShared = await fixture('qa.snapshot.shared', 'active_conversation_members');
    const personalRead = deferred();
    SyncEvent.find = function (filter, ...args) {
      const query = find.call(this, filter, ...args);
      if (filter.cursor?.$gt === second.pagination.nextCursor) {
        const exec = query.exec;
        query.exec = async function (...execArgs) {
          const rows = await exec.apply(this, execArgs);
          personalRead.resolve();
          await resumeRead.promise;
          return rows;
        };
      }
      return query;
    };
    const overlappingRead = track(readPage(second.pagination.nextCursor));
    await waitForBoundary(personalRead, overlappingRead);
    await publishClaimedEvent(nextPersonal);
    await publishClaimedEvent(nextShared);
    resumeRead.resolve();
    assert.deepEqual((await overlappingRead).events, []);
    SyncEvent.find = find;
    const nextPage = await readPage(second.pagination.nextCursor);
    assert.deepEqual(nextPage.events.map(event => event.type), [nextPersonal.eventType, nextShared.eventType]);

    const staleClaim = await fixture('qa.claim.replaced');
    const currentClaim = await ChatOutboxEvent.findByIdAndUpdate(
      staleClaim._id,
      { $inc: { attempts: 1 } },
      { returnDocument: 'after' }
    ).select('+payload');
    await assert.rejects(() => publishClaimedEvent(staleClaim), /claim was lost/);
    assert.equal(await SyncEvent.countDocuments({ sourceOutboxEvent: staleClaim._id }), 0);
    assert.deepEqual((await readPage(nextPage.pagination.nextCursor)).events, []);
    assert.equal(await publishClaimedEvent(currentClaim), 1);
    assert.equal(await SyncEvent.countDocuments({ sourceOutboxEvent: staleClaim._id }), 1);
    await assert.rejects(() => publishClaimedEvent(currentClaim), /claim was lost/);
    assert.equal(await SyncEvent.countDocuments({ sourceOutboxEvent: staleClaim._id }), 1);

    const oldRow = await SyncEvent.findOne({ sourceOutboxEvent: staleClaim._id, user }).lean();
    const legacyRecipient = new mongoose.Types.ObjectId();
    const partial = await ChatOutboxEvent.findByIdAndUpdate(staleClaim._id, {
      $set: {
        status: 'processing',
        lockedAt: new Date(),
        'payload.audienceUserIds': [user, legacyRecipient],
      },
      $inc: { attempts: 1 },
    }, { returnDocument: 'after' }).select('+payload');
    assert.equal(await publishClaimedEvent(partial), 2);
    assert.deepEqual((await SyncEvent.find({
      sourceOutboxEvent: staleClaim._id, user,
    }).lean()).map(row => row.cursor), [oldRow.cursor]);
    assert.equal(await SyncEvent.countDocuments({
      sourceOutboxEvent: staleClaim._id, user: legacyRecipient, cursor: { $gt: oldRow.cursor },
    }), 1);
    const burst = await Promise.all(Array.from({ length: 12 }, (_, index) => fixture(
      `qa.burst.${index}`,
      index % 2 ? 'active_conversation_members' : 'explicit'
    )));
    const startedAt = performance.now();
    const published = await Promise.all(burst.map(event => track(publishClaimedEvent(event))));
    const elapsedMs = Math.round(performance.now() - startedAt);
    assert.deepEqual(published, burst.map(() => 1));
    const burstPage = await readPage(oldRow.cursor);
    assert.deepEqual(burstPage.events.map(event => event.type).sort(), burst.map(event => event.eventType).sort());
    assert.ok(burstPage.events.every((event, index, events) => !index || event.cursor > events[index - 1].cursor));
    console.log('Separate publisher processes preserved cursor order. Replay recovered the committed event after its publisher exited before the socket hint.');
    console.log('MongoDB sync ordering passed publication mid-read, claim rollback/retry and legacy partial fan-out');
    console.log(`12 mixed publications completed in ${elapsedMs} ms with all 12 events replayed in cursor order`);
  } finally {
    resumeRead.resolve();
    for (const { child } of publishers) {
      if (child.exitCode === null && child.signalCode === null) child.kill();
    }
    await Promise.allSettled(tasks);
    SyncEvent.find = find;
    try {
      await SyncEvent.deleteMany({ sourceOutboxEvent: { $in: fixtureIds } });
      await ChatOutboxEvent.deleteMany({ _id: { $in: fixtureIds } });
      await ConversationMember.deleteOne({ user, conversation });
      await DeviceSession.deleteMany({ user });
    } finally {
      await mongoose.disconnect();
    }
  }
};

const [command, ...args] = process.argv.slice(2);
(command === '--publish-fixture' ? runPublisher(...args) : run()).catch(error => {
  console.error('[smoke-chat-sync-ordering] Failed:', error.message);
  process.exitCode = 1;
});
