#!/usr/bin/env node
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ConversationPin = require('../models/ConversationPin');
const ConversationTopic = require('../models/ConversationTopic');
const ConversationTopicPin = require('../models/ConversationTopicPin');
const Message = require('../models/Message');
const ReadCursor = require('../models/ReadCursor');
const User = require('../models/User');
const { listSharedMedia, listGroupPins, pinGroupMessage, unpinGroupMessage } = require('../services/groupExperienceService');
const { listTopicMessages, listTopicPins, markTopicRead, pinTopicMessage, unpinTopicMessage } = require('../services/groupTopicService');
const { prepareChatFixtureIndexes } = require('./prepareChatCiDatabase');

const uri = 'mongodb://127.0.0.1:27017/lekhon_ci?replicaSet=lekhon_ci_rs&directConnection=true';
const id = () => new mongoose.Types.ObjectId();
const run = async () => {
  assert.ok(process.env.NODE_ENV === 'test' && process.env.MONGODB_URI === uri, 'Use only the isolated loopback CI replica-set fixture');
  Object.assign(process.env, {
    CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED: 'true', CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED: 'true', CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED: 'true',
    CHAT_PHASE3_FORUM_TOPICS_ENABLED: 'true',
  });
  await mongoose.connect(uri, { autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 5000 });
  const hello = await mongoose.connection.db.command({ hello: 1 });
  assert.ok(hello.setName === 'lekhon_ci_rs' && hello.isWritablePrimary);
  const [groupId, conversation, owner, member, late] = Array.from({ length: 5 }, id);
  const userIds = [owner, member, late];

  try {
    await Promise.all([prepareChatFixtureIndexes(), ChatMediaAsset.createIndexes(), ConversationPin.createIndexes(), ConversationTopic.createIndexes(), ConversationTopicPin.createIndexes(), ReadCursor.createIndexes()]);
    await User.collection.insertMany(userIds.map(_id => ({ _id, username: `fixture-forum-media-${_id}`, isActive: true, authVersion: 0 })));
    await Conversation.collection.insertOne({ _id: conversation, legacyGroup: groupId, type: 'group', status: 'active', createdBy: owner, groupPinsCount: 3, groupPinsVersion: 0 });
    await ConversationMember.insertMany(userIds.map(user => ({ conversation, user, role: user === owner ? 'owner' : 'member', status: 'active',
      permissions: { pinMessages: true }, historyStartSequence: user === late ? 4 : 0,
    })));
    const [hidden, visible] = await ConversationTopic.create(['hidden', 'closed'].map(status => ({
      conversation, legacyGroup: groupId, status, key: randomUUID(), title: `Fixture ${status}`, createdBy: owner, updatedBy: owner, pinCount: 2,
    })));
    const addFile = async ({ sequence, topic, mediaAsset, ...fields }) => {
      const message = id();
      const asset = mediaAsset || (await ChatMediaAsset.create({ conversation, message, owner, status: 'ready', kind: 'document',
        storageProvider: 'cloudinary', storageKey: `private-fixture-${message}`, byteSize: 10, mimeType: 'text/plain',
      }))._id;
      await Message.collection.insertOne({ _id: message, conversation, group: groupId, sender: owner, sequence, type: 'document',
        content: `caption-${sequence}`, caption: `caption-${sequence}`, fileName: `file-${sequence}.txt`, mediaAsset: asset,
        ...(topic ? { topic: topic._id, topicKey: topic.key, topicSequence: sequence } : {}),
        ...fields,
      });
      return { message, asset };
    };
    const root = await addFile({ sequence: 1 });
    const preJoin = await addFile({ sequence: 2, topic: visible });
    const allowed = await addFile({ sequence: 4, topic: visible });
    const hiddenFile = await addFile({ sequence: 5, topic: hidden });
    const expired = await addFile({ sequence: 6, topic: visible, expiresAt: new Date(0) });
    const wrongKey = await addFile({ sequence: 7, topic: hidden, topicKey: visible.key });
    const viewOnce = await addFile({ sequence: 8, topic: visible, viewOnce: true });
    const wrongAsset = await addFile({ sequence: 9, topic: visible, mediaAsset: hiddenFile.asset });
    await addFile({ sequence: 10, topic: visible, deletedBy: [late, member] });

    const firstPage = await listSharedMedia({ groupId, userId: member, limit: 2 });
    assert.deepEqual(firstPage.media.map(row => String(row.id)), [String(wrongAsset.message), String(allowed.message)]);
    assert.equal(firstPage.media[0].mediaAsset, null);
    assert.equal(String(firstPage.media[1].mediaAsset._id), String(allowed.asset));
    assert.equal(firstPage.pagination.nextBeforeSequence, 4);
    assert.doesNotMatch(JSON.stringify(firstPage), /private-fixture|file-5|file-6|file-7|file-8/);
    const continuation = await listSharedMedia({ groupId, userId: member, beforeSequence: firstPage.pagination.nextBeforeSequence, limit: 2 });
    assert.deepEqual(continuation.media.map(row => String(row.id)), [String(preJoin.message), String(root.message)]);
    assert.equal(continuation.pagination.hasMore, false);
    assert.deepEqual((await listSharedMedia({ groupId, userId: late })).media.map(row => String(row.id)), [String(wrongAsset.message), String(allowed.message)]);
    assert.ok((await listSharedMedia({ groupId, userId: owner })).media.some(row => String(row.id) === String(hiddenFile.message)));

    await ConversationPin.insertMany([root, hiddenFile, expired].map(({ message }) => ({ conversation, message, pinnedBy: owner, scope: 'conversation' })));
    await ConversationTopicPin.insertMany([{ topic: visible, records: [allowed, hiddenFile] }, { topic: hidden, records: [hiddenFile] }]
      .flatMap(({ topic, records }) => records.map(({ message }) => ({ conversation, topic: topic._id, message, pinnedBy: owner }))));
    const rootPins = await listGroupPins({ groupId, userId: member });
    assert.deepEqual(rootPins.pins.map(row => String(row.message.id)), [String(root.message)]);
    assert.equal(rootPins.pinCount, 1);
    const pinRequest = { groupId, actorUserId: owner, expectedPinsVersion: 0 };
    await assert.rejects(() => pinGroupMessage({ ...pinRequest, messageId: hiddenFile.message }), { statusCode: 404 });
    await assert.rejects(() => unpinGroupMessage({ ...pinRequest, actorUserId: member, messageId: hiddenFile.message }), { statusCode: 404 });
    assert.equal((await pinGroupMessage({ ...pinRequest, messageId: root.message })).outcome, 'already_pinned');
    const topicPins = await listTopicPins({ groupId, userId: member, topicKey: visible.key });
    assert.deepEqual(topicPins.pins.map(row => String(row.message.id)), [String(allowed.message)]);
    assert.equal(topicPins.pinCount, 1);
    assert.equal(String(topicPins.pins[0].message.mediaAsset._id), String(allowed.asset));
    await assert.rejects(() => listTopicPins({ groupId, userId: member, topicKey: hidden.key }), { statusCode: 404 });
    await assert.rejects(() => pinTopicMessage({ ...pinRequest, messageId: hiddenFile.message, topicKey: visible.key }), { statusCode: 404 });
    await assert.rejects(() => pinTopicMessage({ ...pinRequest, messageId: viewOnce.message, topicKey: visible.key }), { statusCode: 404 });
    await assert.rejects(() => unpinTopicMessage({ ...pinRequest, messageId: hiddenFile.message, topicKey: visible.key }), { statusCode: 404 });

    await assert.rejects(() => listTopicMessages({ groupId, userId: member, topicKey: hidden.key }), { statusCode: 404 });
    const visibleHistory = { groupId, userId: late, topicKey: visible.key };
    const history = await listTopicMessages(visibleHistory);
    assert.deepEqual(history.messages.map(row => String(row.id)), [String(allowed.message), String(viewOnce.message), String(wrongAsset.message)]);
    const received = history.messages[0];
    assert.equal(received.caption, 'caption-4');
    assert.equal(String(received.mediaAsset._id), String(allowed.asset));
    assert.equal(history.messages[1].allowDownload, false);
    assert.equal(history.messages[2].mediaAsset, null);
    const anchored = await listTopicMessages({ ...visibleHistory, atTopicSequence: '9', limit: 2 });
    assert.deepEqual(anchored.messages.map(row => row.topicSequence), [8, 9]);
    assert.equal(anchored.pagination.nextBeforeTopicSequence, 8);
    assert.deepEqual((await listTopicMessages({ ...visibleHistory, beforeTopicSequence: 8 })).messages.map(row => row.topicSequence), [4]);
    for (const denied of [2, 5, 6, 7, 10, 99]) {
      await assert.rejects(() => listTopicMessages({ ...visibleHistory, atTopicSequence: denied }), { statusCode: 404, code: 'TOPIC_MESSAGE_NOT_FOUND' });
    }
    await assert.rejects(() => listTopicMessages({ ...visibleHistory, topicKey: hidden.key, atTopicSequence: 5 }), { statusCode: 404 });
    for (const malformed of ['0', '', '3.5', '1e3', {}, ['4'], '9007199254740992']) {
      await assert.rejects(() => listTopicMessages({ ...visibleHistory, atTopicSequence: malformed }), { statusCode: 400 });
    }
    await assert.rejects(() => listTopicMessages({ ...visibleHistory, beforeTopicSequence: 8, atTopicSequence: 4 }), { statusCode: 400 });
    await ConversationTopic.updateOne({ _id: visible._id }, { lastSequence: 10 });
    assert.equal((await markTopicRead({ ...visibleHistory, sequence: 0 })).readSequence, 0);
    assert.equal(await ReadCursor.countDocuments({ conversation, user: late }), 0);
    for (const denied of [2, 5, 6, 7, 10, 99, [4], null]) {
      await assert.rejects(() => markTopicRead({ ...visibleHistory, sequence: denied }), { statusCode: 409, code: 'SEQUENCE_CONFLICT' });
    }
    const { topic: beforeRead } = await listTopicMessages(visibleHistory);
    assert.equal(beforeRead.canPostText, false);
    assert.equal(beforeRead.readSequence, 0);
    await Promise.all([4, 9, 8, 4].map(sequence => markTopicRead({ ...visibleHistory, sequence })));
    assert.equal((await markTopicRead({ ...visibleHistory, sequence: 4 })).readSequence, 9);
    const { topic: afterRead } = await listTopicMessages(visibleHistory);
    assert.equal(afterRead.readSequence, 9);
    assert.deepEqual((await ReadCursor.find({ conversation, user: late }).lean()).map(row => row.topicKey), [visible.key]);
    await assert.rejects(() => markTopicRead({ ...visibleHistory, topicKey: hidden.key, sequence: 5 }), { statusCode: 404 });
    await Conversation.updateOne({ _id: conversation }, { contentProtectionEnabled: true });
    assert.ok((await listTopicMessages({ groupId, userId: owner, topicKey: visible.key })).messages.every(row => row.allowDownload === false));
    console.log('Forum media views passed: visibility before pagination, scoped pins, last-joined history, expired and view-once exclusions, and safe linked attachment metadata');
  } finally {
    try {
      for (const model of [ConversationPin, ConversationTopicPin, ConversationTopic, ConversationMember, ChatMediaAsset, Message, ReadCursor]) await model.deleteMany({ conversation });
      await Conversation.deleteOne({ _id: conversation });
      await User.deleteMany({ _id: { $in: userIds } });
    } finally { await mongoose.disconnect(); }
  }
};

run().catch(error => { console.error('[forum-media-views] Failed:', error.message); process.exitCode = 1; });
