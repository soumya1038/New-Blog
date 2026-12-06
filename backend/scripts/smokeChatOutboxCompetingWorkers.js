#!/usr/bin/env node
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const mongoose = require('mongoose');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatPushDelivery = require('../models/ChatPushDelivery');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const DeviceSession = require('../models/DeviceSession');
const Message = require('../models/Message');
const SyncEvent = require('../models/SyncEvent');
const User = require('../models/User');
const { buildDirectConversationKey } = require('../utils/conversationIdentity');
const { outboxStateFilters } = require('../utils/chatOutboxState');

const fixtureUri = 'mongodb://127.0.0.1:27017/lekhon_ci?replicaSet=lekhon_ci_rs&directConnection=true';
process.env.CHAT_OUTBOX_MAX_ATTEMPTS = '10';
process.env.CHAT_OUTBOX_LOCK_MS = '60000';
const newId = () => new mongoose.Types.ObjectId();
const perEventFlag = '--fixture-per-event-push';
const withAcceptance = process.argv.includes('--with-acceptance');
const deadline = () => ({ signal: AbortSignal.timeout(10000) });
const connect = async (monitorCommands = false) => {
  assert.ok(process.env.NODE_ENV === 'test' && process.env.MONGODB_URI === fixtureUri,
    'Use only the isolated loopback CI replica-set fixture');
  await mongoose.connect(fixtureUri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000, monitorCommands });
  const hello = await mongoose.connection.db.command({ hello: 1 });
  assert.ok(hello.setName === 'lekhon_ci_rs' && hello.isWritablePrimary);
};

const runWorker = async () => {
  assert.ok(process.send, 'An isolated fixture parent is required');
  await connect(true);
  if (process.argv.includes(perEventFlag)) {
    const pushService = require('../services/chatPushService');
    pushService.enqueueSmallPersonalPushBatch = async events => {
      for (const event of events) await pushService.enqueuePushDeliveries(event);
    };
  }
  const { startChatOutboxProcessor, stopChatOutboxProcessor } = require('../services/chatOutboxProcessor');
  const { getChatOperationalSnapshot } = require('../utils/chatOperationalTelemetry');
  const outbox = ChatOutboxEvent.collection.name;
  const profile = Object.fromEntries(['membershipReads', 'deviceReads', 'queueWrites', 'claim', 'commit']
    .map(key => [key, { commands: 0, durationMs: 0 }]));
  const pool = { checkouts: 0, totalMs: 0, maxMs: 0 };
  const pending = new Map();
  const client = mongoose.connection.getClient();
  client.on('commandStarted', ({ commandName, command, requestId }) => {
    let stage;
    if (commandName === 'find' && command.find === ConversationMember.collection.name) stage = 'membershipReads';
    else if (commandName === 'find' && command.find === DeviceSession.collection.name) stage = 'deviceReads';
    else if (commandName === 'update' && command.update === ChatPushDelivery.collection.name) stage = 'queueWrites';
    else if (commandName === 'commitTransaction') stage = 'commit';
    else if (commandName === 'findAndModify' && command.findAndModify === outbox) stage = 'claim';
    else if (commandName === 'find' && command.find === outbox && command.filter?.attempts?.$lt) stage = 'claim';
    else if (commandName === 'update' && command.update === outbox && command.updates?.[0]?.u?.$set?.status === 'processing') stage = 'claim';
    if (!stage) return;
    profile[stage].commands += 1;
    pending.set(requestId, stage);
  });
  const end = ({ requestId, duration }) => {
    const stage = pending.get(requestId);
    if (!stage) return;
    pending.delete(requestId);
    if (Number.isFinite(duration)) profile[stage].durationMs += duration;
  };
  client.on('commandSucceeded', end);
  client.on('commandFailed', end);
  client.on('connectionCheckedOut', ({ durationMS }) => {
    if (!Number.isFinite(durationMS)) return;
    pool.checkouts += 1;
    pool.totalMs += durationMS;
    pool.maxMs = Math.max(pool.maxMs, durationMS);
  });
  process.on('message', action => {
    if (action === 'start') startChatOutboxProcessor();
    const publication = getChatOperationalSnapshot().records.find(record => record.operation === 'outbox_delivery');
    process.send({ published: publication?.outcomes.success || 0, failures: (publication?.total || 0) - (publication?.outcomes.success || 0), profile, pool });
  });
  process.once('disconnect', () => {
    stopChatOutboxProcessor();
    mongoose.disconnect().catch(() => { process.exitCode = 1; });
  });
  process.send({ ready: true });
};

