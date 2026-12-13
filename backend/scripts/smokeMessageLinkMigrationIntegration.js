#!/usr/bin/env node
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const { allocateConversationSequence } = require('../services/conversationFoundationService');
const { migrateConversationMessages } = require('./migrateMessageConversationLinks');

const newId = () => new mongoose.Types.ObjectId();
const fixtureUri = 'mongodb://127.0.0.1:27017/lekhon_ci?replicaSet=lekhon_ci_rs&directConnection=true';
const run = async () => {
  assert.ok(process.env.NODE_ENV === 'test' && process.env.MONGODB_URI === fixtureUri,
    'Use only the isolated loopback CI replica-set fixture');
  await mongoose.connect(fixtureUri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 });
  const [directId, groupId, legacyGroup, sender, receiver, other] = Array.from({ length: 6 }, newId);
  const direct = { _id: directId, type: 'direct', directKey: `qa-links:${directId}`, status: 'active', createdBy: sender, lastSequence: 11 };
  const group = { _id: groupId, type: 'group', legacyGroup, status: 'active', createdBy: sender, lastSequence: 17 };
  const legacy = Array.from({ length: 513 }, (_, index) => ({
    _id: newId(), ...(index % 2 ? { sender, receiver } : { sender: receiver, receiver: sender }),
    ...(index % 3 ? { conversation: null } : {}),
    createdAt: new Date(Math.floor(index / 2) * 1000), content: `synthetic link fixture ${index}`,
  }));
  const current = { _id: newId(), conversation: directId, sequence: 8, sender, receiver, content: 'existing linked message' };
  const stale = { _id: newId(), conversation: groupId, group: legacyGroup, sequence: 22, sender, content: 'previously committed group link' };
  const unrelated = { _id: newId(), sender, receiver: other, content: 'unrelated legacy message' };
  const ids = [...legacy, current, stale, unrelated].map(row => row._id);
  const counter = async id => (await Conversation.findById(id).select('lastSequence').lean()).lastSequence;
  const migrate = (conversation, execute = true) => migrateConversationMessages({ conversation, execute, messageLimit: 128 });
  const counts = (pending, migrated) => ({ skipped: false, pending, migrated, remaining: pending - migrated });
  let fixtureVerified = false;

  try {
    const hello = await mongoose.connection.db.command({ hello: 1 });
    assert.ok(hello.setName === 'lekhon_ci_rs' && hello.isWritablePrimary);
    fixtureVerified = true;
    await Conversation.collection.insertMany([direct, group]);
    await ConversationMember.collection.insertMany([sender, receiver].map(user => ({ conversation: directId, user, status: 'active' })));
    await Message.collection.insertMany([...legacy.slice().reverse(), current, stale, unrelated]);
    assert.deepEqual(await migrate(direct, false), counts(513, 0));
    assert.equal(await counter(directId), 11);
    assert.equal(await Message.countDocuments({ conversation: directId }), 1);

    for (let batch = 0; batch < 4; batch += 1) {
      assert.deepEqual(await migrate(direct), counts(513 - batch * 128, 128));
      assert.equal(await counter(directId), 11 + (batch + 1) * 128);
    }
    const beforeFinalBatch = await counter(directId);
    const updateOne = Conversation.updateOne;
    try {
      Conversation.updateOne = (_filter, _update, { session }) => ({
        maxTimeMS: async () => {
          assert.equal(await Message.countDocuments({ conversation: directId }).session(session), 514);
          assert.equal(await Message.countDocuments({ conversation: directId }), 513);
          throw new Error('Synthetic interruption after final link write');
        },
      });
      await assert.rejects(() => migrate(direct), /Synthetic interruption after final link write/);
    } finally {
      Conversation.updateOne = updateOne;
    }
    assert.equal(await counter(directId), beforeFinalBatch);
    assert.equal(await Message.countDocuments({ conversation: directId }), 513);
    assert.deepEqual(await migrate(direct, false), counts(1, 0));
    assert.deepEqual(await migrate(direct), counts(1, 1));
    assert.deepEqual(await migrate(direct), counts(0, 0));
    assert.equal(await counter(directId), 524);
    const migrated = await Message.find({ conversation: directId, _id: { $ne: current._id } }).sort({ sequence: 1 }).lean();
    assert.deepEqual(migrated.map(row => [String(row._id), row.sequence, row.clientMessageId, row.content]),
      legacy.map((row, index) => [String(row._id), 12 + index, `legacy:${row._id}`, row.content]));
    assert.deepEqual(await Message.collection.findOne({ _id: current._id }), current);
    assert.deepEqual(await Message.collection.findOne({ _id: unrelated._id }), unrelated);

    assert.deepEqual(await migrate(group, false), counts(0, 0));
    assert.equal(await counter(groupId), 17);
    assert.deepEqual(await migrate(group), counts(0, 0));
    assert.equal(await counter(groupId), 22);
    assert.equal(await allocateConversationSequence({ conversationId: groupId }), 23);
    assert.deepEqual(await migrate(group), counts(0, 0));
    assert.equal(await counter(groupId), 23);
    console.log('513 legacy links migrated in bounded batches. Final batch rolled back, resumed once, and stale counters recovered without rewinding.');
  } finally {
    try {
      if (fixtureVerified) {
        await Message.deleteMany({ _id: { $in: ids } });
        await ConversationMember.deleteMany({ conversation: directId });
        await Conversation.deleteMany({ _id: { $in: [directId, groupId] } });
      }
    } finally {
      await mongoose.disconnect();
    }
  }
};

run().catch(error => {
  console.error('[message-link-migration-integration] Failed:', error.message);
  process.exitCode = 1;
});
