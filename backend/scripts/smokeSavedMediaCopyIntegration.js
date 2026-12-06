#!/usr/bin/env node
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const path = require('node:path');
const { Writable } = require('node:stream');
const { pathToFileURL } = require('node:url');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const uri = 'mongodb://127.0.0.1:27017/lekhon_ci?replicaSet=lekhon_ci_rs&directConnection=true';
assert.ok(process.env.NODE_ENV === 'test' && process.env.MONGODB_URI === uri, 'Use only the isolated loopback CI replica-set fixture');
Object.assign(process.env, {
  CHAT_ORDERED_COMMANDS_ENABLED: 'true', CHAT_PHASE2_CHAT_ORGANIZATION_ENABLED: 'true',
  CHAT_PHASE2_RICH_MESSAGES_ENABLED: 'true', CHAT_PHASE2_MEDIA_PIPELINE_ENABLED: 'true',
  CHAT_PHASE2_MESSAGE_LIFECYCLE_ENABLED: 'true', CHAT_FILE_UPLOAD_RATE_LIMIT_MAX: '100',
  CHAT_PHASE2_SAVED_MEDIA_FORWARD_ENABLED: 'false', CHAT_PHASE2_DIRECT_MEDIA_FORWARD_ENABLED: 'false',
  CHAT_PHASE3_GROUP_MEDIA_FORWARD_ENABLED: 'false', CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED: 'true',
  CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED: 'true', CHAT_PHASE3_GROUP_ANTI_ABUSE_ENABLED: 'true',
  CHAT_PHASE3_GROUP_SCALE_ENABLED: 'true', CHAT_GROUP_POLICY_HMAC_SECRET: randomBytes(32).toString('hex'),
});

const ChatMediaAsset = require('../models/ChatMediaAsset');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ConversationTopic = require('../models/ConversationTopic');
const ConversationGroupPolicy = require('../models/ConversationGroupPolicy');
const Group = require('../models/Group');
const GroupMemberSendState = require('../models/GroupMemberSendState');
const DeviceSession = require('../models/DeviceSession');
const Message = require('../models/Message');
const User = require('../models/User');
const cloudinary = require('../utils/cloudinary');
const { ensureDirectConversation, ensureGroupConversation } = require('../services/conversationFoundationService');
const { processChatOutboxBatch } = require('../services/chatOutboxProcessor');
const { recordMediaScanResult } = require('../services/chatMediaLifecycleService');
const { prepareChatFixtureIndexes } = require('./prepareChatCiDatabase');
const ReadCursor = require('../models/ReadCursor');

