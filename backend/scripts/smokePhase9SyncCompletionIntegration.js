#!/usr/bin/env node
process.env.CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED = 'true';
process.env.CHAT_PHASE9_SYNC_COMPLETION_EVIDENCE_ENABLED = 'true';
process.env.CHAT_SYNC_MAX_LIMIT = '500';

const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { randomBytes, randomInt, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const mongoose = require('mongoose');
const User = require('../models/User');
const DeviceSession = require('../models/DeviceSession');
const SyncEvent = require('../models/SyncEvent');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const { getChatOperationalSnapshot } = require('../utils/chatOperationalTelemetry');
const generateToken = require('../utils/generateToken');

const fixtureUri = 'mongodb://127.0.0.1:27017/lekhon_ci?replicaSet=lekhon_ci_rs&directConnection=true';
const newId = () => new mongoose.Types.ObjectId();
const deadline = () => ({ signal: AbortSignal.timeout(10000) });
const connect = async () => {
  assert.ok(process.env.NODE_ENV === 'test' && process.env.MONGODB_URI === fixtureUri,
    'Use only the isolated loopback CI replica-set fixture');
  await mongoose.connect(fixtureUri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 });
  const hello = await mongoose.connection.db.command({ hello: 1 });
  assert.ok(hello.setName === 'lekhon_ci_rs' && hello.isWritablePrimary);
};

const runWorker = async () => {
  assert.ok(process.send, 'This fixture HTTP worker requires a parent');
  await connect();
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/chat-sync', require('../routes/chatSyncRoutes'));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening', deadline());
  process.on('message', action => {
    if (action === 'metrics') process.send({ records: getChatOperationalSnapshot().records });
  });
  process.once('disconnect', () => {
    server.close();
    mongoose.disconnect().catch(() => { process.exitCode = 1; });
  });
  process.send({ port: server.address().port });
};

