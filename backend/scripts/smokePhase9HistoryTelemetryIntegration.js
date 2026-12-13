#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED = 'true';
process.env.CHAT_OPERATIONAL_LOG_SLOW_MS = '300000';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const Group = require('../models/Group');
const Message = require('../models/Message');
const User = require('../models/User');
const {
  getGroupMessages,
  getMessages,
} = require('../controllers/messageController');
const {
  getChatOperationalSnapshot,
  resetChatOperationalTelemetryForTests,
} = require('../utils/chatOperationalTelemetry');
const { encrypt } = require('../utils/encryption');

const response = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

const invoke = async (handler, request) => {
  const res = response();
  await handler(request, res);
  assert.equal(res.statusCode, 200);
  return res.body;
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Phase 9 history integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  resetChatOperationalTelemetryForTests();

  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const userIds = [
    new mongoose.Types.ObjectId(),
    new mongoose.Types.ObjectId(),
  ];
  const groupId = new mongoose.Types.ObjectId();
  const now = Date.now();
  const requestBase = {
    user: { _id: userIds[0] },
    get() {
      return null;
    },
    operationalContext: {
      requestId: crypto.randomUUID(),
    },
  };

  try {
    await User.collection.insertMany(userIds.map((id, index) => ({
      _id: id,
      username: `qa_history_${runId}_${index}`,
      fullName: `QA History ${index}`,
      password: 'integration-only-not-a-login-secret',
      blockedUsers: [],
      role: 'user',
      isActive: true,
      isVerified: true,
      createdAt: new Date(now),
      updatedAt: new Date(now),
    })));
    await Group.collection.insertOne({
      _id: groupId,
      name: `QA History ${runId}`,
      description: '',
      createdBy: userIds[0],
      owner: userIds[0],
      members: userIds,
      admins: [],
      coAdmins: [],
      settings: {},
      createdAt: new Date(now),
      updatedAt: new Date(now),
    });
    await Message.collection.insertMany([
      {
        _id: new mongoose.Types.ObjectId(),
        sender: userIds[0],
        receiver: userIds[1],
        content: encrypt('first direct fixture'),
        encrypted: true,
        type: 'text',
        deletedBy: [],
        createdAt: new Date(now - 3000),
        updatedAt: new Date(now - 3000),
      },
      {
        _id: new mongoose.Types.ObjectId(),
        sender: userIds[1],
        receiver: userIds[0],
        content: encrypt('second direct fixture'),
        encrypted: true,
        type: 'text',
        deletedBy: [],
        createdAt: new Date(now - 2000),
        updatedAt: new Date(now - 2000),
      },
      {
        _id: new mongoose.Types.ObjectId(),
        sender: userIds[0],
        group: groupId,
        content: encrypt('group fixture'),
        encrypted: true,
        type: 'text',
        deletedBy: [],
        deletedForEveryone: false,
        reactions: [],
        createdAt: new Date(now - 1000),
        updatedAt: new Date(now - 1000),
      },
    ]);

    const directFirst = await invoke(getMessages, {
      ...requestBase,
      params: { userId: String(userIds[1]) },
      query: { limit: '1' },
    });
    assert.equal(directFirst.messages.length, 1);
    assert.equal(directFirst.pagination.hasMore, true);
    assert.ok(directFirst.pagination.nextCursor);

    const directContinuation = await invoke(getMessages, {
      ...requestBase,
      params: { userId: String(userIds[1]) },
      query: {
        limit: '1',
        cursor: directFirst.pagination.nextCursor,
      },
    });
    assert.equal(directContinuation.messages.length, 1);
    assert.equal(directContinuation.pagination.hasMore, false);

    const groupFirst = await invoke(getGroupMessages, {
      ...requestBase,
      params: { groupId: String(groupId) },
      query: { limit: '10' },
    });
    assert.equal(groupFirst.messages.length, 1);

    const snapshot = getChatOperationalSnapshot();
    const firstPage = snapshot.records.find(record => (
      record.operation === 'history_first_page'
    ));
    const continuation = snapshot.records.find(record => (
      record.operation === 'history_continuation_page'
    ));
    assert.equal(firstPage.total, 2);
    assert.equal(firstPage.outcomes.success, 2);
    assert.equal(firstPage.eligible_availability_percent, 100);
    assert.equal(continuation.total, 1);
    assert.equal(continuation.outcomes.success, 1);
    assert.equal(continuation.eligible_availability_percent, 100);
    const serialized = JSON.stringify(snapshot);
    assert.doesNotMatch(serialized, new RegExp(runId));
    assert.doesNotMatch(serialized, new RegExp(String(groupId)));
    console.log('phase9 connected direct/group first-page and continuation semantic history success/availability integration smoke ok');
  } finally {
    await Message.deleteMany({
      $or: [
        { sender: { $in: userIds } },
        { receiver: { $in: userIds } },
        { group: groupId },
      ],
    });
    await Group.deleteOne({ _id: groupId });
    await User.deleteMany({ _id: { $in: userIds } });
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[smoke-phase9-history-integration] Failed:', error);
  process.exitCode = 1;
});