const run = async (perEventPush = false) => {
  await connect();
  const state = outboxStateFilters();
  assert.equal(await ChatOutboxEvent.exists({ $or: [state.ready, state.expiredFinalClaim] }), null,
    'Refusing to start competing workers with unrelated eligible rows');
  await ChatPushDelivery.createIndexes();
  const [sender, recipient, muted, direct, mentionsOnly, group, device, revokedDevice, mutedDevice] = Array.from({ length: 9 }, newId);
  const now = new Date();
  const events = Array.from({ length: 120 }, (_, i) => {
    const shared = i % 20 >= 16;
    const mentionsLane = !shared && Math.floor(i / 20) % 2 === 1;
    return {
      _id: newId(), eventId: `qa-competing:${randomUUID()}`, aggregateId: newId(), aggregateType: 'message',
      eventType: 'message.created', status: 'pending', attempts: 0, nextAttemptAt: now,
      conversation: shared ? group : mentionsLane ? mentionsOnly : direct, conversationSequence: i + 1,
      audienceType: shared ? 'active_conversation_members' : 'explicit',
      payload: { senderId: sender, receiverIds: [recipient], silent: i % 5 === 0, probe: 'private-fixture-marker',
        mentionedUserIds: mentionsLane && i % 2 === 0 ? [recipient] : [] },
      createdAt: new Date(now.getTime() + i),
    };
  });
  const ids = events.map(event => event._id);
  const scope = { sourceOutboxEvent: { $in: ids } };
  const children = [];
  const loadSender = newId();
  const loadPairs = Array.from({ length: withAcceptance ? 24 : 0 }, () => ({ conversation: newId(), receiver: newId() }));
  const loadConversations = loadPairs.map(pair => pair.conversation);
  const loadAudience = [loadSender, ...loadPairs.map(pair => pair.receiver)];
  let acceptanceWave = Promise.resolve([]);
  let acceptanceStarted;
  let overlapChecked = false;
  let overlapped = false;
  const offered = withAcceptance ? 120 : 0;
  const launch = async () => {
    const child = fork(__filename, perEventPush ? ['--worker', perEventFlag] : ['--worker'], { windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'], env: {
      SystemRoot: process.env.SystemRoot, NODE_ENV: 'test', MONGODB_URI: fixtureUri,
      CHAT_OUTBOX_SMALL_BATCH_ENABLED: 'true', CHAT_OUTBOX_DRAIN_WHEN_BUSY_ENABLED: 'true',
      CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED: 'true', CHAT_OPERATIONAL_LOG_SLOW_MS: '60000', CHAT_PHASE2_PUSH_ENABLED: 'true',
      ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    } });
    const exit = once(child, 'exit');
    exit.catch(() => {});
    children.push({ child, exit });
    assert.deepEqual((await once(child, 'message', deadline()))[0], { ready: true });
    return child;
  };
  const request = async (worker, action) => {
    const response = once(worker, 'message', deadline());
    worker.send(action);
    return (await response)[0];
  };

  try {
    if (withAcceptance) {
      await User.collection.insertMany(loadAudience.map(_id => ({ _id, username: `qa_accept_${_id}`, isActive: true })));
      await Conversation.collection.insertMany(loadPairs.map(({ conversation, receiver }) => ({
        _id: conversation, type: 'direct', status: 'active', visibility: 'private', createdBy: loadSender,
        directKey: buildDirectConversationKey(loadSender, receiver), lastSequence: 0,
      })));
      await ConversationMember.collection.insertMany(loadPairs.flatMap(({ conversation, receiver }) => (
        [loadSender, receiver].map(user => ({ conversation, user, status: 'active' }))
      )));
    }
    await DeviceSession.collection.insertMany([
      { _id: device, user: recipient, revokedAt: null },
      { _id: revokedDevice, user: recipient, revokedAt: now },
      { _id: mutedDevice, user: muted, revokedAt: null },
    ].map(row => ({ ...row, deviceIdHash: randomUUID(), pushProvider: 'webpush', pushEnabledAt: now })));
    await ConversationMember.collection.insertMany([
      { conversation: direct, user: recipient, notificationLevel: 'all' },
      { conversation: mentionsOnly, user: recipient, notificationLevel: 'mentions' },
      { conversation: group, user: recipient, notificationLevel: 'all' },
      { conversation: group, user: muted, notificationLevel: 'muted' },
    ].map(row => ({ ...row, status: 'active', historyStartSequence: 1 })));
    const workers = await Promise.all([launch(), launch()]);
    assert.notEqual(workers[0].pid, workers[1].pid);
    await ChatOutboxEvent.collection.insertMany(events.slice(0, 60));
    const started = performance.now();
    await Promise.all(workers.map(worker => request(worker, 'start')));
    if (withAcceptance) {
      process.env.ENCRYPTION_KEY = randomBytes(32).toString('hex');
      const { sendDirectTextCommand } = require('../services/orderedMessageCommandService');
      acceptanceStarted = performance.now();
      acceptanceWave = Promise.allSettled(Array.from({ length: offered }, async (_, i) => {
        await wait(i * 10);
        const entered = performance.now();
        const { message } = await sendDirectTextCommand({ senderId: loadSender, receiverId: loadPairs[i % loadPairs.length].receiver,
          clientMessageId: `qa-overlap:${i}`, content: 'Synthetic concurrent acceptance fixture', silent: true });
        const finished = performance.now();
        if (!overlapChecked) {
          overlapChecked = true;
          overlapped = Boolean(await ChatOutboxEvent.exists({ _id: { $in: ids.slice(0, 60) }, status: { $ne: 'published' } }));
        }
        return { message, tookMs: finished - entered, atMs: finished - acceptanceStarted };
      }));
    }
    await wait(150);
    await ChatOutboxEvent.collection.insertMany(events.slice(60));
    const settled = await acceptanceWave;
    const accepted = settled.filter(row => row.status === 'fulfilled').map(row => row.value);
    assert.equal(accepted.length, offered, 'Every offered ordered send must be accepted');
    let samples;
    do {
      await wait(100);
      samples = await Promise.all(workers.map(worker => request(worker, 'stats')));
    } while (samples.reduce((sum, row) => sum + row.published, 0) < events.length + offered && performance.now() - started < 60000);
    const elapsedMs = Math.round(performance.now() - started);
    assert.equal(samples.reduce((sum, row) => sum + row.published, 0), events.length + offered);
    assert.ok(samples.every(row => row.published > 0 && row.failures === 0), 'Both workers must publish without failed events');

    const outbox = await ChatOutboxEvent.find({ _id: { $in: ids } }).lean();
    assert.equal(outbox.length, events.length);
    assert.ok(outbox.every(row => row.status === 'published' && row.attempts === 1));
    const shared = outbox.filter(row => row.audienceType === 'active_conversation_members');
    assert.equal(shared.length, 24);
    const replay = await SyncEvent.find(scope).lean();
    const cursors = [...shared.map(row => row.syncCursor), ...replay.map(row => row.cursor)];
    assert.equal(replay.length, 192);
    assert.equal(replay.filter(row => String(row.user) === String(sender)).length, 96);
    assert.equal(replay.filter(row => String(row.user) === String(recipient)).length, 96);
    const personalConversations = new Map(events.filter(event => event.audienceType === 'explicit')
      .map(event => [String(event._id), String(event.conversation)]));
    assert.ok(replay.every(row => String(row.conversation) === personalConversations.get(String(row.sourceOutboxEvent))));
    let acceptance;
    if (withAcceptance) {
      assert.equal(overlapped, true, 'Acceptance must overlap the active publication backlog');
      const conversationScope = { conversation: { $in: loadConversations } };
      const messages = new Map(accepted.map(({ message }) => [String(message._id), message]));
      assert.equal(messages.size, offered);
      const stored = await Message.find(conversationScope).select('_id conversation sequence').lean();
      assert.equal(stored.length, offered);
      assert.ok(stored.every(row => messages.get(String(row._id))?.sequence === row.sequence));
      for (const conversationId of loadConversations) {
        assert.deepEqual(stored.filter(row => row.conversation.equals(conversationId)).map(row => row.sequence).sort((a, b) => a - b),
          [1, 2, 3, 4, 5]);
      }
      const acceptedEvents = await ChatOutboxEvent.find(conversationScope).lean();
      assert.equal(acceptedEvents.length, offered);
      assert.equal(new Set(acceptedEvents.map(event => String(event.aggregateId))).size, offered);
      assert.ok(acceptedEvents.every(event => messages.has(String(event.aggregateId)) && event.status === 'published' && event.attempts === 1));
      const eventIds = { sourceOutboxEvent: { $in: acceptedEvents.map(event => event._id) } };
      const messageByEvent = new Map(acceptedEvents.map(event => [String(event._id), messages.get(String(event.aggregateId))]));
      const acceptedReplay = await SyncEvent.find(eventIds).lean();
      assert.equal(acceptedReplay.length, 2 * offered);
      assert.ok(acceptedReplay.every(row => {
        const message = messageByEvent.get(String(row.sourceOutboxEvent));
        return message && String(message._id) === String(row.entityId) && String(message.conversation) === String(row.conversation)
          && [String(message.sender), String(message.receiver)].includes(String(row.user));
      }));
      assert.equal(await ChatPushDelivery.countDocuments(eventIds), 0, 'Silent load messages must not enqueue push');
      cursors.push(...acceptedReplay.map(row => row.cursor));
      const sorted = accepted.map(result => result.tookMs).sort((a, b) => a - b);
      acceptance = { offered, accepted: accepted.length, lastAckMs: Math.round(Math.max(...accepted.map(row => row.atMs))),
        p95Ms: Math.round(sorted[Math.ceil(sorted.length * 0.95) - 1]) };
    }
    cursors.sort((a, b) => a - b);
    assert.deepEqual(cursors, Array.from({ length: 216 + 2 * offered }, (_, i) => cursors[0] + i));

    const jobs = await ChatPushDelivery.find(scope).select('+payload').lean();
    const expected = events.filter(event => !event.payload.silent && (!event.conversation.equals(mentionsOnly)
      || event.payload.mentionedUserIds.length)).map(event => String(event._id)).sort();
    assert.deepEqual(jobs.map(job => String(job.sourceOutboxEvent)).sort(), expected);
    assert.ok(jobs.every(job => String(job.device) === String(device) && job.status === 'pending' && job.attempts === 0
      && job.payload.body === 'Open Lekhon to view it' && !JSON.stringify(job.payload).includes('private-fixture-marker')));
    const profile = Object.fromEntries(Object.keys(samples[0].profile).map(key => [key, {
      commands: samples.reduce((sum, row) => sum + row.profile[key].commands, 0),
      durationMs: samples.reduce((sum, row) => sum + row.profile[key].durationMs, 0),
    }]));
    const pool = {
      checkouts: samples.reduce((sum, row) => sum + row.pool.checkouts, 0),
      totalMs: samples.reduce((sum, row) => sum + row.pool.totalMs, 0),
      maxMs: Math.max(...samples.map(row => row.pool.maxMs)),
    };
    assert.ok(perEventPush ? profile.queueWrites.commands >= jobs.length : profile.queueWrites.commands < jobs.length,
      'Fixture must exercise the chosen push strategy');
    assert.ok(profile.claim.commands > 0 && profile.commit.commands > 0 && pool.checkouts > 0);
    process.env.CHAT_PHASE2_PUSH_ENABLED = 'true';
    const { enqueueSmallPersonalPushBatch } = require('../services/chatPushService');
    const retry = events.filter(event => event.conversation.equals(direct) && !event.payload.silent).slice(0, 2);
    assert.equal(await enqueueSmallPersonalPushBatch(retry), 0, 'A repeated enqueue must not create another job');
    assert.equal(await ChatPushDelivery.countDocuments(scope), jobs.length);
    console.log(JSON.stringify({ strategy: perEventPush ? 'per-event-push' : 'batched-push', events: events.length,
      personalReplay: replay.length, sharedReplay: shared.length, pushJobs: jobs.length, acceptance, profile, pool,
      workerPublications: samples.map(row => row.published), elapsedMs, scope: 'local synthetic fixture; no provider contacted' }));
  } finally {
    await acceptanceWave;
    await Promise.allSettled(children.map(async ({ child, exit }) => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await exit;
    }));
    try {
      await ChatPushDelivery.deleteMany(scope);
      await SyncEvent.deleteMany(scope);
      await ChatOutboxEvent.deleteMany({ _id: { $in: ids } });
      await DeviceSession.deleteMany({ _id: { $in: [device, revokedDevice, mutedDevice] } });
      await ConversationMember.deleteMany({ conversation: { $in: [direct, mentionsOnly, group] } });
      if (withAcceptance) {
        const conversationScope = { conversation: { $in: loadConversations } };
        const acceptedEvents = await ChatOutboxEvent.find(conversationScope).select('_id').lean();
        const eventIds = { sourceOutboxEvent: { $in: acceptedEvents.map(row => row._id) } };
        await ChatPushDelivery.deleteMany(eventIds);
        await SyncEvent.deleteMany(eventIds);
        await ChatOutboxEvent.deleteMany(conversationScope);
        await ChatMessageSearchIndex.deleteMany(conversationScope);
        await Message.deleteMany(conversationScope);
        await ConversationMember.deleteMany(conversationScope);
        await Conversation.deleteMany({ _id: { $in: loadConversations } });
        await User.deleteMany({ _id: { $in: loadAudience } });
      }
    } finally {
      await mongoose.disconnect();
    }
  }
};

const worker = process.argv.includes('--worker');
const main = async () => {
  if (!process.argv.includes('--compare-push')) return run();
  for (const perEventPush of [true, false, false, true]) await run(perEventPush);
};
(worker ? runWorker() : main()).catch(async error => {
  await mongoose.disconnect().catch(() => {});
  console.error('[chat-outbox-competing-workers] Failed:', error.message);
  if (worker) process.exit(1);
  process.exitCode = 1;
});
