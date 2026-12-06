#!/usr/bin/env node
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');

const fixtureUri = 'mongodb://127.0.0.1:27017/lekhon_ci?replicaSet=lekhon_ci_rs&directConnection=true';
assert.ok(process.env.NODE_ENV === 'test' && process.env.MONGODB_URI === fixtureUri,
  'Use only the isolated loopback CI replica-set fixture');
process.env.CHAT_PHASE2_RICH_MESSAGES_ENABLED = 'true';
process.env.CHAT_PHASE2_MEDIA_PIPELINE_ENABLED = 'true';
process.env.CHAT_MEDIA_CLEANUP_CLAIM_MS = '60000';
process.env.CHAT_MEDIA_ORPHAN_HOURS = '1';
process.env.CHAT_MEDIA_QUARANTINE_RETENTION_DAYS = '30';

const ChatMediaAsset = require('../models/ChatMediaAsset');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const ChatSequenceCounter = require('../models/ChatSequenceCounter');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const User = require('../models/User');
const cloudinary = require('../utils/cloudinary');
const { processChatMediaCleanupBatch, dueFilter } = require('../jobs/cleanupChatMediaAssets');
const { ensureDirectConversation } = require('../services/conversationFoundationService');
const { sendDirectMediaCommand } = require('../services/orderedMessageCommandService');
const { prepareChatFixtureIndexes } = require('./prepareChatCiDatabase');
const fileRoutes = require('../routes/fileRoutes');

const cancel = async (asset, userId) => {
  const handler = fileRoutes.stack.find(layer => layer.route?.path === '/assets/:assetId' && layer.route.methods.delete)
    .route.stack.at(-1).handle;
  let status = 200;
  await handler({ user: { _id: userId }, params: { assetId: String(asset._id) } }, {
    status(value) { status = value; return this; },
    json() { return this; },
  });
  return status;
};

