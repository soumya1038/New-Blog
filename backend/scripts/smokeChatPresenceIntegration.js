#!/usr/bin/env node
require('dotenv').config();
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.EMAIL_NOTIFY_NEW_MESSAGES = 'false';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomInt, randomUUID } = require('node:crypto');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');
const { Server } = require('socket.io');
const { io: connect } = require('socket.io-client');
const User = require('../models/User');
const Message = require('../models/Message');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const Group = require('../models/Group');
const Notification = require('../models/Notification');
const DeviceSession = require('../models/DeviceSession');
const SyncEvent = require('../models/SyncEvent');
const generateToken = require('../utils/generateToken');
const { buildDirectConversationKey } = require('../utils/conversationIdentity');
const chatSocket = require('../socket/chatSocket');
const { changeAccountPassword, revalidateSocketSessions, SOCKET_AUTH_RECHECK_MS } = require('../services/chatSocketSessionService');
const messageRoutes = require('../routes/messageRoutes');
const userRoutes = require('../routes/userRoutes');
const chatSyncRoutes = require('../routes/chatSyncRoutes');

const newId = () => new mongoose.Types.ObjectId();
const lookup = (socket, payload) => new Promise((resolve, reject) => {
  socket.timeout(10000).emit('presence:lookup', payload, (error, result) => error ? reject(error) : resolve(result));
});

