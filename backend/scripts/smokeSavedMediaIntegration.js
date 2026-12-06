#!/usr/bin/env node
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { mkdtemp, rmdir } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const fixtureUri = 'mongodb://127.0.0.1:27017/lekhon_ci?replicaSet=lekhon_ci_rs&directConnection=true';
assert.ok(process.env.NODE_ENV === 'test' && process.env.MONGODB_URI === fixtureUri,
  'Use only the isolated loopback CI replica-set fixture');
process.env.CHAT_PHASE2_RICH_MESSAGES_ENABLED = 'true';
process.env.CHAT_PHASE2_MEDIA_PIPELINE_ENABLED = 'true';
process.env.CHAT_PHASE2_CHAT_ORGANIZATION_ENABLED = 'false';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';

const ChatMediaAsset = require('../models/ChatMediaAsset');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ConversationTopic = require('../models/ConversationTopic');
const Message = require('../models/Message');
const SyncEvent = require('../models/SyncEvent');
const User = require('../models/User');
const cloudinary = require('../utils/cloudinary');
const { processChatOutboxBatch } = require('../services/chatOutboxProcessor');
const { recordMediaScanResult, recordMediaDerivatives } = require('../services/chatMediaLifecycleService');
const { prepareChatFixtureIndexes } = require('./prepareChatCiDatabase');

