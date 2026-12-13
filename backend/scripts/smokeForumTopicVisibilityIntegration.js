#!/usr/bin/env node
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { Server } = require('socket.io');
const { io: connect } = require('socket.io-client');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const ChatPushDelivery = require('../models/ChatPushDelivery');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ConversationTopic = require('../models/ConversationTopic');
const DeviceSession = require('../models/DeviceSession');
const Message = require('../models/Message');
const MessagePollVote = require('../models/MessagePollVote');
const MessageRevision = require('../models/MessageRevision');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const SyncEvent = require('../models/SyncEvent');
const User = require('../models/User');
const { processChatOutboxBatch } = require('../services/chatOutboxProcessor');
const { processChatPushBatch } = require('../services/chatPushService');
const { broadcastToActiveConversationMembers } = require('../services/groupRealtimeFanoutService');
const { upsertMessageSearchIndex } = require('../services/chatSearchIndexService');
const { prepareChatFixtureIndexes } = require('./prepareChatCiDatabase');

const uri = 'mongodb://127.0.0.1:27017/lekhon_ci?replicaSet=lekhon_ci_rs&directConnection=true';
const id = () => new mongoose.Types.ObjectId();
const run = async () => {
  assert.ok(process.env.NODE_ENV === 'test' && process.env.MONGODB_URI === uri, 'Use only the isolated loopback CI replica-set fixture');
  process.env.CHAT_PHASE2_PUSH_ENABLED = 'true';
  process.env.CHAT_OUTBOX_SMALL_BATCH_ENABLED = 'true';
  process.env.CHAT_PHASE2_MESSAGE_LIFECYCLE_ENABLED = 'true';
  process.env.CHAT_PHASE2_RICH_MESSAGES_ENABLED = 'true';
  process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
  process.env.CHAT_SEARCH_HMAC_SECRET = process.env.DEVICE_ID_HASH_SECRET;
  await mongoose.connect(uri, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 });
  const hello = await mongoose.connection.db.command({ hello: 1 });
  assert.ok(hello.setName === 'lekhon_ci_rs' && hello.isWritablePrimary);
  const group = id(), conversation = id();
  const [owner, member, late, removed] = [id(), id(), id(), id()];
  const users = [owner, member, late, removed];
  const events = [];
  let server;
  let sockets;
  const clients = [];
  try {
    await Promise.all([prepareChatFixtureIndexes(), ChatPushDelivery.createIndexes(), ConversationTopic.createIndexes(), MessagePollVote.createIndexes(), MessageRevision.createIndexes()]);
    await User.collection.insertMany(users.map(_id => ({ _id, username: `fixture-topic-${_id}`, isActive: true, authVersion: 0 })));
    await Conversation.collection.insertOne({ _id: conversation, legacyGroup: group, type: 'group', status: 'active', createdBy: owner });
    await ConversationMember.insertMany(users.map(user => ({
      conversation, user, role: user === owner ? 'owner' : 'member', status: user === removed ? 'removed' : 'active',
      historyStartSequence: user === late ? 6 : 0, notificationLevel: 'all',
    })));
    const [hidden, visible] = await ConversationTopic.create(['Soon hidden', 'Visible'].map(title => ({
      conversation, legacyGroup: group, key: randomUUID(), title, createdBy: owner, updatedBy: owner,
    })));

    const app = express();
    app.use(express.json());
    app.use('/sync', require('../routes/chatSyncRoutes'));
    app.use('/messages', require('../routes/messageRoutes'));
    app.use('/search', require('../routes/chatSearchRoutes'));
    server = app.listen(0, '127.0.0.1');
    sockets = new Server(server, { transports: ['websocket'] });
    require('../socket/chatSocket')(sockets);
    await once(server, 'listening');
    const devices = new Map();
    const tokenFor = user => jwt.sign({ id: String(user), authVersion: 0, tokenType: 'access' }, process.env.JWT_SECRET);
    const http = async (user, path, { body, expected = 200, method = body ? 'POST' : 'GET' } = {}) => {
      const deviceId = devices.get(user);
      const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
        method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${tokenFor(user)}`, 'X-Chat-Device-ID': deviceId, 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      assert.equal(res.status, expected, `${method} ${path}: ${JSON.stringify(data)}`);
      return data;
    };
    const request = (user, path, body) => http(user, `/sync${path}`, { body });
    for (const user of users) {
      const deviceId = `fixture-topic-${randomUUID()}`;
      devices.set(user, deviceId);
      await request(user, '/device', { deviceId });
      await DeviceSession.updateOne({ user }, { pushProvider: 'webpush', pushEnabledAt: new Date() });
    }

    const writeEvent = async ({ sequence, topic, tagged = topic, explicit = false, eventType = 'message.created', withMessage = true }) => {
      const messageId = id();
      if (withMessage) await Message.collection.insertOne({ _id: messageId, conversation, group, sender: owner, sequence,
        type: 'text', content: 'synthetic fixture', ...(topic ? { topic: topic._id, topicKey: topic.key, topicSequence: sequence } : {}),
      });
      const row = await ChatOutboxEvent.create({ eventId: randomUUID(), aggregateType: 'message', aggregateId: messageId,
        conversation, conversationSequence: sequence, audienceType: explicit ? 'explicit' : 'active_conversation_members', eventType,
        payload: { messageId, senderId: owner, sequence, groupId: group, ...(tagged ? { topicKey: tagged.key, topicSequence: sequence } : {}),
          ...(explicit ? { memberIds: users } : {}),
        },
      });
      events.push(row._id);
      return row;
    };
    const emissions = [];
    const io = { to: rooms => ({ emit: (name, payload) => emissions.push({ name, rooms: [rooms].flat(), payload }) }) };
    app.set('io', io);
    const publish = async rows => {
      const result = await processChatOutboxBatch(io, () => new Date(), { eventIds: rows.map(row => row._id) });
      assert.equal(result.processed, rows.length);
      assert.equal(result.failed, 0);
    };
    const original = await writeEvent({ sequence: 1, topic: hidden, explicit: true });
    await publish([original]);
    const beforeHide = await request(member, '?cursor=0&limit=1');
    assert.equal(beforeHide.events[0].entityId, String(original.aggregateId));
    const queued = await ChatPushDelivery.find({ sourceOutboxEvent: original._id });
    assert.deepEqual(queued.map(row => String(row.user)), [String(member)]);

    await ConversationTopic.updateOne({ _id: hidden._id }, { status: 'hidden' });
    const afterHide = await processChatPushBatch({ deliveryIds: queued.map(row => row._id) });
    assert.equal(afterHide.sent, 0);
    const discarded = await ChatPushDelivery.findById(queued[0]._id).select('+lastErrorCode');
    assert.equal(discarded.status, 'discarded');
    assert.equal(discarded.lastErrorCode, 'PUSH_MESSAGE_UNAVAILABLE');

    const hiddenShared = await writeEvent({ sequence: 2, topic: hidden });
    const hiddenPersonal = await writeEvent({ sequence: 3, topic: hidden, explicit: true });
    const legacyMutation = await writeEvent({ sequence: 4, topic: hidden, tagged: null, explicit: true, eventType: 'message.poll_updated' });
    const mismatch = await writeEvent({ sequence: 5, topic: hidden, tagged: visible });
    const current = await writeEvent({ sequence: 6, topic: visible });
    const directPersonal = await writeEvent({ sequence: 7, topic: visible, explicit: true });
    const root = await writeEvent({ sequence: 8 });
    const orphan = await writeEvent({ sequence: 9, topic: visible, withMessage: false });
    emissions.length = 0;
    await publish([hiddenShared, hiddenPersonal]);
    assert.ok(emissions.length >= 2);
    assert.ok(emissions.flatMap(item => item.rooms).every(room => room === `user:${owner}`));
    assert.equal(await ChatPushDelivery.countDocuments({ sourceOutboxEvent: { $in: [hiddenShared._id, hiddenPersonal._id] } }), 0);
    emissions.length = 0;
    await publish([legacyMutation, mismatch, orphan]);
    assert.equal(emissions.length, 1);
    assert.deepEqual(emissions[0].rooms, [`user:${owner}`]);
    assert.equal(await ChatPushDelivery.countDocuments({ sourceOutboxEvent: { $in: [mismatch._id, orphan._id] } }), 0);
    await publish([current, directPersonal, root]);
    await ConversationTopic.updateOne({ _id: visible._id }, { status: 'closed' });

    const pageIds = async user => {
      const ids = [];
      let cursor = 0;
      for (let count = 0; count < 12; count += 1) {
        const { events: page, pagination } = await request(user, `?cursor=${cursor}&limit=1`);
        assert.ok(page.length <= 1);
        if (page.length) {
          assert.ok(page[0].cursor > cursor);
          assert.equal(pagination.nextCursor, page[0].cursor);
          ids.push(page[0].entityId);
        }
        if (!pagination.hasMore) return ids;
        assert.equal(page.length, 1);
        cursor = pagination.nextCursor;
      }
      throw new Error('Replay did not reach a terminal page');
    };
    const idsOf = (...rows) => rows.map(row => String(row.aggregateId));
    assert.deepEqual(await pageIds(member), idsOf(current, directPersonal, root));
    assert.deepEqual(await pageIds(late), idsOf(current, directPersonal, root));
    assert.deepEqual(await pageIds(removed), []);
    assert.deepEqual(await pageIds(owner), idsOf(original, hiddenShared, hiddenPersonal, legacyMutation, current, directPersonal, root));
    const canonicalLegacyMutation = (await request(owner, '?cursor=0&limit=30')).events.find(event => event.entityId === String(legacyMutation.aggregateId));
    assert.equal(canonicalLegacyMutation.payload.topicKey, hidden.key);
    await ConversationMember.updateOne({ conversation, user: owner }, { role: 'member' });
    assert.deepEqual(await pageIds(owner), idsOf(current, directPersonal, root));
    await ConversationMember.updateOne({ conversation, user: owner }, { role: 'owner' });

    const topicFanout = async (topic, sequence) => {
      emissions.length = 0;
      await broadcastToActiveConversationMembers({ io, conversationId: conversation, topicId: topic._id,
        topicKey: topic.key, conversationSequence: sequence, eventName: 'message:receive:topic', payload: { fixture: true },
      });
      return emissions.flatMap(item => item.rooms).sort();
    };
    assert.deepEqual(await topicFanout(hidden, 1), [`user:${owner}`]);
    assert.deepEqual(await topicFanout(visible, 1), [`user:${owner}`, `user:${member}`].sort());
    assert.deepEqual(await topicFanout(visible, 6), [`user:${owner}`, `user:${member}`, `user:${late}`].sort());
    assert.deepEqual(await topicFanout({ _id: id(), key: visible.key }, 6), []);

    // Sparse fixture cursors do not change the ordinary allocator or any other conversation.
    const scanCursor = Date.now() * 1000;
    const burst = Array.from({ length: 1001 }, (_, index) => ({
      _id: id(), topic: index < 1000 ? hidden : visible, sequence: 10 + index, cursor: scanCursor + index + 1,
    }));
    await Message.collection.insertMany(burst.map(item => ({ _id: item._id, group, conversation, sequence: item.sequence,
      topic: item.topic._id, topicKey: item.topic.key, topicSequence: item.sequence, type: 'text', sender: owner,
    })));
    await ChatOutboxEvent.collection.insertMany(burst.map(item => ({ eventId: randomUUID(), aggregateType: 'message', aggregateId: item._id,
      conversation, conversationSequence: item.sequence, syncCursor: item.cursor, status: 'published', eventType: 'message.created',
      audienceType: 'active_conversation_members', payload: { topicKey: item.topic.key, sequence: item.sequence },
    })));
    const started = performance.now();
    const afterBurst = await request(member, `?cursor=${scanCursor}&limit=1`);
    assert.deepEqual(afterBurst.events.map(row => row.entityId), [String(burst.at(-1)._id)]);
    assert.equal(afterBurst.pagination.nextCursor, burst.at(-1).cursor);
    assert.equal(afterBurst.pagination.hasMore, false);
    console.log(`One visible event after 1,000 hidden rows: ${Math.round(performance.now() - started)}ms on the local fixture.`);

    const [poll, edit, otherText, location, expired] = Array.from({ length: 5 }, id);
    const pollPayload = { question: 'Synthetic topic poll', options: ['Option A', 'Option B'], anonymous: true, multipleChoice: false, quiz: true, correctOptionIndex: 0 };
    const locationPayload = { latitude: 1, longitude: 2, label: 'Synthetic place', livePeriodSeconds: 900 };
    const fixtureRows = [
      { _id: poll, sequence: 1011, type: 'poll', richPayload: JSON.stringify(pollPayload) },
      { _id: edit, sequence: 1012 },
      { _id: otherText, sequence: 1013, sender: member },
      { _id: location, sequence: 1014, type: 'location', richPayload: JSON.stringify(locationPayload), richPayloadVersion: 1, liveLocationExpiresAt: new Date(Date.now() + 120000) },
      { _id: expired, sequence: 1015, expiresAt: new Date(0) },
    ].map((row, i) => ({ group, conversation, sender: owner, topic: hidden._id, topicKey: hidden.key, topicSequence: 1100 + i,
      type: 'text', content: 'synthetic mutation fixture', encrypted: false, version: 0, createdAt: new Date(), ...row,
    }));
    await Message.collection.insertMany(fixtureRows);
    const action = (user, method, path, body, expected = 200) => http(user, `/messages/${path}`, { method, body, expected });
    for (const actor of [member, late, removed]) {
      await action(actor, 'GET', `${poll}/poll`, undefined, 404);
      await action(actor, 'POST', `${poll}/poll-vote`, { optionIndexes: [0] }, 404);
      await action(actor, 'POST', `reaction/${edit}`, { emoji: '👍' }, 404);
      await action(actor, 'DELETE', `reaction/${edit}`, undefined, 404);
    }
    await ConversationMember.updateOne({ conversation, user: late }, { historyStartSequence: 7 });
    await action(late, 'POST', `reaction/${current.aggregateId}`, { emoji: '👍' }, 404);
    await action(owner, 'POST', `reaction/${expired}`, { emoji: '👍' }, 404);
    await action(member, 'PATCH', String(otherText), { expectedVersion: 0, content: 'Not allowed' }, 404);
    await action(member, 'DELETE', String(otherText), { deleteFor: 'everyone' }, 404);
    await action(member, 'DELETE', String(edit), { deleteFor: 'me' }, 404);
    assert.equal(await MessagePollVote.countDocuments({ message: poll }), 0);
    assert.equal((await Message.findById(otherText)).version, 0);
    assert.equal((await Message.findById(edit)).deletedBy.length, 0);

    const captureHttp = async (eventName, work) => {
      emissions.length = 0;
      await work();
      assert.deepEqual(emissions.map(({ name, rooms }) => [name, rooms]), [[eventName, [`user:${owner}`]]]);
    };
    await action(owner, 'GET', `${poll}/poll`);
    await captureHttp('message:poll-updated', async () => {
      const { state } = await action(owner, 'POST', `${poll}/poll-vote`, { optionIndexes: [0] });
      assert.deepEqual(state.counts, [1, 0]);
      assert.deepEqual(state.myOptionIndexes, [0]);
      assert.equal(state.totalVoters, 1);
      assert.equal(state.correctOptionIndex, 0);
    });
    assert.equal(emissions[0].payload.correctOptionIndex, undefined);
    assert.deepEqual(emissions[0].payload.myOptionIndexes, []);
    const pollEvent = await ChatOutboxEvent.findOne({ aggregateId: poll, eventType: 'message.poll_updated' }).select('+payload');
    assert.equal(pollEvent.audienceType, 'active_conversation_members');
    assert.equal(pollEvent.payload.topicKey, hidden.key);
    assert.ok(!pollEvent.payload.memberIds);
    await publish([pollEvent]);
    const pollPublished = await ChatOutboxEvent.findById(pollEvent._id);
    const pollCursor = pollPublished.syncCursor - 1;
    assert.ok((await request(owner, `?cursor=${pollCursor}&limit=20`)).events.some(event => event.entityId === String(poll)));
    assert.ok(!(await request(member, `?cursor=${pollCursor}&limit=20`)).events.some(event => event.entityId === String(poll)));

    const verifyMutationReplay = async (messageId, eventType, actor, excluded, work) => {
      emissions.length = 0;
      await work();
      assert.deepEqual(emissions, [], 'Topic edit/deletion must not broadcast message bodies');
      const event = await ChatOutboxEvent.findOne({ aggregateId: messageId, eventType }).select('+payload');
      assert.ok(event);
      assert.ok(!event.payload.content && !event.payload.caption && !event.payload.memberIds);
      await publish([event]);
      assert.deepEqual(emissions.flatMap(emission => emission.rooms), [`user:${actor}`]);
      assert.ok(emissions.every(emission => emission.name === 'chat:sync:available' && Object.keys(emission.payload).join() === 'cursor'));
      const published = await ChatOutboxEvent.findById(event._id);
      const marker = published.syncCursor || (await SyncEvent.findOne({ sourceOutboxEvent: event._id }).lean()).cursor;
      const pull = user => request(user, `?cursor=${marker - 1}&limit=1`);
      const [visibleEvent] = (await pull(actor)).events;
      assert.equal(visibleEvent.type, eventType);
      assert.equal(visibleEvent.entityId, String(messageId));
      assert.equal(visibleEvent.payload.topicKey, event.payload.topicKey);
      assert.ok(!(await pull(excluded)).events.some(row => row.entityId === String(messageId)));
      assert.equal(await ChatPushDelivery.countDocuments({ sourceOutboxEvent: event._id }), 0);
      return event;
    };
    await verifyMutationReplay(edit, 'message.updated', owner, member,
      () => action(owner, 'PATCH', String(edit), { expectedVersion: 0, content: 'Allowed owner edit' }));
    assert.equal((await ChatMessageSearchIndex.findOne({ message: edit })).topicKey, hidden.key);
    await Message.collection.updateOne({ _id: root.aggregateId }, { $set: { content: 'Allowed owner edit, group copy', createdAt: new Date(1) } });
    const rootSearch = await Message.findById(root.aggregateId).lean();
    await upsertMessageSearchIndex({ message: rootSearch, content: rootSearch.content });
    const searchPath = '/search?q=allowed%20owner%20edit&limit=1';
    const visibleSearch = await http(member, searchPath);
    assert.deepEqual(visibleSearch.results.map(row => row.messageId), [String(root.aggregateId)]);
    assert.deepEqual(visibleSearch.pagination, { hasMore: false, nextCursor: null });
    await http(member, `${searchPath}&conversationId=${conversation}&topicKey=${hidden.key}`, { expected: 404 });
    const ownerSearch = await http(owner, `${searchPath}&conversationId=${conversation}&senderId=${owner}`);
    assert.deepEqual(ownerSearch.results.map(row => row.messageId), [String(edit)]);
    assert.equal(ownerSearch.pagination.hasMore, true);
    const nextSearch = await http(owner, `${searchPath}&cursor=${encodeURIComponent(ownerSearch.pagination.nextCursor)}`);
    assert.deepEqual(nextSearch.results.map(row => row.messageId), [String(root.aggregateId)]);
    await ChatMessageSearchIndex.updateOne({ message: edit }, { topicKey: '' });
    assert.deepEqual(await http(member, searchPath), visibleSearch);
    await http(member, `/search/jump/${edit}`, { expected: 404 });
    assert.equal((await http(owner, `/search/jump/${edit}`)).topicKey, hidden.key);
    await action(owner, 'PATCH', String(edit), { expectedVersion: 0, content: 'Old version' }, 409);
    await action(owner, 'POST', `reaction/${edit}`, { emoji: '👍' });
    assert.equal((await Message.findById(edit)).reactions.length, 1);
    await action(owner, 'DELETE', `reaction/${edit}`);
    assert.equal((await Message.findById(edit)).reactions.length, 0);

    const startClient = async user => {
      const client = connect(`http://127.0.0.1:${server.address().port}`, { transports: ['websocket'], reconnection: false,
        auth: { token: tokenFor(user), deviceId: devices.get(user) },
      });
      clients.push(client);
      await once(client, 'connect', { signal: AbortSignal.timeout(5000) });
      const attached = sockets.sockets.sockets.get(client.id);
      for (const name of ['message:react', 'message:unreact']) {
        const [listener] = attached.listeners(name);
        attached.off(name, listener);
        attached.on(name, async (body, acknowledge) => { await listener(body); acknowledge(); });
      }
      return client;
    };
    const socketOwner = await startClient(owner);
    const socketMember = await startClient(member);
    await socketMember.timeout(5000).emitWithAck('message:react', { messageId: String(edit), emoji: '👍' });
    assert.equal((await Message.findById(edit)).reactions.length, 0);
    const reacted = once(socketOwner, 'message:reaction', { signal: AbortSignal.timeout(5000) });
    await socketOwner.timeout(5000).emitWithAck('message:react', { messageId: String(edit), emoji: '👍' });
    assert.equal((await reacted)[0].messageId, String(edit));
    assert.deepEqual((await Message.findById(edit)).reactions.map(reaction => String(reaction.user)), [String(owner)]);
    await socketOwner.timeout(5000).emitWithAck('message:unreact', { messageId: String(edit) });
    assert.equal((await Message.findById(edit)).reactions.length, 0);

    await captureHttp('message:live-location', () => action(owner, 'PATCH', `${location}/live-location`, { expectedVersion: 0, location: { latitude: 3, longitude: 4 } }));
    await captureHttp('message:live-location', () => action(owner, 'POST', `${location}/live-location/stop`, { expectedVersion: 1 }));
    process.env.CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED = 'true';
    await verifyMutationReplay(edit, 'message.deleted', owner, member, () => action(owner, 'DELETE', String(edit), { deleteFor: 'everyone' }));
    assert.equal((await Message.findById(edit)).deletedForEveryone, true);
    const personalHide = await verifyMutationReplay(current.aggregateId, 'message.hidden', member, owner,
      () => action(member, 'DELETE', String(current.aggregateId), { deleteFor: 'me' }));
    assert.equal(personalHide.audienceType, 'explicit');
    assert.deepEqual(personalHide.payload.audienceUserIds.map(String), [String(member)]);
    console.log('Forum message actions passed: HTTP and socket reactions, polls, live location, edit, delete, scoped search, history/expiry denial, hidden recipient scope');

    await Conversation.updateOne({ _id: conversation }, { status: 'archived' });
    assert.deepEqual((await request(member, `?cursor=${scanCursor}&limit=1`)).events, []);
    assert.deepEqual(await topicFanout(visible, 6), []);
    console.log('Forum visibility passed: mixed replay pagination, current role/history, missing and mismatched bindings, bounded topic fan-out, hidden push enqueue and queued push revocation');
  } finally {
    for (const client of clients) client.disconnect();
    if (sockets) await sockets.close();
    else if (server) await new Promise(resolve => server.close(resolve));
    try {
      await ChatPushDelivery.deleteMany({ sourceOutboxEvent: { $in: events } });
      for (const model of [SyncEvent, ChatOutboxEvent, Message, ConversationMember, ConversationTopic, MessagePollVote, MessageRevision, ChatMessageSearchIndex]) await model.deleteMany({ conversation });
      await Conversation.deleteOne({ _id: conversation });
      await DeviceSession.deleteMany({ user: { $in: users } });
      await User.deleteMany({ _id: { $in: users } });
    } finally { await mongoose.disconnect(); }
  }
};

run().catch(error => { console.error('[forum-visibility] Failed:', error.message); process.exitCode = 1; });
