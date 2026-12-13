#!/usr/bin/env node
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const uri = 'mongodb://127.0.0.1:27017/lekhon_ci?replicaSet=lekhon_ci_rs&directConnection=true';
assert.ok(process.env.NODE_ENV === 'test' && process.env.MONGODB_URI === uri,
  'Use only the isolated loopback CI replica-set fixture');
process.env.CHAT_PHASE2_MESSAGE_LIFECYCLE_ENABLED = 'true';
process.env.CHAT_PHASE2_CHAT_ORGANIZATION_ENABLED = 'false';
process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_SEARCH_HMAC_SECRET = randomUUID() + randomUUID();
process.env.CHAT_PHASE4_CHANNEL_RICH_POSTS_ENABLED = 'true';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.MESSAGE_RETENTION_DAYS = '30';

const { encrypt } = require('../utils/encryption');
const { ensureDirectConversation } = require('../services/conversationFoundationService');
const { prepareChatFixtureIndexes } = require('./prepareChatCiDatabase');
const Channel = require('../models/Channel');
const ChannelPostForward = require('../models/ChannelPostForward');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ConversationTopic = require('../models/ConversationTopic');
const Group = require('../models/Group');
const Message = require('../models/Message');
const Notification = require('../models/Notification');
const User = require('../models/User');

const id = () => new mongoose.Types.ObjectId();
const day = 86400000;