const run = async () => {
  if (!process.env.MONGODB_URI || process.env.NODE_ENV === 'production') throw new Error('A non-production MongoDB connection is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 15000 });
  const [viewer, peer, stranger, legacyPeer] = Array.from({ length: 4 }, newId);
  const users = [viewer, peer, stranger, legacyPeer];
  const conversation = newId();
  const groupId = newId();
  const [outbound, reply, legacy] = Array.from({ length: 3 }, newId);
  const syncFixtureId = newId();
  const app = express();
  let dropNextSendResponse = false;
  let droppedResponses = 0;
  app.use('/api/messages', express.json(), (req, res, next) => {
    if (dropNextSendResponse && req.method === 'POST') {
      dropNextSendResponse = false;
      const json = res.json.bind(res);
      res.json = payload => {
        if (res.statusCode !== 201) return json(payload);
        droppedResponses += 1;
        return res.destroy();
      };
    }
    next();
  }, messageRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/chat-sync', express.json(), chatSyncRoutes);
  const server = http.createServer(app);
  const io = new Server(server, { transports: ['websocket'] });
  app.set('io', io);
  const clients = [];
  const leases = new Map();
  let redisAvailable = true;
  let leaseReads = 0;
  // Exercise the unavailable Redis branch without contacting Redis.
  process.env.REDIS_URL = 'redis://127.0.0.1:1';
  chatSocket(io, new Map(), {
    async isOnline(id) { leaseReads += 1; return redisAvailable ? leases.has(id) : null; },
    async markOnline(id, socketId) { leases.set(id, socketId); },
    async markOffline(id, socketId) { return leases.get(id) === socketId && leases.delete(id); },
  });
  const messages = [
    { _id: outbound, sender: viewer, receiver: peer, conversation, sequence: 1 },
    { _id: reply, sender: peer, receiver: viewer, conversation, sequence: 2, deletedForEveryone: true },
    { _id: legacy, sender: legacyPeer, receiver: viewer },
  ].map(row => ({ content: 'synthetic presence fixture', delivered: true, createdAt: new Date(), ...row }));

  try {
    const previousUpdate = new Date('2020-01-01T00:00:00Z');
    await User.collection.insertMany(users.map(id => ({
      _id: id, username: `qa_presence_${id}`, description: 'Synthetic presence fixture',
      isActive: true, authVersion: 0, lastSeen: previousUpdate, lastActive: previousUpdate, updatedAt: previousUpdate,
    })));
    await Conversation.collection.insertOne({ _id: conversation, type: 'direct', status: 'active', directKey: buildDirectConversationKey(viewer, peer), createdBy: viewer, lastSequence: 2 });
    await ConversationMember.collection.insertMany([viewer, peer].map(user => ({ conversation, user, status: 'active', role: 'member' })));
    await Message.collection.insertMany(messages);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const announcements = [];
    const startClient = (id, deviceId, authVersion = 0) => new Promise((resolve, reject) => {
      const socket = connect(`http://127.0.0.1:${server.address().port}`, {
        transports: ['websocket'], reconnection: false, auth: { token: generateToken(id, authVersion), deviceId },
      });
      clients.push(socket);
      const timeout = setTimeout(() => reject(new Error('Socket presence setup timed out')), 10000);
      socket.on('user:status', event => announcements.push(event));
      socket.once('connect_error', error => { clearTimeout(timeout); reject(error); });
      socket.once('connect', () => socket.emit('user:online', String(id)));
      socket.once('users:online', ids => { clearTimeout(timeout); resolve({ socket, ids }); });
    });
    const strangerClient = await startClient(stranger);
    const viewerClient = await startClient(viewer);
    const peerClient = await startClient(peer);
    const legacyClient = await startClient(legacyPeer);
    [strangerClient, viewerClient, peerClient, legacyClient].forEach((client, i) => (
      assert.deepEqual(client.ids, [String([stranger, viewer, peer, legacyPeer][i])])
    ));
    const request = id => lookup(viewerClient.socket, { peerId: String(id) });
    assert.deepEqual(await lookup(viewerClient.socket, null), { online: null });
    assert.deepEqual(await request(stranger), { online: null });
    assert.deepEqual(await request(peer), { online: null });
    assert.equal(leaseReads, 0);
    await Message.updateOne({ _id: reply }, { $set: { deletedForEveryone: false } });
    assert.deepEqual(await request(peer), { online: true });
    await User.updateOne({ _id: peer }, { $set: { blockedUsers: [viewer] } });
    assert.deepEqual(await request(peer), { online: null });
    await User.updateOne({ _id: peer }, { $unset: { blockedUsers: '' } });
    await ConversationMember.updateOne({ conversation, user: peer }, { $set: { status: 'left' } });
    assert.deepEqual(await request(peer), { online: null });
    await ConversationMember.updateOne({ conversation, user: peer }, { $set: { status: 'active' } });
    redisAvailable = false;
    assert.deepEqual(await request(peer), { online: null });
    redisAvailable = true;
    assert.deepEqual(await request(legacyPeer), { online: true });
    const peerDisconnected = once(io.sockets.sockets.get(peerClient.socket.id), 'disconnect');
    peerClient.socket.disconnect();
    await peerDisconnected;
    // The user's own registration was the only account in the compatibility event.
    assert.deepEqual(await request(peer), { online: false, lastSeenBucket: 'recently' });
    const now = new Date();
    const olderSeen = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 5, 11, 22, 33));
    await User.updateOne({ _id: peer }, { $set: { lastSeen: olderSeen } }, { timestamps: false });
    assert.deepEqual(await request(peer), { online: false, lastSeenBucket: 'within_week' });
    assert.deepEqual(announcements, []);

    const requestHttp = async (path, method = 'GET') => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
        method, headers: { authorization: `Bearer ${generateToken(viewer)}` }, signal: AbortSignal.timeout(15000),
      });
      assert.ok(response.ok, `${path.split('?')[0]} failed`);
      return response.json();
    };
    const search = await requestHttp(`/api/messages/search-users?query=qa_presence_${peer}`);
    assert.ok(search.users.some(user => user._id === String(peer)));
    const conversations = await requestHttp('/api/messages/conversations');
    assert.ok(conversations.conversations.some(row => row.user._id === String(peer)));
    const { user: profile } = await requestHttp(`/api/users/profile/${peer}`);
    assert.equal(profile._id, String(peer));
    for (const json of [search, conversations, profile]) assert.doesNotMatch(JSON.stringify(json), /"(?:lastSeen|lastActive)":/);
    await requestHttp('/api/messages/last-seen', 'PUT');
    const viewerActivity = await User.findById(viewer).select('lastActive lastSeen updatedAt').lean();
    assert.equal(viewerActivity.updatedAt.getTime(), previousUpdate.getTime());
    assert.equal(viewerActivity.lastSeen.toISOString().slice(11), '00:00:00.000Z');
    assert.ok(viewerActivity.lastActive > previousUpdate);

    const revokedDeviceId = `qa-device-${randomUUID()}`;
    const activeDeviceId = `qa-device-${randomUUID()}`;
    const callReplay = async (path, deviceId, { method = 'GET', body, account = viewer } = {}) => {
      const headers = { authorization: `Bearer ${generateToken(account)}` };
      if (deviceId) headers['X-Chat-Device-ID'] = deviceId;
      if (body) headers['Content-Type'] = 'application/json';
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/chat-sync${path}`, {
        method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000),
      });
      return { status: response.status, body: await response.json() };
    };
    const registration = id => callReplay('/device', id, { method: 'POST', body: { platform: 'web' } });
    assert.equal((await callReplay('', null)).status, 400);
    assert.equal((await callReplay('', revokedDeviceId)).status, 403);
    const registrations = await Promise.all([registration(revokedDeviceId), registration(revokedDeviceId)]);
    assert.ok(registrations.every(result => result.status === 200));
    assert.equal(registrations[0].body.device._id, registrations[1].body.device._id);
    assert.equal((await registration(activeDeviceId)).status, 200);
    assert.equal((await callReplay('', activeDeviceId, { account: stranger })).status, 403);

    const cursor = Number.MAX_SAFE_INTEGER - randomInt(1, 2 ** 40);
    await SyncEvent.create({ _id: syncFixtureId, user: viewer, cursor, sourceOutboxEvent: newId(), eventType: 'qa.device_scope' });
    assert.deepEqual((await callReplay('', revokedDeviceId)).body.events.map(event => event.cursor), [cursor]);
    const tombstoneId = registrations[0].body.device._id;
    await DeviceSession.updateOne({ _id: tombstoneId }, { $set: { revokedAt: new Date(), revokeReason: 'synthetic' } });
    const beforeRetry = await DeviceSession.findById(tombstoneId).lean();
    const rejected = [
      await registration(revokedDeviceId),
      await callReplay('', revokedDeviceId),
      await callReplay('/cursor', revokedDeviceId, { method: 'PUT', body: { cursor } }),
    ];
    assert.ok(rejected.every(result => result.status === 403 && result.body.code === 'CHAT_DEVICE_UNAVAILABLE' && !result.body.events));
    assert.deepEqual(await DeviceSession.findById(tombstoneId).lean(), beforeRetry);
    await assert.rejects(() => startClient(viewer, revokedDeviceId), /Chat device unavailable/);
    const allowedReplay = await callReplay('', activeDeviceId);
    assert.equal(allowedReplay.status, 200);
    assert.deepEqual(allowedReplay.body.events.map(event => event.cursor), [cursor]);
    assert.equal((await callReplay('/cursor', activeDeviceId, { method: 'PUT', body: { cursor } })).body.cursor, cursor);

    assert.equal(leaseReads, 5);

    const postMessage = async (path, body) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/messages${path}`, {
        method: 'POST', signal: AbortSignal.timeout(15000),
        headers: { authorization: `Bearer ${generateToken(viewer)}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    };
    const direct = { receiverId: String(peer), content: 'Synthetic retry fixture', clientMessageId: `qa-retry:${randomUUID()}` };
    const noticeScope = { sender: viewer, recipient: peer, type: 'message' };
    dropNextSendResponse = true;
    await assert.rejects(() => postMessage('', direct));
    assert.equal(droppedResponses, 1, 'The HTTP connection must close after the committed send');
    const directRetry = await postMessage('', direct);
    assert.equal(directRetry.status, 200);
    assert.equal(directRetry.body.idempotentReplay, true);

    const activePeer = (await startClient(peer)).socket;
    const directDeliveries = [];
    activePeer.on('message:receive', event => directDeliveries.push(event));
    const socketReply = once(viewerClient.socket, 'message:sent', { signal: AbortSignal.timeout(10000) });
    viewerClient.socket.emit('message:send', direct);
    const [socketReplay] = await socketReply;
    assert.equal(socketReplay.idempotentReplay, true);
    assert.equal(socketReplay._id, directRetry.body.data._id);
    assert.equal(await Notification.countDocuments(noticeScope), 1);
    assert.equal(await ChatOutboxEvent.countDocuments({ conversation, aggregateId: socketReplay._id, eventType: 'message.created' }), 1);

    await Group.create({ _id: groupId, name: 'Synthetic chat retry fixture', createdBy: viewer, owner: viewer, members: [viewer, peer], admins: [viewer] });
    const group = { groupId: String(groupId), content: 'Original synthetic group content', clientMessageId: `qa-retry:${randomUUID()}` };
    let groupDeliveries = 0;
    activePeer.on('message:receive:group', () => { groupDeliveries += 1; });
    dropNextSendResponse = true;
    await assert.rejects(() => postMessage('/group', group));
    assert.equal(droppedResponses, 2);
    const groupRetry = await postMessage('/group', { ...group, content: 'Retry input must not replace committed content' });
    assert.equal(groupRetry.status, 200);
    assert.equal(groupRetry.body.idempotentReplay, true);
    assert.equal(groupRetry.body.data.content, group.content);
    const groupSocketReply = once(viewerClient.socket, 'message:sent:group', { signal: AbortSignal.timeout(10000) });
    viewerClient.socket.emit('message:send:group', { ...group, content: 'Socket retry must return the committed content' });
    const [groupSocketReplay] = await groupSocketReply;
    assert.equal(groupSocketReplay._id, groupRetry.body.data._id);
    assert.equal(groupSocketReplay.clientMessageId, group.clientMessageId);
    assert.equal(groupSocketReplay.idempotentReplay, true);
    assert.equal(groupSocketReplay.content, group.content);
    assert.equal((await Group.findById(groupId).select('unreadCount').lean()).unreadCount.find(row => row.user.equals(peer)).count, 1);
    assert.equal(await Message.countDocuments({ group: groupId }), 1);
    assert.equal(groupDeliveries, 1);
    assert.equal(directDeliveries.length, 0);

    // Drop the response-side read after the actual majority commit, without disrupting the database.
    const withFailedSendRead = async (clientMessageId, failure, send) => {
      const findById = Message.findById;
      let injected = false;
      Message.findById = function (...args) {
        const query = findById.apply(this, args);
        const exec = query.exec;
        query.exec = async function (...execArgs) {
          const row = await exec.apply(this, execArgs);
          if (row?.clientMessageId === clientMessageId) {
            injected = true;
            throw failure;
          }
          return row;
        };
        return query;
      };
      try {
        const result = await send();
        assert.equal(injected, true, 'The transport must hit the post-commit fixture fault');
        return result;
      } finally {
        Message.findById = findById;
      }
    };
    const retryRequired = {
      code: 'CHAT_SEND_RETRY_REQUIRED',
      message: 'Send could not be confirmed. Retry the same message.',
    };
    const httpFault = { ...direct, clientMessageId: `qa-retry:${randomUUID()}` };
    const httpError = await withFailedSendRead(httpFault.clientMessageId,
      new mongoose.Error('Operation `fixture.findOne()` buffering timed out after 10000ms'),
      () => postMessage('', httpFault));
    assert.deepEqual(httpError, { status: 503, body: retryRequired });
    const httpCommitted = await Message.findOne({ conversation, clientMessageId: httpFault.clientMessageId });
    const recoveredHttp = await postMessage('', httpFault);
    assert.equal(recoveredHttp.status, 200);
    assert.equal(recoveredHttp.body.idempotentReplay, true);
    assert.equal(recoveredHttp.body.data._id, String(httpCommitted._id));

    const socketFault = { ...direct, clientMessageId: `qa-retry:${randomUUID()}` };
    const [socketError] = await withFailedSendRead(socketFault.clientMessageId,
      new mongoose.mongo.MongoNetworkError('synthetic-private-topology'), async () => {
        const reply = once(viewerClient.socket, 'message:error', { signal: AbortSignal.timeout(10000) });
        viewerClient.socket.emit('message:send', socketFault);
        return reply;
      });
    assert.deepEqual(socketError, { code: retryRequired.code, error: retryRequired.message, clientMessageId: socketFault.clientMessageId });
    const socketCommitted = await Message.findOne({ conversation, clientMessageId: socketFault.clientMessageId });
    const recoveredSocket = once(viewerClient.socket, 'message:sent', { signal: AbortSignal.timeout(10000) });
    viewerClient.socket.emit('message:send', socketFault);
    const [recoveredSend] = await recoveredSocket;
    assert.equal(recoveredSend.idempotentReplay, true);
    assert.equal(recoveredSend._id, String(socketCommitted._id));
    assert.equal(directDeliveries.length, 0);
    for (const row of [httpCommitted, socketCommitted]) {
      assert.equal(await Message.countDocuments({ conversation, clientMessageId: row.clientMessageId }), 1);
      assert.equal(await ChatOutboxEvent.countDocuments({ conversation, aggregateId: row._id }), 1);
    }

    const staleAfterMissedDisconnect = once(viewerClient.socket, 'disconnect', { signal: AbortSignal.timeout(10000) });
    await User.updateOne({ _id: viewer }, { $inc: { authVersion: 1 } });
    await revalidateSocketSessions(io, 5000);
    await staleAfterMissedDisconnect;
    assert.equal(strangerClient.socket.connected, true);

    const beforePasswordChange = await startClient(viewer, activeDeviceId, 1);
    const oldVersionDisconnected = once(beforePasswordChange.socket, 'disconnect', { signal: AbortSignal.timeout(10000) });
    await changeAccountPassword({ userId: viewer, passwordHash: 'synthetic-fixture-not-a-login-password', io });
    await oldVersionDisconnected;
    await assert.rejects(() => startClient(viewer, activeDeviceId, 1), /Session expired/);
    assert.equal((await User.findById(viewer).select('authVersion').lean()).authVersion, 2);
    const current = await startClient(viewer, activeDeviceId, 2);
    assert.equal(current.socket.connected, true);
    const socketWithStaleCheck = io.sockets.sockets.get(current.socket.id);
    socketWithStaleCheck.authCheckedAt -= 2 * SOCKET_AUTH_RECHECK_MS;
    const staleCheckDisconnected = once(current.socket, 'disconnect', { signal: AbortSignal.timeout(10000) });
    current.socket.emit('route:change', '/chat');
    await staleCheckDisconnected;
    assert.equal(strangerClient.socket.connected, true);

    console.log('Authenticated presence and HTTP privacy passed: coarse recency only for permitted peers, no raw timestamps, and no updatedAt change from activity writes.');
    console.log('Chat device checks passed: missing and unrelated replay identity denied, active registration deduplicated, and a revoked identity could not register, replay, acknowledge or reconnect.');
    console.log('Open-socket auth checks passed: stale account versions disconnected on recheck and local password change, current versions reconnected, and expired verification windows closed.');
    console.log('Lost send response checks passed: HTTP and socket retries reused committed messages without repeating notification, delivery or group unread side effects.');
    console.log('Unconfirmed ordered sends passed: scoped HTTP and socket database faults returned a safe retry response and recovered the original message and outbox event.');
  } finally {
    clients.forEach(client => client.disconnect());
    await new Promise(resolve => io.close(resolve));
    try {
      await SyncEvent.deleteOne({ _id: syncFixtureId });
      await DeviceSession.deleteMany({ user: viewer });
      const groupConversation = await Conversation.findOne({ legacyGroup: groupId, createdBy: viewer }).select('_id').lean();
      const scope = { conversation: { $in: [conversation, groupConversation?._id].filter(Boolean) } };
      const outbox = await ChatOutboxEvent.find(scope).select('_id').lean();
      await SyncEvent.deleteMany({ sourceOutboxEvent: { $in: outbox.map(event => event._id) } });
      await ChatOutboxEvent.deleteMany(scope);
      await ChatMessageSearchIndex.deleteMany(scope);
      await Notification.deleteMany({ sender: viewer, recipient: peer, type: 'message' });
      await Message.deleteMany({ $or: [scope, { _id: legacy }] });
      await ConversationMember.deleteMany(scope);
      await Conversation.deleteMany({ _id: scope.conversation });
      await Group.deleteOne({ _id: groupId, createdBy: viewer });
      await User.deleteMany({ _id: { $in: users } });
    } finally {
      await mongoose.disconnect();
    }
  }
};

run().catch(error => {
  console.error('[smoke-chat-presence] Failed:', error.message);
  process.exitCode = 1;
});
