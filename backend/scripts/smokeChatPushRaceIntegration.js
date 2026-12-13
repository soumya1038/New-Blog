#!/usr/bin/env node
require('dotenv').config();
process.env.CHAT_PUSH_PROVIDER_TIMEOUT_MS = '1000';
process.env.CHAT_PUSH_BATCH_LIMIT = '1';
process.env.CHAT_PUSH_MAX_ATTEMPTS = '2';
process.env.CHAT_PUSH_LOCK_MS = '60000';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const webpush = require('web-push');
const { GoogleAuth } = require('google-auth-library');
const webPushTransport = require('../services/chatWebPushTransport');
const ChatPushDelivery = require('../models/ChatPushDelivery');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ConversationTopic = require('../models/ConversationTopic');
const ConversationTopicPreference = require('../models/ConversationTopicPreference');
const DeviceSession = require('../models/DeviceSession');
const Message = require('../models/Message');
const User = require('../models/User');
const { encrypt } = require('../utils/encryption');
const { buildDirectConversationKey } = require('../utils/conversationIdentity');
const { processChatPushBatch } = require('../services/chatPushService');
const { sampleChatPushBacklog } = require('../services/chatOperationalBacklogService');

const newId = () => new mongoose.Types.ObjectId();
const invalidSubscription = () => Object.assign(new Error('Synthetic expired push subscription'), { statusCode: 410 });