const id = () => new mongoose.Types.ObjectId();
const run = async () => {
  const [sender, saver, outsider] = [id(), id(), id()];
  const users = [sender, saver, outsider];
  const fixture = `copy-${randomUUID()}`;
  const originals = { fetch: global.fetch, sign: cloudinary.utils.private_download_url, upload: cloudinary.uploader.upload_stream, destroy: cloudinary.uploader.destroy };
  let server;
  try {
    await mongoose.connect(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 });
    const hello = await mongoose.connection.db.command({ hello: 1 });
    assert.ok(hello.setName === 'lekhon_ci_rs' && hello.isWritablePrimary);
    await prepareChatFixtureIndexes();
    await ChatMediaAsset.createIndexes();
    await ReadCursor.createIndexes();
    await User.collection.insertMany(users.map((_id, index) => ({ _id, username: `${fixture}-${index}`, email: `${fixture}-${index}@example.invalid`, isActive: true, authVersion: 0 })));
    const direct = await ensureDirectConversation({ leftUserId: sender, rightUserId: saver });
    const sourceIds = [id(), id()];
    const sourceKeys = [`${fixture}/first.txt`, `${fixture}/second.txt`];
    const objects = new Map(sourceKeys.map((key, index) => [key, Buffer.from(`fixture document ${index}`)]));
    const assets = await ChatMediaAsset.create(sourceIds.map((message, index) => ({
      message, owner: sender, conversation: direct._id, kind: 'document', status: 'ready',
      storageProvider: 'cloudinary', storageKey: sourceKeys[index], byteSize: objects.get(sourceKeys[index]).length,
      mimeType: 'text/plain', originalName: `${index}.txt`, scan: { verdict: 'clean' },
      providerMetadata: { resourceType: 'raw', format: 'txt', deliveryType: 'authenticated' },
    })));
    await Message.collection.insertMany(sourceIds.map((_id, index) => ({
      _id, sender, receiver: saver, conversation: direct._id, sequence: index + 1, type: 'document',
      mediaAsset: assets[index]._id, content: '[document]', caption: index === 0 ? 'original caption' : null,
      createdAt: new Date(),
    })));

    let reads = 0;
    let writes = 0;
    let lostReply = true;
    cloudinary.utils.private_download_url = (key, _format, options) => {
      assert.equal(options.type, 'authenticated');
      const url = new URL('https://api.cloudinary.com/v1_1/fixture/raw/download');
      url.searchParams.set('fixture-id', key);
      return url.href;
    };
    global.fetch = async (input, options) => {
      const url = new URL(input);
      if (url.hostname === '127.0.0.1') return originals.fetch(input, options);
      assert.equal(url.origin, 'https://api.cloudinary.com');
      assert.equal(options.redirect, 'error');
      reads += 1;
      const bytes = objects.get(url.searchParams.get('fixture-id'));
      return bytes ? new Response(bytes) : new Response(null, { status: 404 });
    };
    cloudinary.uploader.upload_stream = (options, callback) => {
      assert.equal(options.type, 'authenticated');
      assert.equal(options.overwrite, false);
      assert.equal(options.resource_type, 'raw');
      assert.match(options.public_id, /^chat-files\/saved-forwards\/[a-f0-9-]+\.txt$/);
      const chunks = [];
      return new Writable({
        write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done(); },
        final(done) {
          const contents = Buffer.concat(chunks);
          if (!objects.has(options.public_id)) {
            writes += 1;
            objects.set(options.public_id, contents);
          } else assert.deepEqual(objects.get(options.public_id), contents);
          if (lostReply) {
            lostReply = false;
            callback(new Error('synthetic lost upload reply'));
          } else callback(null, { public_id: options.public_id, bytes: contents.length, resource_type: 'raw', type: 'authenticated' });
          done();
        },
      });
    };
    cloudinary.uploader.destroy = async key => ({ result: objects.delete(key) ? 'ok' : 'not found' });

    const app = express();
    const received = [];
    app.set('io', { to: room => ({ emit: (event, message) => { if (event === 'message:receive') received.push({ room, message }); } }) });
    app.use(express.json());
    app.use('/files', require('../routes/fileRoutes'));
    app.use('/messages', require('../routes/messageRoutes'));
    app.use('/chat-sync', require('../routes/chatSyncRoutes'));
    app.use('/groups', require('../routes/groupRoutes'));
    app.use('/groups', require('../routes/groupTopicRoutes'));
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const request = async (path, expected, { actor = saver, body, deviceId, method = body ? 'POST' : 'GET' } = {}) => {
      const headers = { 'content-type': 'application/json' };
      if (deviceId) headers['x-chat-device-id'] = deviceId;
      if (actor) headers.authorization = `Bearer ${jwt.sign({ id: String(actor), authVersion: 0, tokenType: 'access' }, process.env.JWT_SECRET)}`;
      const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, body: body && JSON.stringify(body), headers, signal: AbortSignal.timeout(15000) });
      const data = await response.json();
      assert.ok([expected].flat().includes(response.status), `${method} ${path}: expected ${expected}, got ${response.status}: ${JSON.stringify(data)}`);
      return data;
    };

    const clientMessageId = randomUUID();
    const body = { clientMessageId, messageIds: sourceIds };
    const prepare = (status, changes, actor) => request('/files/saved/forward', status, { body: { ...body, ...changes }, actor });
    const commit = (status, assetIds, changes, actor) => request('/messages/saved/forward-media', status, { body: { clientMessageId, assetIds, ...changes }, actor });
    await prepare(404);
    await commit(404, []);
    process.env.CHAT_PHASE2_SAVED_MEDIA_FORWARD_ENABLED = 'true';
    await prepare(401, {}, null);
    await prepare(404, {}, outsider);
    await prepare(400, { messageIds: [sourceIds[0], sourceIds[0]] });
    await ChatMediaAsset.updateOne({ _id: assets[1]._id }, { 'scan.verdict': 'pending' });
    await prepare(409);
    await ChatMediaAsset.updateOne({ _id: assets[1]._id }, { 'scan.verdict': 'clean' });
    assert.equal(reads, 0);

    const ambiguous = await prepare(503);
    assert.equal(ambiguous.code, 'MEDIA_COPY_RETRY');
    const staged = await ChatMediaAsset.find({ owner: saver }).select('+forwardCopy +storageKey').lean();
    assert.equal(staged.length, 2);
    assert.ok(staged.every(row => row.ownerOnly === false), 'staged copies must stay ineligible to older Saved upload routes');
    assert.equal(staged.filter(row => row.status === 'pending_upload').length, 2);
    assert.equal(writes, 1); // The provider stored the first object even though the reply was lost.
    const claimed = staged.find(row => row.forwardCopy.claimUntil);
    await request(`/files/assets/${claimed._id}`, 404, { method: 'DELETE' });
    await prepare(409, { messageIds: [...sourceIds].reverse() });
    await prepare(409, { messageIds: [sourceIds[0]] });
    const split = (await prepare(202)).assets;
    assert.deepEqual(split.map(row => row.status), ['pending_upload', 'processing']);
    assert.equal(writes, 2);
    await ChatMediaAsset.updateOne({ _id: claimed._id }, { 'forwardCopy.claimUntil': new Date(0) });
    const resumed = (await prepare(202)).assets;
    assert.deepEqual(resumed.map(row => row.id), split.map(row => row.id));
    assert.deepEqual(resumed.map(row => row.status), ['processing', 'processing']);
    assert.equal(writes, 2);

    const copyIds = resumed.map(row => row.id);
    await commit(409, copyIds);
    for (const assetId of copyIds) await recordMediaScanResult({ assetId, verdict: 'clean', engine: 'fixture' });
    await request('/messages/saved/media', 409, { body: { clientMessageId, assetIds: copyIds } });
    await commit(409, [...copyIds].reverse());
    await commit(409, [copyIds[0]]);
    await commit(409, copyIds, {}, outsider);
    await commit(400, copyIds, { caption: 'substitution' });
    await Message.updateOne({ _id: sourceIds[1] }, { allowDownload: false });
    await commit(403, copyIds);
    const saved = (await request('/messages/saved', 200)).conversation._id;
    assert.equal(await Message.countDocuments({ conversation: saved }), 0);
    await Message.updateOne({ _id: sourceIds[1] }, { allowDownload: true });

    const accepted = await commit(201, copyIds);
    const replay = await commit(200, copyIds);
    assert.deepEqual(replay.messages.map(item => item._id), accepted.messages.map(item => item._id));
    assert.equal(replay.mediaGroupId, accepted.mediaGroupId);
    assert.deepEqual(accepted.messages.map(item => item.forwardedFrom), sourceIds.map(String));
    assert.equal(accepted.messages[0].caption, 'original caption');
    const copies = await ChatMediaAsset.find({ _id: { $in: copyIds } }).select('+storageKey +forwardCopy').lean();
    for (const copy of copies) {
      assert.equal(copy.ownerOnly, true);
      assert.ok(!sourceKeys.includes(copy.storageKey));
      assert.deepEqual(objects.get(copy.storageKey), objects.get(sourceKeys[copy.forwardCopy.slot]));
    }
    const events = await ChatOutboxEvent.find({ conversation: saved }).select('+payload').lean();
    assert.equal(events.length, 2);
    assert.ok(events.every(event => event.payload.silent && event.payload.audienceUserIds.map(String).join() === String(saver)));

    const remove = (messageId, actor) => request(`/messages/${messageId}`, 200, { actor, method: 'DELETE', body: { deleteFor: 'everyone' } });
    const copyKey = slot => copies.find(row => row.forwardCopy.slot === slot).storageKey;

    const peerPrepare = (status, changes) => request('/files/forward', status, { body: { ...body, receiverId: outsider, ...changes } });
    const peerCommit = (status, assetIds, changes) => request('/messages/forward-media', status, { body: { clientMessageId, receiverId: outsider, assetIds, ...changes } });
    await peerPrepare(404);
    await peerCommit(404, copyIds);
    process.env.CHAT_PHASE2_DIRECT_MEDIA_FORWARD_ENABLED = 'true';
    await peerPrepare(400, { receiverId: null });
    await peerPrepare(400, { receiverId: saver });
    await peerPrepare(400, { conversationId: saved });
    await prepare(400, { receiverId: outsider });
    const beforeBlockedPrepare = reads;
    await User.updateOne({ _id: outsider }, { blockedUsers: [saver] });
    await peerPrepare(403);
    assert.equal(reads, beforeBlockedPrepare);
    await User.updateOne({ _id: outsider }, { blockedUsers: [] });
    const peerAssets = (await peerPrepare(202)).assets;
    await peerPrepare(409, { messageIds: [...sourceIds].reverse() });
    const peerIds = peerAssets.map(item => item.id);
    assert.deepEqual(peerAssets.map(item => item.status), ['processing', 'processing']);
    assert.ok(peerIds.every(item => !copyIds.includes(item)));
    const peerRows = await ChatMediaAsset.find({ _id: { $in: peerIds } }).select('+storageKey +forwardCopy').lean();
    assert.ok(peerRows.every(row => String(row.conversation) === saved && !row.message));
    const destination = peerRows[0].forwardCopy.destination;
    assert.ok(destination && String(destination) !== saved);
    assert.equal(await Message.countDocuments({ conversation: destination }), 0);
    await request(`/files/assets/${peerIds[0]}`, 404, { actor: outsider });
    await request(`/files/assets/${peerIds[0]}/access`, 404, { actor: outsider });
    await peerCommit(409, peerIds);
    for (const assetId of peerIds) await recordMediaScanResult({ assetId, verdict: 'clean', engine: 'fixture' });
    await request('/messages/media', 409, { body: { receiverId: outsider, assetIds: peerIds, clientMessageId } });
    await request('/messages/saved/media', 409, { body: { assetIds: peerIds, clientMessageId } });
    await peerCommit(409, peerIds, { receiverId: sender });
    await peerCommit(409, [...peerIds].reverse());
    await peerCommit(409, [peerIds[0]]);
    await peerCommit(400, peerIds, { allowDownload: true });
    await ConversationMember.updateOne({ conversation: destination, user: outsider }, { status: 'left' });
    await peerPrepare(403);
    await peerCommit(403, peerIds);
    await ConversationMember.updateOne({ conversation: destination, user: outsider }, { status: 'active' });
    await Message.updateOne({ _id: sourceIds[1] }, { allowDownload: false });
    await peerCommit(403, peerIds);
    await Message.updateOne({ _id: sourceIds[1] }, { allowDownload: true });
    assert.equal(await ChatOutboxEvent.countDocuments({ conversation: destination }), 0);
    assert.equal(received.length, 0);

    const delivered = await peerCommit(201, peerIds);
    const duplicate = await peerCommit(200, peerIds);
    assert.deepEqual(duplicate.messages.map(item => item._id), delivered.messages.map(item => item._id));
    assert.equal(duplicate.mediaGroupId, delivered.mediaGroupId);
    assert.deepEqual(delivered.messages.map(item => item.mediaAsset._id), peerIds);
    assert.equal(delivered.messages[0].caption, 'original caption');
    assert.ok(delivered.messages.every(item => item.receiver === String(outsider) && item.forwardedAt && !item.forwardedFrom && !item.forwardedFromSender));
    assert.ok(!JSON.stringify(delivered).includes(String(sourceIds[0])));
    assert.equal(await ChatMediaAsset.countDocuments({ _id: { $in: peerIds }, conversation: destination, ownerOnly: false }), 2);
    const peerEvents = await ChatOutboxEvent.find({ conversation: destination }).select('+payload').lean();
    assert.equal(peerEvents.length, 2);
    assert.ok(peerEvents.every(row => row.payload.receiverIds.map(String).join() === String(outsider)));
    assert.deepEqual(received.map(row => row.room), [`user:${outsider}`, `user:${outsider}`]);
    await request(`/files/assets/${peerIds[0]}/access`, 200, { actor: outsider });
    await request(`/files/assets/${peerIds[0]}/access`, 404, { actor: sender });
    await User.updateOne({ _id: outsider }, { blockedUsers: [saver] });
    await peerCommit(403, peerIds);
    await User.updateOne({ _id: outsider }, { blockedUsers: [] });
    await remove(delivered.messages[1]._id, saver);
    assert.ok(!objects.has(peerRows.find(row => row.forwardCopy.slot === 1).storageKey) && objects.has(sourceKeys[1]));

    const group = await Group.create({ name: fixture, createdBy: outsider, owner: outsider, members: [saver, outsider] });
    const otherGroup = await Group.create({ name: `${fixture}-other`, createdBy: outsider, owner: outsider, members: [saver, outsider, sender] });
    const groupChat = await ensureGroupConversation({ groupId: group._id });
    const otherGroupChat = await ensureGroupConversation({ groupId: otherGroup._id });
    const groupMember = { conversation: groupChat._id, user: saver };
    const groupPolicy = { conversation: groupChat._id, legacyGroup: group._id };
    await ConversationGroupPolicy.create([groupPolicy, { conversation: otherGroupChat._id, legacyGroup: otherGroup._id }]);
    await ConversationMember.updateMany({ conversation: { $in: [groupChat._id, otherGroupChat._id] }, user: saver }, {
      'permissions.sendMessages': true, 'permissions.sendMedia': true,
    });
    const groupPrepare = (status, changes, actor) => request('/files/group/forward', status, { body: { ...body, groupId: group._id, ...changes }, actor });
    const groupCommit = (status, assetIds, changes, actor) => request('/messages/group/forward-media', status, { body: { clientMessageId, groupId: group._id, assetIds, ...changes }, actor });
    await groupPrepare(404);
    await groupCommit(404, []);
    process.env.CHAT_PHASE3_GROUP_MEDIA_FORWARD_ENABLED = 'true';
    const writesBeforeGroupPolicy = writes;
    await groupPrepare(400, { receiverId: String(outsider) });
    await groupPrepare(400, { topicKey: 'general' });
    await groupPrepare(403, {}, sender);
    await ConversationMember.updateOne(groupMember, { 'permissions.sendMedia': false });
    await groupPrepare(403);
    await ConversationMember.updateOne(groupMember, { 'permissions.sendMedia': true });
    await Group.updateOne({ _id: group._id }, { 'settings.onlyAdminsCanSend': true });
    await groupPrepare(403);
    await Group.updateOne({ _id: group._id }, { 'settings.onlyAdminsCanSend': false });
    await Message.updateOne({ _id: sourceIds[1] }, { caption: 'https://example.invalid/blocked-second-caption' });
    await ConversationGroupPolicy.updateOne(groupPolicy, { linkMode: 'block_all' });
    await groupPrepare(403);
    assert.equal(writes, writesBeforeGroupPolicy);
    assert.equal(await GroupMemberSendState.countDocuments(groupMember), 0);
    await ConversationGroupPolicy.updateOne(groupPolicy, { linkMode: 'allow', slowModeSeconds: 300 });

    const { assets: groupStage } = await groupPrepare(202);
    const groupCopyIds = groupStage.map(row => row.id);
    assert.ok(groupCopyIds.every(copyId => !copyIds.includes(copyId) && !peerIds.includes(copyId)));
    for (const assetId of groupCopyIds) {
      await recordMediaScanResult({ assetId, verdict: 'clean', engine: 'fixture' });
      await request(`/files/assets/${assetId}/access`, 404, { actor: outsider });
    }
    await groupCommit(400, groupCopyIds, { topicKey: 'not-the-main-timeline' });
    await groupCommit(409, groupCopyIds, { groupId: otherGroup._id });
    await peerCommit(409, groupCopyIds);
    await groupCommit(409, [...groupCopyIds].reverse());
    await ConversationMember.updateOne(groupMember, { status: 'left' });
    await groupCommit(403, groupCopyIds);
    assert.equal((await ConversationMember.findOne(groupMember)).status, 'left');
    await ConversationMember.updateOne(groupMember, { status: 'active' });
    await ConversationGroupPolicy.updateOne(groupPolicy, { linkMode: 'block_all' });
    await groupCommit(403, groupCopyIds);
    assert.equal(await Message.countDocuments({ group: group._id }), 0);
    assert.equal(await ChatOutboxEvent.countDocuments({ conversation: groupChat._id }), 0);
    assert.equal(await GroupMemberSendState.countDocuments(groupMember), 0);
    await ConversationGroupPolicy.updateOne(groupPolicy, { linkMode: 'allow' });

    const concurrentGroup = await Promise.all([groupCommit([200, 201], groupCopyIds), groupCommit([200, 201], groupCopyIds)]);
    const [firstGroup, duplicateGroup] = concurrentGroup.sort((left, right) => Number(left.messages[0].idempotentReplay) - Number(right.messages[0].idempotentReplay));
    assert.ok(firstGroup.messages.every(item => item.idempotentReplay === false));
    assert.ok(duplicateGroup.messages.every(item => item.idempotentReplay === true));
    assert.deepEqual(duplicateGroup.messages.map(item => item._id), firstGroup.messages.map(item => item._id));
    assert.deepEqual(firstGroup.messages.map(item => item.sequence), [1, 2]);
    assert.deepEqual(firstGroup.messages.map(item => item.mediaAsset._id), groupCopyIds);
    assert.ok(firstGroup.messages.every(item => item.group === String(group._id) && item.forwardedAt && !item.forwardedFrom && !item.forwardedFromSender));
    assert.equal((await GroupMemberSendState.findOne(groupMember)).windowCount, 1);
    const history = await request(`/messages/group/${group._id}`, 200, { actor: outsider });
    assert.deepEqual(history.messages.map(item => item.mediaAsset._id), groupCopyIds);
    await request(`/messages/group/${group._id}`, 403, { actor: sender });
    await request(`/files/assets/${groupCopyIds[0]}/access`, 200, { actor: outsider });
    await request(`/files/assets/${groupCopyIds[0]}/access`, 404, { actor: sender });
    const groupEvents = await ChatOutboxEvent.find({ conversation: groupChat._id }).select('+payload').sort({ conversationSequence: 1 });
    assert.equal(groupEvents.length, 2);
    assert.ok(groupEvents.every(row => row.audienceType === 'active_conversation_members' && row.payload.groupId === String(group._id) && !row.payload.memberIds));
    assert.deepEqual(groupEvents.map(row => row.payload.silent), [false, true]);
    const published = await processChatOutboxBatch(null, () => new Date(), { eventIds: groupEvents.map(row => row._id) });
    assert.deepEqual(published, { skipped: false, processed: 2, failed: 0, syncEvents: 2 });
    const deviceId = `fixture-${randomUUID()}`;
    for (const actor of [outsider, sender]) {
      await request('/chat-sync/device', 200, { actor, deviceId, body: { deviceId, platform: 'web' } });
      const replay = await request('/chat-sync?cursor=0', 200, { actor, deviceId });
      const visible = replay.events.filter(event => event.conversationId === String(groupChat._id));
      assert.deepEqual(visible.map(event => event.entityId), actor === outsider ? firstGroup.messages.map(item => item._id) : []);
    }
    const quotaKey = randomUUID();
    const { assets: nextGroupStage } = await groupPrepare(202, { clientMessageId: quotaKey, messageIds: [sourceIds[1]] });
    await recordMediaScanResult({ assetId: nextGroupStage[0].id, verdict: 'clean', engine: 'fixture' });
    const slowMode = await groupCommit(429, [nextGroupStage[0].id], { clientMessageId: quotaKey });
    assert.equal(slowMode.code, 'SLOW_MODE_ACTIVE');
    assert.ok(slowMode.retryAfterSeconds > 0);
    assert.equal(await Message.countDocuments({ group: group._id }), 2);
    await ConversationMember.updateOne({ conversation: groupChat._id, user: outsider }, { historyStartSequence: 2 });
    await request(`/files/assets/${groupCopyIds[0]}/access`, 404, { actor: outsider });
    await request(`/files/assets/${groupCopyIds[1]}/access`, 200, { actor: outsider });
    const lateReplay = await request('/chat-sync?cursor=0', 200, { actor: outsider, deviceId });
    assert.deepEqual(lateReplay.events.filter(event => event.conversationId === String(groupChat._id)).map(event => event.entityId), [firstGroup.messages[1]._id]);
    const memberGroups = async () => (await request('/groups', 200, { actor: outsider })).groups.find(row => row._id === String(group._id));
    assert.equal((await memberGroups()).lastMessage._id, firstGroup.messages[1]._id);
    await Message.collection.insertOne({ group: group._id, conversation: groupChat._id, sequence: 3, sender: saver,
      topic: id(), topicKey: 'fixture-topic', topicSequence: 1, type: 'text', content: 'topic only', createdAt: new Date(Date.now() + 1000) });
    assert.equal((await memberGroups()).lastMessage._id, firstGroup.messages[1]._id);
    assert.deepEqual((await request(`/messages/group/${group._id}`, 200, { actor: outsider })).messages.map(item => item._id), [firstGroup.messages[1]._id]);
    await ConversationMember.updateOne({ conversation: groupChat._id, user: outsider }, { historyStartSequence: 3 });
    assert.equal((await memberGroups()).lastMessage, null);
    assert.deepEqual((await request(`/messages/group/${group._id}`, 200, { actor: outsider })).messages, []);
    await remove(firstGroup.messages[1]._id, saver);
    assert.ok(objects.has(sourceKeys[1]));

    const [topic, alternateTopic] = await ConversationTopic.create(['Fixture destination', 'Fixture alternate'].map(title => ({
      conversation: otherGroupChat._id, legacyGroup: otherGroup._id, key: randomUUID(), title, createdBy: outsider, updatedBy: outsider,
    })));
    const topicPrepare = (status, changes) => request('/files/topic/forward', status, { body: { ...body, groupId: otherGroup._id, topicKey: topic.key, ...changes } });
    const topicCommit = (status, assetIds, changes) => request('/messages/topic/forward-media', status, {
      body: { clientMessageId, groupId: otherGroup._id, topicKey: topic.key, assetIds, ...changes },
    });
    const topicHistory = (status, actor, query = '') => request(`/groups/${otherGroup._id}/topics/${topic.key}/messages${query}`, status, { actor });
    const forwardTopics = (status, { actor, groupId = otherGroup._id, cursor } = {}) => request(
      `/groups/${groupId}/topics?forForwarding=true&limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      status, { actor },
    );
    await topicPrepare(404);
    await topicCommit(404, []);
    await forwardTopics(404);
    await forwardTopics(401, { actor: null });
    process.env.CHAT_PHASE3_TOPIC_MEDIA_FORWARD_ENABLED = 'true';
    await topicPrepare(404);
    await forwardTopics(404);
    process.env.CHAT_PHASE3_FORUM_TOPICS_ENABLED = 'true';
    await forwardTopics(403, { groupId: group._id, actor: sender });
    await forwardTopics(400, { cursor: 'wrong-cursor' });
    const firstTopicPage = await forwardTopics(200);
    const secondTopicPage = await forwardTopics(200, { cursor: firstTopicPage.pagination.nextCursor });
    assert.ok(firstTopicPage.pagination.hasMore && firstTopicPage.pagination.nextCursor);
    assert.deepEqual(secondTopicPage.pagination, { limit: 1, hasMore: false, nextCursor: null });
    assert.deepEqual([...firstTopicPage.topics, ...secondTopicPage.topics].sort((left, right) => left.key.localeCompare(right.key)),
      [topic, alternateTopic].map(({ key, title }) => ({ key, title })).sort((left, right) => left.key.localeCompare(right.key)));
    const writesBeforeTopicPolicy = writes;
    await topicPrepare(400, { topicKey: null });
    await topicPrepare(400, { topicId: topic._id });
    await ConversationTopic.updateOne({ _id: topic._id }, { status: 'hidden' });
    await topicPrepare(404);
    assert.deepEqual((await forwardTopics(200)).topics, [{ key: alternateTopic.key, title: alternateTopic.title }]);
    await ConversationTopic.updateOne({ _id: topic._id }, { status: 'closed' });
    await topicPrepare(409);
    assert.deepEqual((await forwardTopics(200)).topics, [{ key: alternateTopic.key, title: alternateTopic.title }]);
    await ConversationTopic.updateOne({ _id: topic._id }, { status: 'open', postingRole: 'admin' });
    await topicPrepare(403);
    assert.deepEqual((await forwardTopics(200)).topics, [{ key: alternateTopic.key, title: alternateTopic.title }]);
    await ConversationMember.updateOne({ conversation: otherGroupChat._id, user: outsider }, {
      'permissions.sendMessages': true, 'permissions.sendMedia': true,
    });
    assert.equal((await forwardTopics(200, { actor: outsider })).pagination.hasMore, true);
    await ConversationMember.updateOne({ conversation: otherGroupChat._id, user: saver }, { 'permissions.sendMedia': false });
    await forwardTopics(403);
    await ConversationMember.updateOne({ conversation: otherGroupChat._id, user: saver }, { 'permissions.sendMedia': true });
    assert.equal(writes, writesBeforeTopicPolicy);
    await ConversationTopic.updateOne({ _id: topic._id }, { postingRole: 'member' });

    const { assets: topicStage } = await topicPrepare(202);
    const topicAssetIds = topicStage.map(asset => asset.id);
    const reservedTopicAssets = await ChatMediaAsset.find({ _id: { $in: topicAssetIds } }).select('+forwardCopy').lean();
    assert.ok(reservedTopicAssets.every(asset => String(asset.forwardCopy.destinationTopic) === String(topic._id) && !asset.message));
    for (const assetId of topicAssetIds) await recordMediaScanResult({ assetId, verdict: 'clean', engine: 'fixture' });
    await request(`/files/assets/${topicAssetIds[0]}/access`, 404, { actor: sender });
    await ConversationTopic.updateOne({ _id: topic._id }, { status: 'closed' });
    await topicCommit(409, topicAssetIds);
    const unchangedTopic = await ConversationTopic.findById(topic._id).lean();
    assert.equal(unchangedTopic.lastSequence, 0);
    assert.equal(unchangedTopic.messageCount, 0);
    assert.equal(await ChatOutboxEvent.countDocuments({ conversation: otherGroupChat._id }), 0);
    await ConversationTopic.updateOne({ _id: topic._id }, { status: 'open', postingRole: 'admin' });
    await topicCommit(403, topicAssetIds);
    await ConversationTopic.updateOne({ _id: topic._id }, { postingRole: 'member' });
    await topicCommit(409, topicAssetIds, { topicKey: alternateTopic.key });
    await groupCommit(409, topicAssetIds, { groupId: otherGroup._id });
    await topicCommit(409, [...topicAssetIds].reverse());
    const postedToTopic = await topicCommit(201, topicAssetIds);
    const repeatedTopic = await topicCommit(200, topicAssetIds);
    assert.deepEqual(postedToTopic.messages.map(row => row.topicSequence), [1, 2]);
    assert.ok(postedToTopic.messages.every(row => row.topicKey === topic.key && row.forwardedAt && !row.forwardedFrom));
    assert.deepEqual(postedToTopic.messages.map(row => row._id), repeatedTopic.messages.map(row => row._id));
    const committedTopic = await ConversationTopic.findById(topic._id).lean();
    assert.equal(committedTopic.lastSequence, 2);
    assert.equal(committedTopic.messageCount, 2);
    assert.equal((await request(`/messages/group/${otherGroup._id}`, 200, { actor: sender })).messages.length, 0);
    const memberTopicHistory = await topicHistory(200, sender);
    assert.deepEqual(memberTopicHistory.messages.map(row => row.mediaAsset._id), topicAssetIds);
    const deepLinkHistory = await topicHistory(200, sender, '?atTopicSequence=1&limit=2');
    assert.deepEqual(deepLinkHistory.messages.map(row => row.mediaAsset._id), [topicAssetIds[0]]);
    assert.equal(deepLinkHistory.messages[0].link, `/groups/${otherGroup._id}/topics/${topic.key}?message=1`);
    assert.equal((await topicHistory(404, sender, '?atTopicSequence=3')).code, 'TOPIC_MESSAGE_NOT_FOUND');
    await topicHistory(400, sender, '?atTopicSequence=1&atTopicSequence=2');
    await topicHistory(401, null, '?atTopicSequence=1');
    await request(`/files/assets/${topicAssetIds[0]}/access`, 200, { actor: sender });
    const topicEvents = await ChatOutboxEvent.find({ conversation: otherGroupChat._id }).select('+payload').sort({ conversationSequence: 1 }).lean();
    assert.equal(topicEvents.length, 2);
    assert.deepEqual(topicEvents.map(event => event.payload.topicSequence), [1, 2]);
    assert.ok(topicEvents.every(event => event.payload.topicKey === topic.key && event.audienceType === 'active_conversation_members'));
    assert.equal((await processChatOutboxBatch(null, () => new Date(), { eventIds: topicEvents.map(row => row._id) })).processed, 2);
    const memberReplays = async () => (await request('/chat-sync?cursor=0', 200, { actor: sender, deviceId })).events.filter(event => event.conversationId === String(otherGroupChat._id));
    assert.deepEqual((await memberReplays()).map(event => event.payload.topicSequence), [1, 2]);
    await ConversationTopic.updateOne({ _id: topic._id }, { status: 'hidden' });
    await topicHistory(404, sender);
    await topicHistory(404, sender, '?atTopicSequence=1');
    await topicHistory(200, outsider);
    await request(`/files/assets/${topicAssetIds[0]}/access`, 404, { actor: sender });
    assert.deepEqual(await memberReplays(), []);

    const alternatePath = `/groups/${otherGroup._id}/topics/${alternateTopic.key}`;
    const postBody = { clientMessageId: randomUUID(), content: 'Fixture topic message' };
    const postTopic = status => request(`${alternatePath}/messages`, status, { body: postBody });
    const [postA, postB] = await Promise.all([postTopic([200, 201]), postTopic([200, 201])]);
    assert.deepEqual([postA.idempotentReplay, postB.idempotentReplay].sort(), [false, true]);
    assert.equal(postA.message._id, postB.message._id);
    assert.equal(postA.message.topicKey, alternateTopic.key);
    assert.equal(postA.message.topicSequence, 1);
    const beforeTopicRead = await request(`${alternatePath}/messages`, 200, { actor: sender });
    assert.equal(beforeTopicRead.topic.readSequence, 0);
    assert.equal((await request(`${alternatePath}/messages`, 200)).topic.canPostText, true);
    const readResult = await request(`${alternatePath}/read`, 200, { method: 'PUT', actor: sender, body: { sequence: 1 } });
    assert.equal(readResult.readSequence, 1);
    assert.equal(readResult.topicKey, alternateTopic.key);
    assert.equal((await request(`${alternatePath}/messages`, 200, { actor: sender })).topic.readSequence, 1);
    await Message.updateOne({ _id: postA.message._id }, { $set: { expiresAt: new Date(0) } });
    assert.equal((await postTopic(409)).code, 'TOPIC_MESSAGE_UNAVAILABLE');
    await request(`${alternatePath}/read`, 409, { method: 'PUT', actor: sender, body: { sequence: 1 } });
    assert.equal(await Message.countDocuments({ group: otherGroup._id, topic: alternateTopic._id }), 1);
    assert.equal((await request(`/messages/group/${otherGroup._id}`, 200, { actor: sender })).messages.length, 0);

    await remove(sourceIds[0], sender);
    assert.ok(!objects.has(sourceKeys[0]) && objects.has(copyKey(0)));
    await request(`/files/assets/${copyIds[0]}/access`, 200);
    await request(`/files/assets/${peerIds[0]}/access`, 200, { actor: outsider });
    await request(`/files/assets/${topicAssetIds[0]}/access`, 200, { actor: outsider });
    await commit(404, copyIds);
    await remove(accepted.messages[1]._id, saver);
    assert.ok(!objects.has(copyKey(1)) && objects.has(sourceKeys[1]));

    const soloKey = randomUUID();
    const soloRequest = { messageIds: [sourceIds[1]], clientMessageId: soloKey };
    const { forwardAttachments } = await import(pathToFileURL(path.resolve(__dirname, '../../redirect/src/services/mediaForward.js')).href);
    const clientPaths = [];
    const client = {
      async post(url, body) {
        clientPaths.push(url);
        const status = url.startsWith('/files/') ? 202 : 201;
        const data = await request(url, status, { body });
        if (status === 202) {
          assert.equal(data.assets[0].status, 'processing');
          await recordMediaScanResult({ assetId: data.assets[0].id, verdict: 'clean', engine: 'fixture' });
        }
        return { status, data };
      },
      async get(url) {
        clientPaths.push(url);
        return { status: 200, data: await request(url, 200) };
      },
    };
    const soloSaved = await forwardAttachments({
      api: client, ...soloRequest, messageIds: soloRequest.messageIds.map(String),
      signal: new AbortController().signal, onProgress: () => {}, deadline: Date.now() + 35000,
    });
    assert.equal(soloSaved[0].forwardedFrom, String(sourceIds[1]));
    assert.equal(clientPaths.length, 3);
    assert.deepEqual(clientPaths, ['/files/saved/forward', `/files/assets/${soloSaved[0].mediaAsset._id}`, '/messages/saved/forward-media']);
    await remove(soloSaved[0]._id, saver);
    const writesBeforeRetry = writes;
    await prepare(409, soloRequest);
    assert.equal(writes, writesBeforeRetry);

    clientPaths.length = 0;
    const peerSolo = await forwardAttachments({
      api: client, receiverId: String(outsider), clientMessageId: randomUUID(), messageIds: [String(sourceIds[1])],
      signal: new AbortController().signal, onProgress: () => {}, deadline: Date.now() + 35000,
    });
    assert.equal(peerSolo[0].receiver, String(outsider));
    assert.ok(peerSolo[0].forwardedAt && !peerSolo[0].forwardedFrom);
    assert.deepEqual(clientPaths, ['/files/forward', `/files/assets/${peerSolo[0].mediaAsset._id}`, '/messages/forward-media']);
    await request(`/files/assets/${peerSolo[0].mediaAsset._id}/access`, 200, { actor: outsider });
    await remove(peerSolo[0]._id, saver);

    clientPaths.length = 0;
    const groupSolo = await forwardAttachments({
      api: client, groupId: String(otherGroup._id), clientMessageId: randomUUID(), messageIds: [String(sourceIds[1])],
      signal: new AbortController().signal, onProgress: () => {}, deadline: Date.now() + 35000,
    });
    assert.equal(groupSolo[0].group, String(otherGroup._id));
    assert.deepEqual(clientPaths, ['/files/group/forward', `/files/assets/${groupSolo[0].mediaAsset._id}`, '/messages/group/forward-media']);
    await request(`/files/assets/${groupSolo[0].mediaAsset._id}/access`, 200, { actor: outsider });
    await remove(groupSolo[0]._id, saver);
    console.log('Attachment copy integration passed: private staging, Saved/direct/group/topic delivery, topic posting and replay rules, atomic albums, client API handoff and independent deletion');
  } finally {
    global.fetch = originals.fetch;
    cloudinary.utils.private_download_url = originals.sign;
    cloudinary.uploader.upload_stream = originals.upload;
    cloudinary.uploader.destroy = originals.destroy;
    if (server) await new Promise(resolve => server.close(resolve));
    try {
      if (mongoose.connection.readyState === 1) {
        const conversations = await Conversation.find({ createdBy: { $in: users } }).distinct('_id');
        const scope = { conversation: { $in: conversations } };
        for (const model of [Message, ChatMediaAsset, ChatOutboxEvent, ConversationMember, ConversationGroupPolicy, ConversationTopic, GroupMemberSendState, ReadCursor]) await model.deleteMany(scope);
        await Conversation.deleteMany({ _id: { $in: conversations } });
        await Group.deleteMany({ createdBy: { $in: users } });
        await DeviceSession.deleteMany({ user: { $in: users } });
        await User.deleteMany({ _id: { $in: users } });
      }
    } finally {
      await mongoose.disconnect();
    }
  }
};

run().catch(error => {
  console.error('[saved-media-copy-integration] Failed:', error.message);
  process.exitCode = 1;
});
