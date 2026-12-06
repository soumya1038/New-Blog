#!/usr/bin/env node
require('dotenv').config();

const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Message = require('../models/Message');
const cloudinary = require('../utils/cloudinary');
const { deleteMessage } = require('../controllers/messageController');
const fileRoutes = require('../routes/fileRoutes');
const { pendingTombstoneMedia, tombstoneMediaDue } = require('../services/messageMediaCleanupService');
const { assertMessageRetentionIndexes } = require('../utils/messageRetentionIndexes');
const {
  buildRetentionClaimQuery,
  cleanupClaimedMessage,
} = require('../jobs/cleanupExpiredMessages');

const invoke = async (handler, req) => {
  const result = { status: 200 };
  await handler(req, {
    status(code) { result.status = code; return this; },
    set() { return this; },
    json(body) { result.body = body; return this; },
  });
  return result;
};

const run = async () => {
  if (!process.env.MONGODB_URI || process.env.NODE_ENV === 'production') {
    throw new Error('A non-production MongoDB connection is required');
  }
  await mongoose.connect(process.env.MONGODB_URI, {
    autoIndex: false,
    autoCreate: false,
    serverSelectionTimeoutMS: 8000,
  });
  // Future test locks prevent a normally scheduled worker from processing these rows.
  const now = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const cutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const staleLock = new Date(now.getTime() - 2 * 60 * 60 * 1000);
  const old = new Date(cutoff.getTime() - 1000);
  const overdue = new Date(now.getTime() - 1000);
  const future = new Date(now.getTime() + 1000);
  const conversation = new mongoose.Types.ObjectId();
  const makeMessage = fields => ({
    _id: new mongoose.Types.ObjectId(),
    sender: new mongoose.Types.ObjectId(),
    receiver: new mongoose.Types.ObjectId(),
    content: 'synthetic retention fixture',
    createdAt: old,
    updatedAt: old,
    cleanupStartedAt: staleLock,
    ...fields,
  });
  const eligible = [
    makeMessage({ conversation: null }),
    makeMessage({}),
    makeMessage({ conversation, expiresAt: overdue }),
  ];
  const protectedMessages = [
    makeMessage({ conversation: null, createdAt: overdue }),
    makeMessage({ conversation, expiresAt: null }),
    makeMessage({ conversation, expiresAt: future }),
    makeMessage({ conversation, expiresAt: overdue, cleanupStartedAt: now }),
  ];
  const mediaAsset = new mongoose.Types.ObjectId();
  const file = makeMessage({
    conversation,
    cleanupStartedAt: now,
    type: 'document',
    fileName: 'synthetic.pdf',
    fileUrl: 'https://example.invalid/synthetic.pdf',
    cloudinaryPublicId: `synthetic/retention-${mediaAsset}`,
    mediaAsset,
  });
  const channelTombstone = makeMessage({
    conversation, channel: new mongoose.Types.ObjectId(), deletedForEveryone: true, mediaAsset, cleanupStartedAt: now,
  });
  const retained = [...protectedMessages, file, channelTombstone];
  const fixtures = [...eligible, ...retained];
  const ids = fixtures.map(message => message._id);
  const scope = { _id: { $in: ids } };
  const createDownloadUrl = cloudinary.utils.private_download_url;
  const destroy = cloudinary.uploader.destroy;

  try {
    const indexes = await Message.collection.indexes();
    assertMessageRetentionIndexes(indexes);
    await Message.collection.insertMany(fixtures);
    const candidates = await Message.find({
      ...scope,
      ...buildRetentionClaimQuery(now, cutoff, staleLock),
    }).select('_id').lean().maxTimeMS(5000);
    assert.deepEqual(candidates.map(row => String(row._id)).sort(), eligible.map(row => String(row._id)).sort());
    for (const message of protectedMessages) {
      assert.equal(await cleanupClaimedMessage(message, now, cutoff, staleLock), false);
    }
    for (const message of eligible) {
      assert.equal(await cleanupClaimedMessage(message, now, cutoff, staleLock), true);
      assert.equal(await cleanupClaimedMessage(message, now, cutoff, staleLock), false);
    }
    const surviving = await Message.find(scope).select('_id +cleanupStartedAt').lean().maxTimeMS(5000);
    assert.deepEqual(surviving.map(row => String(row._id)).sort(), retained.map(row => String(row._id)).sort());
    for (const message of protectedMessages) {
      assert.equal(
        surviving.find(row => row._id.equals(message._id)).cleanupStartedAt.getTime(),
        message.cleanupStartedAt.getTime()
      );
    }
    const access = fileRoutes.stack.find(layer => layer.route?.path === '/messages/:messageId/access').route.stack.at(-1).handle;
    const request = user => ({ user: { _id: user }, params: { id: String(file._id), messageId: String(file._id) }, body: { deleteFor: 'everyone' } });
    let signed = 0;
    let deletionCalls = 0;
    const fileDeadline = new Date(Date.now() + 30000);
    cloudinary.utils.private_download_url = (publicId, _format, options) => {
      assert.equal(publicId, file.cloudinaryPublicId);
      assert.equal(options.expires_at, Math.floor(fileDeadline.getTime() / 1000));
      signed += 1;
      return 'https://example.invalid/signed';
    };
    cloudinary.uploader.destroy = async () => { deletionCalls += 1; throw new Error('Unexpected provider call in Mongo fixture'); };
    await Message.updateOne({ _id: file._id }, { expiresAt: fileDeadline });
    assert.equal((await invoke(access, request(file.receiver))).body.url, 'https://example.invalid/signed');
    await Message.updateOne({ _id: file._id }, { expiresAt: new Date(Date.now() - 1000) });
    assert.equal((await invoke(access, request(file.receiver))).status, 404);
    await Message.updateOne({ _id: file._id }, { expiresAt: null, deletedBy: [file.receiver] });
    assert.equal((await invoke(access, request(file.receiver))).status, 404);
    await Message.updateOne({ _id: file._id }, { deletedBy: [], viewOnce: true });
    assert.equal((await invoke(access, request(file.receiver))).status, 404);
    await Message.updateOne({ _id: file._id }, { viewOnce: false });
    assert.equal((await invoke(deleteMessage, request(file.receiver))).status, 403);
    const tombstone = await invoke(deleteMessage, request(file.sender));
    assert.equal(tombstone.status, 200);
    assert.equal(tombstone.body.tombstone.deletedForEveryone, true);
    assert.equal(tombstone.body.tombstone.mediaAsset, undefined);
    assert.equal(tombstone.body.tombstone.cloudinaryPublicId, undefined);
    assert.equal((await invoke(access, request(file.receiver))).status, 404);
    assert.equal(signed, 1);
    assert.equal(deletionCalls, 0);
    assert.equal((await Message.findById(file._id).lean()).cloudinaryPublicId, undefined);
    const stored = await Message.findOne({ _id: file._id, ...pendingTombstoneMedia }).select('cloudinaryPublicId mediaAsset fileUrl').lean();
    assert.equal(stored.cloudinaryPublicId, file.cloudinaryPublicId);
    assert.ok(stored.mediaAsset.equals(mediaAsset));
    assert.equal(stored.fileUrl, null);
    assert.equal(await Message.exists({ _id: file._id, ...tombstoneMediaDue() }), null);
    const futureMediaDue = tombstoneMediaDue(new Date(now.getTime() + 24 * 60 * 60 * 1000));
    assert.ok(await Message.exists({ _id: file._id, ...futureMediaDue }));
    assert.equal(await Message.exists({ _id: channelTombstone._id, ...futureMediaDue }), null);
    for (const user of [file.sender, file.receiver]) {
      const req = request(user);
      req.body.deleteFor = 'me';
      assert.equal((await invoke(deleteMessage, req)).status, 200);
    }
    assert.ok(await Message.exists({ _id: file._id, ...pendingTombstoneMedia }));
    console.log('MongoDB retention candidates, atomic claims and deletes matched expiry and lease for three due and four protected fixtures.');
    console.log('MongoDB direct message deletion kept pending storage references private and stopped new attachment links, even after both users hid the message.');
  } finally {
    cloudinary.utils.private_download_url = createDownloadUrl;
    cloudinary.uploader.destroy = destroy;
    try {
      await Message.deleteMany(scope).maxTimeMS(5000);
    } finally {
      await mongoose.disconnect();
    }
  }
};

run().catch(error => {
  console.error('[smoke-chat-retention] Failed:', error.message);
  process.exitCode = 1;
});