const run = async () => {
  const userIds = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  const [owner, receiver] = userIds;
  const label = `media-cleanup-${randomUUID()}`;
  const originalDestroy = cloudinary.uploader.destroy;
  let conversation;
  try {
    await mongoose.connect(fixtureUri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 });
    const hello = await mongoose.connection.db.command({ hello: 1 });
    assert.ok(hello.setName === 'lekhon_ci_rs' && hello.isWritablePrimary);
    await prepareChatFixtureIndexes();
    await ChatMediaAsset.createIndexes();
    const now = new Date();
    assert.equal(await ChatMediaAsset.countDocuments({ $or: [dueFilter(now), { status: 'deleted' }] }), 0,
      'fixture must have no unrelated due media or deletion records');
    await User.collection.insertMany(userIds.map((_id, index) => ({
      _id, username: `${label}-${index}`, email: `${label}-${index}@example.invalid`, isActive: true, blockedUsers: [],
    })));
    conversation = await ensureDirectConversation({ leftUserId: owner, rightUserId: receiver });
    const base = {
      owner, conversation: conversation._id, kind: 'document', storageProvider: 'cloudinary',
      providerMetadata: { resourceType: 'raw', deliveryType: 'authenticated', format: 'pdf' },
      mimeType: 'application/pdf', originalName: 'synthetic.pdf', byteSize: 100,
    };
    const [cancelled, linked, orphan, held, interrupted] = await ChatMediaAsset.create([
      { ...base, status: 'ready', storageKey: `${label}/cancelled` },
      { ...base, status: 'ready', storageKey: `${label}/linked` },
      { ...base, status: 'ready', storageKey: `${label}/orphan` },
      { ...base, status: 'quarantined', storageKey: `${label}/held`, preservationHoldUntil: new Date(now.getTime() + 86400000) },
      { ...base, status: 'ready', storageKey: `${label}/interrupted` },
    ]);
    const send = asset => sendDirectMediaCommand({
      senderId: owner, receiverId: receiver, assetIds: [String(asset._id)], clientMessageId: randomUUID(),
    });
    const state = asset => ChatMediaAsset.findById(asset._id).select('+cleanup.lastErrorCode').lean();
    const providerEntered = Promise.withResolvers();
    const finishProvider = Promise.withResolvers();
    const calls = [];
    cloudinary.uploader.destroy = async key => {
      calls.push(key);
      assert.equal(key, `${label}/cancelled`);
      providerEntered.resolve();
      await finishProvider.promise;
      return { result: 'ok' };
    };
    assert.equal(await cancel(cancelled, receiver), 404);
    assert.equal(calls.length, 0);
    const cancellation = cancel(cancelled, owner);
    try {
      await Promise.race([providerEntered.promise, cancellation.then(() => { throw new Error('cancel did not reach provider'); })]);
      assert.equal((await state(cancelled)).status, 'deleting');
      await assert.rejects(() => send(cancelled), { code: 'MEDIA_NOT_READY' });
      assert.equal(await cancel(cancelled, owner), 404);
      assert.equal(await Message.countDocuments({ conversation: conversation._id }), 0);
      assert.equal(await ChatOutboxEvent.countDocuments({ conversation: conversation._id }), 0);
    } finally {
      finishProvider.resolve();
      assert.equal(await cancellation, 200);
    }
    assert.equal(await state(cancelled), null);

    const accepted = await send(linked);
    assert.equal(await cancel(linked, owner), 404);
    const old = new Date(now.getTime() - 40 * 86400000);
    await ChatMediaAsset.collection.updateMany({ _id: { $in: [linked._id, orphan._id, held._id] } }, { $set: { updatedAt: old } });
    cloudinary.uploader.destroy = async key => {
      calls.push(key);
      assert.equal(key, `${label}/orphan`);
      if (calls.length === 2) throw Object.assign(new Error('Synthetic timeout after provider deleted object'), { code: 'ETIMEDOUT' });
      return { result: 'not found' };
    };
    assert.equal((await processChatMediaCleanupBatch(now)).failed, 1);
    assert.equal((await state(orphan)).status, 'deleting');
    assert.equal((await state(orphan)).cleanup.lastErrorCode, 'ETIMEDOUT');
    await assert.rejects(() => send(orphan), { code: 'MEDIA_NOT_READY' });
    assert.equal((await processChatMediaCleanupBatch(now)).cleaned, 0);
    assert.equal(calls.length, 2);
    assert.equal((await processChatMediaCleanupBatch(new Date(now.getTime() + 60001))).cleaned, 1);
    assert.deepEqual(calls, [`${label}/cancelled`, `${label}/orphan`, `${label}/orphan`]);
    assert.equal((await state(orphan)).status, 'deleted');
    assert.equal((await state(held)).status, 'quarantined');
    assert.equal(String((await state(linked)).message), String(accepted.messages[0]._id));
    assert.equal(await Message.countDocuments({ conversation: conversation._id }), 1);
    assert.equal(await ChatOutboxEvent.countDocuments({ conversation: conversation._id }), 1);

    cloudinary.uploader.destroy = async key => {
      assert.equal(key, `${label}/interrupted`);
      return { result: 'unknown' };
    };
    assert.equal(await cancel(interrupted, owner), 500);
    assert.equal((await state(interrupted)).status, 'deleting');
    assert.equal((await state(interrupted)).cleanup.lastErrorCode, 'MEDIA_DELETION_UNCONFIRMED');
    cloudinary.uploader.destroy = async key => {
      assert.equal(key, `${label}/interrupted`);
      return { result: 'not found' };
    };
    assert.equal((await processChatMediaCleanupBatch(new Date(Date.now() + 60001))).cleaned, 1);
    assert.equal(await state(interrupted), null);
    console.log('Media cleanup drill passed: cancel/send ordering, ownership, hold, provider timeout and safe retry');
  } finally {
    cloudinary.uploader.destroy = originalDestroy;
    try {
      if (conversation) {
        const scope = { conversation: conversation._id };
        for (const model of [ChatMediaAsset, ChatOutboxEvent, Message, ChatSequenceCounter, ConversationMember]) await model.deleteMany(scope);
        await Conversation.deleteOne({ _id: conversation._id });
      }
      if (mongoose.connection.readyState === 1) await User.deleteMany({ _id: { $in: userIds } });
    } finally {
      await mongoose.disconnect();
    }
  }
};

run().catch(error => {
  console.error('[chat-media-cleanup-drill] Failed:', error.message);
  process.exitCode = 1;
});