const run = async () => {
  const [actor, author, outsider, group, forum, topic, channel, broadcast] = Array.from({ length: 8 }, id);
  const people = [actor, author, outsider];
  const fixture = `saved-forward-${randomUUID()}`;
  let server;
  try {
    await mongoose.connect(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 });
    const hello = await mongoose.connection.db.command({ hello: 1 });
    assert.ok(hello.setName === 'lekhon_ci_rs' && hello.isWritablePrimary);
    await prepareChatFixtureIndexes();
    await User.collection.insertMany(people.map((_id, index) => ({ _id, username: `${fixture}-${index}`,
      email: `${fixture}-${index}@example.invalid`, isActive: true, authVersion: 0 })));
    const app = express();
    app.use(express.json());
    app.use('/messages/search', require('../routes/chatSearchRoutes'));
    app.use('/messages', require('../routes/messageRoutes'));
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const request = async (path, expected, body, user = actor) => {
      const headers = { 'content-type': 'application/json' };
      if (user) headers.authorization = `Bearer ${jwt.sign({ id: String(user), authVersion: 0, tokenType: 'access' }, process.env.JWT_SECRET)}`;
      const response = await fetch(`http://127.0.0.1:${server.address().port}/messages${path}`, {
        method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(12000),
      });
      const data = await response.json();
      assert.ok([expected].flat().includes(response.status), `${path}: ${response.status} ${JSON.stringify(data)}`);
      return { status: response.status, data, cache: response.headers.get('cache-control') };
    };
    const copy = (messageId, status, user = actor, clientMessageId = randomUUID()) => request('/saved/forward', status, { messageId, clientMessageId }, user);
    const ordinaryForward = (messageId, status) => request('/forward', status, { messageId, targets: [{ receiverId: outsider, clientMessageId: randomUUID() }] });
    const seed = async fields => (await Message.collection.insertOne({
      sender: author, receiver: actor, type: 'text', content: encrypt('fixture original'), encrypted: true,
      createdAt: new Date(), ...fields,
    })).insertedId;

    const direct = await ensureDirectConversation({ leftUserId: author, rightUserId: actor });
    const source = await seed({ conversation: direct._id, sequence: 1, spoiler: true });
    await copy(source, 401, null);
    await copy(source, 404);
    process.env.CHAT_PHASE2_CHAT_ORGANIZATION_ENABLED = 'true';
    await request('/saved/forward', 400, { messageId: source, content: 'not source text' });
    process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'false';
    await copy(source, 503);
    process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
    await copy(source, 404, outsider);

    const key = randomUUID();
    const raced = await Promise.all([copy(source, [200, 201], actor, key), copy(source, [200, 201], actor, key)]);
    assert.deepEqual(raced.map(row => row.status).sort(), [200, 201]);
    const created = raced.find(row => row.status === 201);
    const saved = created.data.message;
    assert.equal(created.cache, 'private, no-store');
    assert.equal(raced[0].data.message._id, raced[1].data.message._id);
    assert.equal(saved.forwardedFrom, String(source));
    assert.equal(saved.forwardedFromSender, String(author));
    assert.equal(saved.content, 'fixture original');
    assert.equal(saved.spoiler, true);
    const different = await seed({ conversation: direct._id, sequence: 2 });
    await copy(different, 409, actor, key);
    await request('/saved', 400, { content: 'reserved namespace', clientMessageId: saved.clientMessageId });
    await ConversationMember.updateOne({ conversation: direct._id, user: actor }, { status: 'left' });
    await copy(source, 404, actor, key);
    await ConversationMember.updateOne({ conversation: direct._id, user: actor }, { status: 'active' });
    await Message.updateOne({ _id: source }, { $addToSet: { deletedBy: actor } });
    await copy(source, 404, actor, key);
    await ordinaryForward(source, 404);

    await copy(await seed({ conversation: direct._id, sequence: 3, expiresAt: new Date(Date.now() + day) }), 403);
    await copy(await seed({ conversation: direct._id, sequence: 4, expiresAt: new Date(Date.now() - day) }), 404);
    await copy(await seed({ conversation: direct._id, sequence: 5, viewOnce: true }), 403);
    await copy(await seed({ conversation: direct._id, sequence: 6, allowDownload: false }), 403);
    await copy(await seed({ conversation: direct._id, sequence: 7, type: 'image' }), 409);
    const legacyCreatedAt = new Date(Date.now() - day);
    const legacy = await seed({ createdAt: legacyCreatedAt, content: encrypt('legacydeadline fixture') });
    const legacySaved = (await copy(legacy, 201)).data.message;
    const ordinary = (await ordinaryForward(legacy, 200)).data.results[0].message;
    const deadline = new Date(legacyCreatedAt.getTime() + day * 30);
    for (const message of [legacySaved, ordinary]) {
      assert.equal((await Message.findById(message._id).lean()).expiresAt.toISOString(), deadline.toISOString());
    }
    await copy(await seed({ createdAt: new Date(Date.now() - 31 * day) }), 404);
    await ordinaryForward(legacySaved._id, 403);

    await Group.collection.insertOne({ _id: group, members: [actor, author], owner: author, contentProtectionEnabled: false });
    await Conversation.collection.insertOne({ _id: forum, type: 'group', legacyGroup: group, status: 'active', createdBy: author });
    await ConversationMember.create({ conversation: forum, user: actor, role: 'member', historyStartSequence: 7 });
    await ConversationTopic.collection.insertOne({ _id: topic, conversation: forum, key: 'news', status: 'hidden' });
    const discussion = await seed({ receiver: null, group, conversation: forum, sequence: 6, topic, topicKey: 'news' });
    await copy(discussion, 404);
    await ConversationMember.updateOne({ conversation: forum, user: actor }, { historyStartSequence: 6 });
    await copy(discussion, 404);
    await ConversationTopic.updateOne({ _id: topic }, { status: 'open' });
    await Conversation.updateOne({ _id: forum }, { contentProtectionEnabled: true });
    await copy(discussion, 403);
    await ordinaryForward(discussion, 403);
    await Conversation.updateOne({ _id: forum }, { contentProtectionEnabled: false });
    await copy(discussion, 201);

    await Channel.collection.insertOne({ _id: channel, conversation: broadcast, key: randomUUID(), status: 'active' });
    await Conversation.collection.insertOne({ _id: broadcast, type: 'channel', status: 'active', createdBy: author, contentProtectionEnabled: true });
    await ConversationMember.create({ conversation: broadcast, user: actor, role: 'subscriber', historyStartSequence: 4 });
    const post = await seed({ receiver: null, channel, channelPostNumber: 3, sequence: 3, conversation: broadcast, channelAuthorProfileVisible: false });
    await copy(post, 404);
    await ConversationMember.updateOne({ conversation: broadcast, user: actor }, { historyStartSequence: 3 });
    await copy(post, 403);
    await Conversation.updateOne({ _id: broadcast }, { contentProtectionEnabled: false });
    const savedPost = (await copy(post, 201)).data.message;
    assert.equal(savedPost.forwardedFromSender, null);
    assert.equal(await ChannelPostForward.countDocuments({ channel }), 0);

    const searchPath = `/search?q=legacydeadline&conversationId=${saved.conversation}`;
    assert.equal((await request(searchPath, 200)).data.results[0].messageId, legacySaved._id);
    await request(`/search/jump/${legacySaved._id}`, 200);
    await Message.updateMany({ _id: { $in: [legacySaved._id, ordinary._id] } }, { expiresAt: new Date(Date.now() - day) });
    assert.deepEqual((await request(searchPath, 200)).data.results, []);
    await request(`/search/jump/${legacySaved._id}`, 404);
    assert.deepEqual((await request(`/${outsider}`, 200)).data.messages, []);
    const history = (await request('/saved', 200)).data.messages;
    assert.deepEqual(history.map(row => row.sequence), [1, 3, 4]);
    assert.equal(history[0].forwardedFrom, String(source));
    assert.equal(history[0].spoiler, true);
    assert.deepEqual((await request('/saved', 200, undefined, outsider)).data.messages, []);
    const events = await ChatOutboxEvent.find({ conversation: saved.conversation }).select('+payload').lean();
    assert.equal(events.length, 4);
    assert.ok(events.every(row => row.payload.silent && String(row.payload.audienceUserIds[0]) === String(actor) && row.payload.audienceUserIds.length === 1));
    console.log('Saved text forwarding verified: source authorization, contention, attribution, retention, and private events');
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    try {
      if (mongoose.connection.readyState === 1) {
        const userScope = { $in: people };
        const conversations = await Conversation.find({ createdBy: userScope }).distinct('_id');
        const scope = { conversation: { $in: conversations } };
        await Message.deleteMany({ sender: userScope });
        for (const model of [ChatMessageSearchIndex, ChatOutboxEvent, ConversationMember, ConversationTopic]) await model.deleteMany(scope);
        await Conversation.deleteMany({ _id: { $in: conversations } });
        await Notification.deleteMany({ sender: userScope });
        await Channel.deleteOne({ _id: channel });
        await Group.deleteOne({ _id: group });
        await User.deleteMany({ _id: userScope });
      }
    } finally {
      await mongoose.disconnect();
    }
  }
};

run().catch(error => {
  console.error('[saved-forward-integration] Failed:', error.message);
  process.exitCode = 1;
});