const run = async () => {
  const fixture = `saved-media-${randomUUID()}`;
  const userIds = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  const [owner, outsider] = userIds;
  const uploads = await mkdtemp(path.join(os.tmpdir(), 'lekhon-saved-uploads-'));
  process.env.CHAT_FILE_UPLOAD_TEMP_DIR = uploads;
  const original = { upload: cloudinary.uploader.upload, destroy: cloudinary.uploader.destroy, sign: cloudinary.utils.private_download_url, url: cloudinary.url, fetch: global.fetch };
  let server;
  try {
    await mongoose.connect(fixtureUri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 });
    const hello = await mongoose.connection.db.command({ hello: 1 });
    assert.ok(hello.setName === 'lekhon_ci_rs' && hello.isWritablePrimary);
    await prepareChatFixtureIndexes();
    await ChatMediaAsset.createIndexes();
    await User.collection.insertMany(userIds.map((_id, index) => ({
      _id, username: `${fixture}-${index}`, email: `${fixture}-${index}@example.invalid`, isActive: true, authVersion: 0,
    })));
    let uploaded = 0;
    let signed = 0;
    let lastGrant;
    let previewRequests = 0;
    cloudinary.uploader.upload = async (_file, options) => {
      assert.equal(options.type, 'authenticated');
      return { public_id: `${fixture}/${++uploaded}`, resource_type: 'image', format: 'png', width: 1, height: 1 };
    };
    cloudinary.uploader.destroy = async key => {
      assert.ok(key.startsWith(`${fixture}/`));
      return { result: 'ok' };
    };
    cloudinary.utils.private_download_url = (key, _format, grant) => {
      assert.ok(key.startsWith(`${fixture}/`));
      signed += 1;
      lastGrant = grant;
      return 'https://example.invalid/signed-saved-fixture';
    };
    const previewUrl = 'https://example.invalid/preview-saved-fixture';
    cloudinary.url = () => previewUrl;
    global.fetch = (url, options) => {
      if (url !== previewUrl) return original.fetch(url, options);
      previewRequests += 1;
      return Promise.resolve(new Response('{}', { headers: { 'content-type': 'image/webp' } }));
    };

    const app = express();
    app.use(express.json());
    app.use('/files', require('../routes/fileRoutes'));
    app.use('/messages', require('../routes/messageRoutes'));
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const request = async (url, expected, { actor = owner, body, method = body ? 'POST' : 'GET' } = {}) => {
      const headers = actor ? { authorization: `Bearer ${jwt.sign({ id: String(actor), authVersion: 0, tokenType: 'access' }, process.env.JWT_SECRET)}` } : {};
      if (body && !(body instanceof FormData)) {
        headers['content-type'] = 'application/json';
        body = JSON.stringify(body);
      }
      const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers, body, signal: AbortSignal.timeout(12000) });
      const payload = await response.text();
      assert.ok([expected].flat().includes(response.status), `${method} ${url}: ${response.status} ${payload}`);
      return { status: response.status, data: payload && JSON.parse(payload), cache: response.headers.get('cache-control') };
    };
    const form = fields => {
      const body = new FormData();
      const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=', 'base64');
      body.append('file', new Blob([bytes], { type: 'image/png' }), 'fixture.png');
      for (const [key, value] of Object.entries(fields || {})) body.append(key, value);
      return body;
    };
    const postUpload = (status, fields, actor = owner) => request('/files/saved', status, { actor, body: form(fields) });
    const postSend = (status, body, actor = owner) => request('/messages/saved/media', status, { actor, body });

    await postUpload(401, {}, null);
    await postUpload(404);
    await postSend(404, {});
    process.env.CHAT_PHASE2_CHAT_ORGANIZATION_ENABLED = 'true';
    process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'false';
    await postUpload(503);
    await postSend(503, {});
    process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
    await postUpload(400, { receiverId: String(outsider) });
    await postSend(400, { receiverId: String(outsider) });
    await request('/files', 400, { body: form({ receiverId: String(owner) }) });
    assert.equal(uploaded, 0);

    const a = (await postUpload(202)).data.asset.id;
    const b = (await postUpload(202)).data.asset.id;
    const single = (await postUpload(202)).data.asset.id;
    const stored = await ChatMediaAsset.findById(a).lean();
    const conversation = stored.conversation;
    assert.equal(String(stored.owner), String(owner));
    assert.equal(stored.ownerOnly, true);
    const matches = await Conversation.findById(conversation).lean();
    assert.equal(matches.type, 'saved');
    assert.equal(matches.visibility, 'private');
    assert.deepEqual((await ConversationMember.find({ conversation }).lean()).map(row => String(row.user)), [String(owner)]);
    const album = { assetIds: [b, a], clientMessageId: randomUUID(), caption: 'private album fixture' };
    await postSend(409, album);
    for (const assetId of [a, b, single]) {
      const scan = await recordMediaScanResult({ assetId, verdict: 'clean', engine: 'fixture' });
      assert.equal(scan.status, 'processing');
      await recordMediaDerivatives({ assetId, preview: { format: 'webp', transformation: [{ width: 1280 }] } });
    }
    await request(`/files/assets/${a}/access`, 404); // No signed URL before link.
    await postSend(409, album, outsider);
    await postSend(400, { ...album, assetIds: [a, a.toUpperCase()] });
    await postSend(400, { ...album, assetIds: [123] });
    await postSend(400, { ...album, caption: { caption: 'wrong type' } });
    assert.equal(await Message.countDocuments({ conversation }), 0);
    const responses = await Promise.all([
      postSend([200, 201], album), postSend([200, 201], album),
    ]);
    assert.deepEqual(responses.map(row => row.status).sort(), [200, 201]);
    const { data: accepted, cache } = responses.find(row => row.status === 201);
    assert.equal(cache, 'private, no-store');
    const replay = (await postSend(200, album)).data;
    assert.equal(replay.mediaGroupId, accepted.mediaGroupId);
    assert.ok(replay.mediaGroupId);
    assert.deepEqual(replay.messages.map(row => row._id), accepted.messages.map(row => row._id));
    assert.deepEqual(accepted.messages.map(row => row.mediaAsset._id), [b, a]);
    assert.deepEqual(accepted.messages.map(row => row.sequence), [1, 2]);
    assert.equal(accepted.messages[1].content, '[image]');
    await postSend(409, { ...album, assetIds: [b] });
    await postSend(409, { ...album, assetIds: [a, b] });
    await postSend(409, { ...album, assetIds: [b, a, single] });
    await postSend(409, { ...album, caption: 'changed caption' });
    const one = (await postSend(201, { assetIds: [single], clientMessageId: randomUUID() })).data;
    assert.equal(one.mediaGroupId, null);
    assert.equal(one.messages[0].sequence, 3);

    const rows = await Message.find({ conversation }).sort({ sequence: 1 }).lean();
    assert.equal(rows.length, 3);
    assert.ok(rows.every(row => row.encrypted && row.receiver == null && row.read && row.delivered));
    assert.notEqual(rows[0].caption, album.caption);
    const history = (await request('/messages/saved', 200)).data;
    assert.deepEqual(history.messages.map(row => row.sequence), [1, 2, 3]);
    assert.equal(history.messages[0].caption, album.caption);
    assert.equal(history.messages[0].mediaGroupId, accepted.mediaGroupId);
    assert.ok(!JSON.stringify(history).includes(fixture + '/'));
    const newest = (await request('/messages/saved?limit=1', 200)).data;
    const older = (await request(`/messages/saved?limit=2&cursor=${encodeURIComponent(newest.pagination.nextCursor)}`, 200)).data;
    assert.deepEqual(older.messages.map(row => row.sequence), [1, 2]);

    const events = await ChatOutboxEvent.find({ conversation }).select('+payload').lean();
    assert.equal(events.length, 3);
    assert.ok(events.every(event => event.payload.silent && !event.payload.receiverIds
      && event.payload.audienceUserIds.map(String).join() === String(owner)));
    const outcome = await processChatOutboxBatch(null, () => new Date(), { eventIds: events.map(row => row._id) });
    assert.equal(outcome.failed, 0);
    const syncEvents = await SyncEvent.find({ conversation }).lean();
    assert.equal(syncEvents.length, 3);
    assert.ok(syncEvents.every(event => String(event.user) === String(owner)));

    // Even a stray membership row must not let another account fetch an owner-only asset.
    await ConversationMember.create({ conversation, user: outsider, role: 'member', status: 'active' });
    assert.deepEqual((await request('/messages/saved', 200, { actor: outsider })).data.messages, []);
    await request(`/files/assets/${a}`, 404, { actor: outsider });
    await request(`/files/assets/${a}/access`, 404, { actor: outsider });
    await request(`/files/assets/${a}/derivatives/preview`, 404, { actor: outsider });
    assert.equal(signed, 0);
    assert.equal(previewRequests, 0);
    const firstAssetMessage = accepted.messages[1]._id;
    const deadline = new Date(Date.now() + 30000);
    await Message.updateOne({ _id: firstAssetMessage }, { expiresAt: deadline });
    const grant = (await request(`/files/assets/${a}/access`, 200)).data;
    assert.ok(grant.expiresIn > 0 && grant.expiresIn <= 30);
    assert.equal(lastGrant.expires_at, Math.floor(deadline.getTime() / 1000));
    assert.equal(signed, 1);
    const expiresAt = new Date(Date.now() - 1000);
    await Message.updateOne({ _id: firstAssetMessage }, { expiresAt });
    for (const suffix of ['', '/access', '/derivatives/preview']) await request(`/files/assets/${a}${suffix}`, 404);
    assert.equal(signed, 1);
    assert.equal(previewRequests, 0);
    const unrelated = (await request('/messages/saved', 200, { actor: outsider })).data.conversation._id;
    await Message.updateOne({ _id: firstAssetMessage }, { expiresAt: null, conversation: unrelated });
    for (const suffix of ['', '/access', '/derivatives/preview']) await request(`/files/assets/${a}${suffix}`, 404);
    assert.equal(signed, 1);
    assert.equal(previewRequests, 0);
    await Message.updateOne({ _id: firstAssetMessage }, { conversation });

    const pending = (await request('/files', 202, { body: form({ receiverId: String(outsider) }) })).data.asset.id;
    await request(`/files/assets/${pending}`, 200);
    await request(`/files/assets/${pending}`, 404, { actor: outsider });

    const seedLinked = async (type, messageFields) => {
      const context = await Conversation.create({ type, createdBy: owner, contentProtectionEnabled: true });
      const member = await ConversationMember.create({ conversation: context._id, user: outsider, historyStartSequence: 2 });
      const message = new mongoose.Types.ObjectId();
      const asset = await ChatMediaAsset.create({
        owner, conversation: context._id, message, storageProvider: 'cloudinary', storageKey: `${fixture}/${type}`,
        status: 'ready', kind: 'image', mimeType: 'image/png', byteSize: 1,
        derivatives: { status: 'ready', previewFormat: 'webp', previewTransformation: [{ width: 1280 }] },
      });
      await Message.collection.insertOne({ _id: message, conversation: context._id, mediaAsset: asset._id,
        sender: owner, type: 'image', content: 'fixture', sequence: 1, ...messageFields });
      return { context, member, asset };
    };
    const topic = new mongoose.Types.ObjectId();
    const forum = await seedLinked('group', { topic, topicKey: 'fixture' });
    await ConversationTopic.collection.insertOne({ _id: topic, conversation: forum.context._id, key: 'fixture', status: 'hidden' });
    const forumPath = `/files/assets/${forum.asset._id}`;
    await request(`${forumPath}/access`, 404, { actor: outsider });
    await ConversationMember.updateOne({ _id: forum.member._id }, { historyStartSequence: 1 });
    await request(`${forumPath}/derivatives/preview`, 404, { actor: outsider });
    assert.equal(previewRequests, 0);
    await ConversationTopic.updateOne({ _id: topic }, { status: 'open' });
    await request(`${forumPath}/derivatives/preview`, 200, { actor: outsider });
    assert.equal(previewRequests, 1);

    const channel = await seedLinked('channel', { channel: new mongoose.Types.ObjectId(), channelPostNumber: 1, sequence: 99 });
    const channelPath = `/files/assets/${channel.asset._id}/access`;
    await request(channelPath, 404, { actor: outsider }); // Channel post number, not generic sequence, gates history.
    await ConversationMember.updateOne({ _id: channel.member._id }, { historyStartSequence: 1 });
    const protectedChannel = (await request(channelPath, 200, { actor: outsider })).data;
    assert.equal(protectedChannel.contentProtectionEnabled, true);
    assert.equal(protectedChannel.allowDownload, false);

    await request(`/messages/${accepted.messages[0]._id}`, 200, { method: 'DELETE', body: { deleteFor: 'everyone' } });
    await request(`/files/assets/${b}/access`, 404);
    await postSend(409, album);
    console.log('Saved media integration passed: upload and album replay, linked access, expiry, history bounds and deletion');
  } finally {
    cloudinary.uploader.upload = original.upload;
    cloudinary.uploader.destroy = original.destroy;
    cloudinary.utils.private_download_url = original.sign;
    cloudinary.url = original.url;
    global.fetch = original.fetch;
    if (server) await new Promise(resolve => server.close(resolve));
    try {
      if (mongoose.connection.readyState === 1) {
        const owners = { $in: userIds };
        const conversations = await Conversation.find({ createdBy: owners }).distinct('_id');
        const scope = { conversation: { $in: conversations } };
        for (const model of [SyncEvent, ChatOutboxEvent, Message, ChatMediaAsset, ConversationMember, ConversationTopic]) await model.deleteMany(scope);
        await Conversation.deleteMany({ _id: { $in: conversations } });
        await User.deleteMany({ _id: owners });
      }
    } finally {
      await mongoose.disconnect();
      await rmdir(uploads);
    }
  }
};

run().catch(error => {
  console.error('[saved-media-integration] Failed:', error.message);
  process.exitCode = 1;
});