const run = async () => {
  if (!process.env.MONGODB_URI || process.env.NODE_ENV === 'production') throw new Error('An isolated non-production MongoDB is required');
  process.env.CHAT_PHASE2_PUSH_ENABLED = 'true';
  process.env.WEB_PUSH_VAPID_SUBJECT = 'synthetic-fixture';
  process.env.WEB_PUSH_VAPID_PUBLIC_KEY = 'synthetic-fixture';
  process.env.WEB_PUSH_VAPID_PRIVATE_KEY = 'synthetic-fixture';
  delete process.env.FIREBASE_PROJECT_ID;
  const scope = { _id: newId(), user: newId() };
  const sender = newId();
  const direct = { conversation: newId(), message: newId() };
  const forum = { conversation: newId(), message: newId() };
  const topicId = newId();
  const topicKey = randomUUID();
  const runId = randomUUID();
  const subscription = (label, time) => ({
    pushProvider: 'webpush',
    pushTokenEncrypted: encrypt(JSON.stringify({ endpoint: `https://example.invalid/${label}` })),
    pushTokenHash: `${runId}-${label}`,
    pushEnabledAt: new Date(time),
    pushFailureCount: 0,
  });
  const original = subscription('old', 1000);
  const replacement = subscription('new', 2000);
  const deliveryIds = [];
  const eventIds = [];
  const makeDelivery = async (provider = 'webpush', source = direct) => {
    const _id = newId();
    const sourceOutboxEvent = newId();
    deliveryIds.push(_id);
    eventIds.push(sourceOutboxEvent);
    await ChatOutboxEvent.create({
      _id: sourceOutboxEvent, eventId: randomUUID(), aggregateType: 'message', aggregateId: source.message,
      conversation: source.conversation, eventType: 'message.created', status: 'published',
      audienceType: source === forum ? 'active_conversation_members' : 'explicit',
      payload: source === forum ? { senderId: sender, topicKey } : { senderId: sender, receiverIds: [scope.user] },
    });
    await ChatPushDelivery.create({ _id, sourceOutboxEvent, device: scope._id, user: scope.user, provider, payload: { body: 'Stale fixture payload' } });
    return _id;
  };
  const processOne = id => processChatPushBatch({ deliveryIds: [id] });
  const readDevice = () => DeviceSession.findOne(scope).select('+pushTokenHash').lean();
  let answer;
  let providerCalls = 0;
  const { setVapidDetails } = webpush;
  const { sendWebPushRequest } = webPushTransport;
  const getAccessToken = GoogleAuth.prototype.getAccessToken;
  const fetchOriginal = global.fetch;
  webpush.setVapidDetails = () => {};
  webPushTransport.sendWebPushRequest = async (target, payload, _options, signal) => { providerCalls += 1; return answer(target, JSON.parse(payload), signal); };

  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 15000 });
  try {
    await User.collection.insertMany([sender, scope.user].map(_id => ({ _id, username: `qa_push_${_id}`, isActive: true, blockedUsers: [] })));
    await Conversation.create({ _id: direct.conversation, type: 'direct', createdBy: sender, directKey: buildDirectConversationKey(sender, scope.user), lastSequence: 1 });
    await Conversation.create({ _id: forum.conversation, type: 'forum', createdBy: sender, lastSequence: 1 });
    const directMember = { conversation: direct.conversation, user: scope.user };
    const forumMember = { conversation: forum.conversation, user: scope.user };
    const topicScope = { topic: topicId, user: scope.user };
    await ConversationMember.create([directMember, forumMember]);
    await ConversationTopic.create({ _id: topicId, conversation: forum.conversation, legacyGroup: newId(), key: topicKey, title: 'Synthetic', createdBy: sender, updatedBy: sender });
    await ConversationTopicPreference.create({ conversation: forum.conversation, ...topicScope });
    await Message.create([
      { _id: direct.message, conversation: direct.conversation, sender, receiver: scope.user, sequence: 1, content: 'Synthetic text' },
      { _id: forum.message, conversation: forum.conversation, sender, topic: topicId, topicKey, topicSequence: 1, sequence: 1, content: 'Synthetic topic text' },
    ]);
    await DeviceSession.create({ ...scope, deviceIdHash: `qa-push-race-${runId}`, ...original });
    const cases = [
      [ConversationMember, directMember, { status: 'removed' }, { status: 'active' }, direct],
      [ConversationMember, directMember, { notificationLevel: 'muted' }, { notificationLevel: 'all' }, direct],
      [ConversationMember, forumMember, { historyStartSequence: 2 }, { historyStartSequence: 0 }, forum],
      [User, { _id: sender }, { blockedUsers: [scope.user] }, { blockedUsers: [] }, direct],
      [User, { _id: scope.user }, { blockedUsers: [sender] }, { blockedUsers: [] }, direct],
      [Message, { _id: direct.message }, { deletedForEveryone: true }, { deletedForEveryone: false }, direct],
      [Message, { _id: direct.message }, { deletedBy: [scope.user] }, { deletedBy: [] }, direct],
      [Message, { _id: direct.message }, { expiresAt: new Date(0) }, { expiresAt: null }, direct],
      [Conversation, { _id: direct.conversation }, { status: 'archived' }, { status: 'active' }, direct],
      [ConversationTopic, { _id: topicId }, { status: 'hidden' }, { status: 'open' }, forum],
      [ConversationTopicPreference, topicScope, { notificationLevel: 'muted' }, { notificationLevel: 'all' }, forum],
    ];
    for (const [model, filter, unavailable, restore, source] of cases) {
      const queued = await makeDelivery('webpush', source);
      await model.updateOne(filter, { $set: unavailable });
      await processOne(queued);
      const refused = await ChatPushDelivery.findById(queued).select('+lastErrorCode').lean();
      assert.equal(refused.status, 'discarded');
      assert.equal(refused.lastErrorCode, 'PUSH_MESSAGE_UNAVAILABLE');
      await model.updateOne(filter, { $set: restore });
    }
    assert.equal(providerCalls, 0);
    assert.equal((await readDevice()).pushFailureCount, 0);
    assert.equal((await readDevice()).pushTokenHash, original.pushTokenHash);

    const rotated = await makeDelivery();
    assert.equal((await processChatPushBatch({ deliveryIds: [] })).skipped, true);
    answer = async (target, payload) => {
      assert.equal(target.endpoint, 'https://example.invalid/old');
      assert.equal(payload.body, 'Open Lekhon to view it');
      assert.equal(payload.messageId, String(direct.message));
      await DeviceSession.updateOne(scope, { $set: replacement });
      throw invalidSubscription();
    };
    await processOne(rotated);
    assert.equal((await ChatPushDelivery.findById(rotated).lean()).status, 'discarded');
    assert.equal((await readDevice()).pushTokenHash, replacement.pushTokenHash);
    assert.equal((await readDevice()).pushFailureCount, 0);

    const stale = await makeDelivery();
    answer = async () => {
      // Stand in for a second worker reclaiming this row before the old response arrives.
      await ChatPushDelivery.updateOne({ _id: stale, status: 'processing' }, { $inc: { attempts: 1 } });
      throw invalidSubscription();
    };
    await processOne(stale);
    const reclaimed = await ChatPushDelivery.findById(stale).lean();
    assert.equal(reclaimed.status, 'processing');
    assert.equal(reclaimed.attempts, 2);
    assert.equal((await readDevice()).pushTokenHash, replacement.pushTokenHash);

    const unavailable = await makeDelivery('fcm');
    await processOne(unavailable);
    assert.equal((await ChatPushDelivery.findById(unavailable).lean()).status, 'discarded');
    assert.equal(providerCalls, 2);
    assert.equal((await readDevice()).pushTokenHash, replacement.pushTokenHash);

    const successful = await makeDelivery();
    answer = async () => ({ statusCode: 201 });
    assert.equal((await processOne(successful)).sent, 1);
    assert.ok((await readDevice()).pushLastSuccessAt instanceof Date);
    const stalled = await makeDelivery();
    let webAborted = false;
    answer = (_target, _payload, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => {
      webAborted = true;
      reject(signal.reason);
    }, { once: true }));
    await processOne(stalled);
    const timeout = await ChatPushDelivery.findById(stalled).select('+lastErrorCode').lean();
    assert.equal(timeout.status, 'failed');
    assert.equal(timeout.lastErrorCode, 'PUSH_PROVIDER_TIMEOUT');
    assert.equal(timeout.lockedAt, null);
    assert.equal(webAborted, true);
    assert.equal((await readDevice()).pushTokenHash, replacement.pushTokenHash);
    const topicDelivery = await makeDelivery('webpush', forum);
    answer = async (_target, payload) => {
      assert.equal(payload.topicKey, topicKey);
      return { statusCode: 201 };
    };
    assert.equal((await processOne(topicDelivery)).sent, 1);
    const invalid = await makeDelivery();
    answer = async () => { throw invalidSubscription(); };
    await processOne(invalid);
    const disabled = await readDevice();
    assert.equal(disabled.pushProvider, 'none');
    assert.equal(disabled.pushTokenHash, null);
    assert.equal(disabled.pushFailureCount, 1);
    assert.equal(providerCalls, 6);

    process.env.FIREBASE_PROJECT_ID = 'synthetic-fixture';
    await DeviceSession.updateOne(scope, { $set: { ...replacement, pushProvider: 'fcm', pushTokenEncrypted: encrypt('synthetic-fcm-token') } });
    let authCalls = 0;
    let fetchCalls = 0;
    let releaseToken;
    const waitingToken = new Promise(resolve => { releaseToken = resolve; });
    GoogleAuth.prototype.getAccessToken = () => { authCalls += 1; return waitingToken; };
    global.fetch = async () => { fetchCalls += 1; throw new Error('Unexpected fixture fetch'); };
    for (const expected of ['PUSH_PROVIDER_TIMEOUT', 'FCM_AUTH_IN_FLIGHT']) {
      const fcm = await makeDelivery('fcm');
      await processOne(fcm);
      const state = await ChatPushDelivery.findById(fcm).select('+lastErrorCode').lean();
      assert.equal(state.status, 'failed');
      assert.equal(state.lockedAt, null);
      assert.equal(state.lastErrorCode, expected);
    }
    assert.equal(authCalls, 1);
    releaseToken('synthetic-delayed-access-token');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(fetchCalls, 0, 'Late credential resolution must not send an expired attempt');
    GoogleAuth.prototype.getAccessToken = async () => 'synthetic-current-access-token';
    let fcmAborted = false;
    global.fetch = async (_url, { signal, redirect }) => {
      assert.equal(redirect, 'error');
      return new Promise((_, reject) => signal.addEventListener('abort', () => {
        fcmAborted = true;
        reject(signal.reason);
      }, { once: true }));
    };
    const fcmRequest = await makeDelivery('fcm');
    await processOne(fcmRequest);
    assert.equal((await ChatPushDelivery.findById(fcmRequest).select('+lastErrorCode').lean()).lastErrorCode, 'PUSH_PROVIDER_TIMEOUT');
    assert.equal(fcmAborted, true);

    await DeviceSession.updateOne(scope, { $set: replacement });
    const seedClaim = async (attempts, lockedAt) => {
      const id = await makeDelivery();
      await ChatPushDelivery.updateOne({ _id: id, user: scope.user }, { $set: { status: 'processing', attempts, lockedAt } });
      return id;
    };
    const expiredFinal = [await seedClaim(2, new Date(0)), await seedClaim(2, null)];
    const unrelated = await seedClaim(2, new Date(0));
    const stillLive = await seedClaim(2, new Date());
    const expiredScope = { deliveryIds: [...expiredFinal, stillLive] };
    const beforeSweep = providerCalls;
    assert.equal((await processChatPushBatch(expiredScope)).expired, 1);
    assert.equal(await ChatPushDelivery.countDocuments({ _id: { $in: expiredFinal }, status: 'discarded' }), 1);
    assert.equal((await processChatPushBatch(expiredScope)).expired, 1);
    assert.equal((await processChatPushBatch(expiredScope)).expired, 0);
    const terminalRows = await ChatPushDelivery.find({ _id: { $in: expiredFinal } }).select('+lastErrorCode').lean();
    assert.ok(terminalRows.every(row => row.status === 'discarded' && row.attempts === 2 && row.lockedAt === null
      && row.nextAttemptAt === null && row.lastErrorCode === 'PUSH_LEASE_EXPIRED'));
    assert.equal(await ChatPushDelivery.countDocuments({ _id: { $in: [unrelated, stillLive] }, status: 'processing' }), 2);
    assert.equal(providerCalls, beforeSweep);
    assert.equal((await readDevice()).pushFailureCount, 0);

    const recoverable = await seedClaim(1, null);
    answer = async () => ({ statusCode: 201 });
    assert.equal((await processOne(recoverable)).sent, 1);
    assert.equal((await ChatPushDelivery.findById(recoverable).lean()).attempts, 2);
    const finalError = await seedClaim(1, new Date(0));
    answer = async () => { throw Object.assign(new Error('Synthetic provider unavailable'), { statusCode: 503 }); };
    await processOne(finalError);
    const ended = await ChatPushDelivery.findById(finalError).select('+lastErrorCode').lean();
    assert.equal(ended.status, 'discarded');
    assert.equal(ended.lastErrorCode, '503');
    assert.equal(ended.nextAttemptAt, null);
    await processOne(finalError);
    assert.equal(providerCalls, beforeSweep + 2);
    assert.equal((await readDevice()).pushTokenHash, replacement.pushTokenHash);

    const ready = await seedClaim(1, null);
    const delayed = await makeDelivery();
    await ChatPushDelivery.updateOne({ _id: delayed, user: scope.user }, { $set: { nextAttemptAt: new Date(Date.now() + 60000) } });
    const { createdAt } = await ChatPushDelivery.findById(ready).select('createdAt').lean();
    const sampleAt = new Date();
    process.env.CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED = 'true';
    const probeScope = { _id: { $in: [ready, delayed, unrelated, stillLive, ...expiredFinal, finalError, recoverable] } };
    const sampled = await sampleChatPushBacklog({
      now: sampleAt,
      aggregateImpl: pipeline => ChatPushDelivery.aggregate([{ $match: probeScope }, ...pipeline]).option({ maxTimeMS: 5000 }),
    });
    assert.deepEqual(sampled, { status: 'sampled', ready: 1, processing: 1, exhausted: 1, oldestReadyAgeMs: sampleAt - createdAt });
    assert.equal(await ChatPushDelivery.countDocuments({ _id: { $in: [ready, unrelated, stillLive] }, status: 'processing' }), 3);
    assert.equal(providerCalls, beforeSweep + 2);
    console.log('Push eligibility, subscription fencing, deadlines, final-attempt recovery and backlog classification passed with simulated providers.');
  } finally {
    webPushTransport.sendWebPushRequest = sendWebPushRequest;
    webpush.setVapidDetails = setVapidDetails;
    GoogleAuth.prototype.getAccessToken = getAccessToken;
    global.fetch = fetchOriginal;
    try {
      await ChatPushDelivery.deleteMany({ _id: { $in: deliveryIds }, user: scope.user, device: scope._id });
      await DeviceSession.deleteOne(scope);
      await ChatOutboxEvent.deleteMany({ _id: { $in: eventIds } });
      await Message.deleteMany({ _id: { $in: [direct.message, forum.message] } });
      await ConversationTopicPreference.deleteOne({ topic: topicId, user: scope.user });
      await ConversationTopic.deleteOne({ _id: topicId, conversation: forum.conversation });
      await ConversationMember.deleteMany({ conversation: { $in: [direct.conversation, forum.conversation] }, user: scope.user });
      await Conversation.deleteMany({ _id: { $in: [direct.conversation, forum.conversation] }, createdBy: sender });
      await User.deleteMany({ _id: { $in: [sender, scope.user] }, username: /^qa_push_/ });
    } finally {
      await mongoose.disconnect();
    }
  }
};

run().catch(error => {
  console.error('[smoke-chat-push-race] Failed:', error.message);
  process.exitCode = 1;
});