const run = async () => {
  await connect();
  const user = newId();
  const conversation = newId();
  const deviceId = `qa-sync-${randomUUID()}`;
  // Use a sparse synthetic range without changing the fixture allocator used by other tests.
  const firstCursor = Number.MAX_SAFE_INTEGER - randomInt(1, 2 ** 40) * 1000;
  const expectedCursors = Array.from({ length: 1000 }, (_, i) => firstCursor + i);
  const children = [];
  const workerSecrets = Object.fromEntries(['JWT_SECRET', 'DEVICE_ID_HASH_SECRET', 'ENCRYPTION_KEY']
    .map(key => [key, randomBytes(32).toString('hex')]));
  process.env.JWT_SECRET = workerSecrets.JWT_SECRET;
  process.env.JWT_EXPIRE = '1h';
  const token = generateToken(user);
  const start = async () => {
    const child = fork(__filename, ['--worker'], { windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'], env: {
      SystemRoot: process.env.SystemRoot, NODE_ENV: 'test', MONGODB_URI: fixtureUri, ...workerSecrets,
    } });
    const exit = once(child, 'exit');
    exit.catch(() => {});
    const worker = { child, exit };
    children.push(worker);
    const [{ port }] = await once(child, 'message', deadline());
    assert.ok(Number.isInteger(port));
    worker.url = `http://127.0.0.1:${port}/api/chat-sync`;
    return worker;
  };
  const stop = async ({ child, exit }) => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exit;
  };
  const request = async (worker, path, method = 'GET', body) => {
    const response = await fetch(`${worker.url}${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, 'X-Chat-Device-ID': deviceId, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined, ...deadline(), redirect: 'error',
    });
    assert.equal(response.status, 200, `${method} sync fixture request failed`);
    return response.json();
  };
  const getPage = (worker, cursor) => request(worker, `?cursor=${cursor}&limit=500`);
  const acknowledge = (worker, cursor) => request(worker, '/cursor', 'PUT', { cursor, catchupComplete: true });
  const completions = records => records.filter(record => record.operation.startsWith('sync_catchup_complete_'));
  const snapshot = async worker => {
    const reply = once(worker.child, 'message', deadline());
    worker.child.send('metrics');
    return (await reply)[0].records;
  };

  try {
    await User.collection.insertOne({ _id: user, username: `qa_sync_${user}`, isActive: true, authVersion: 0 });
    await Conversation.collection.insertOne({ _id: conversation, type: 'group', status: 'active', createdBy: user, lastSequence: 500 });
    await ConversationMember.collection.insertOne({ conversation, user, status: 'active', historyStartSequence: 1 });
    await SyncEvent.insertMany(expectedCursors.filter((_, i) => i % 2 === 0).map(cursor => ({
      user,
      cursor,
      sourceOutboxEvent: newId(),
      eventType: 'qa.personal',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    })));
    await ChatOutboxEvent.insertMany(expectedCursors.filter((_, i) => i % 2 === 1).map((syncCursor, i) => ({
      eventId: `qa-sync:${conversation}:${i}`, conversation, conversationSequence: i + 1, syncCursor,
      aggregateType: 'message', aggregateId: newId(), eventType: 'qa.shared', payload: {},
      audienceType: 'active_conversation_members', status: 'published',
    })));
    const [source, survivor] = await Promise.all([start(), start()]);
    assert.notEqual(source.child.pid, survivor.child.pid);
    await request(source, '/device', 'POST', { deviceId });
    const first = await getPage(source, 0);
    const [retrySource, retrySurvivor] = await Promise.all([getPage(source, 0), getPage(survivor, 0)]);
    assert.deepEqual(first, retrySource);
    assert.deepEqual(first, retrySurvivor);
    assert.equal(first.pagination.hasMore, true);
    assert.equal((await acknowledge(source, first.pagination.nextCursor)).cursor, first.pagination.nextCursor);
    assert.deepEqual(completions(await snapshot(source)), []);
    await stop(source);

    const resumedAt = performance.now();
    const { syncCursor } = await DeviceSession.findOne({ user }).select('syncCursor').lean();
    assert.equal(syncCursor, first.pagination.nextCursor);
    const last = await getPage(survivor, syncCursor);
    assert.equal(last.pagination.hasMore, false);
    const events = [...first.events, ...last.events];
    assert.deepEqual(events.map(event => event.cursor), expectedCursors);
    assert.ok(events.every((event, i) => event.type === (i % 2 === 0 ? 'qa.personal' : 'qa.shared')));
    const observation = await DeviceSession.findOne({ user }).select('+syncCatchupEventCount');
    assert.equal(observation.syncCatchupEventCount, 1000);

    assert.deepEqual(completions(await snapshot(survivor)), []);
    const acknowledgements = await Promise.all([acknowledge(survivor, last.pagination.nextCursor), acknowledge(survivor, last.pagination.nextCursor)]);
    const resumedMs = Math.round(performance.now() - resumedAt);
    assert.ok(acknowledgements.every(result => result.cursor === expectedCursors.at(-1)));
    assert.deepEqual((await getPage(survivor, last.pagination.nextCursor)).events, []);
    const records = await snapshot(survivor);
    const [record] = completions(records);
    assert.equal(completions(records).length, 1);
    assert.equal(record.operation, 'sync_catchup_complete_up_to_1000');
    assert.equal(record.outcomes.success, 1);
    const serialized = JSON.stringify(records);
    for (const value of [String(user), String(conversation), deviceId, token, String(firstCursor)]) {
      assert.ok(!serialized.includes(value));
    }
    console.log(`1,000 mixed events survived HTTP worker loss; ${resumedMs} ms from test resume to acknowledgement, ${record.latency_ms.max} ms total server observation (one local sample).`);
  } finally {
    try {
      await Promise.allSettled(children.map(stop));
      await SyncEvent.deleteMany({ user });
      await DeviceSession.deleteMany({ user });
      await ChatOutboxEvent.deleteMany({ conversation });
      await ConversationMember.deleteMany({ conversation, user });
      await Conversation.deleteOne({ _id: conversation });
      await User.deleteOne({ _id: user, username: `qa_sync_${user}` });
    } finally {
      await mongoose.disconnect();
    }
  }
};

const worker = process.argv.includes('--worker');
(worker ? runWorker() : run()).catch(async error => {
  console.error('[smoke-phase9-sync-integration] Failed:', error.message);
  await mongoose.disconnect().catch(() => {});
  if (worker) process.exit(1);
  process.exitCode = 1;
});
