#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_GROUP_FANOUT_BATCH_SIZE = '500';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const ConversationMember = require('../models/ConversationMember');
const SyncEvent = require('../models/SyncEvent');
const DeviceSession = require('../models/DeviceSession');
const chatSyncController = require('../controllers/chatSyncController');
const { hashDeviceId } = require('../utils/deviceIdentity');
const {
  publishSharedConversationEvent,
} = require('../services/chatOutboxProcessor');
const {
  broadcastToActiveConversationMembers,
} = require('../services/groupRealtimeFanoutService');

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Group scale integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });
  const conversationId = new mongoose.Types.ObjectId();
  const suffix = crypto.randomBytes(4).toString('hex');
  const activeCount = 1201;
  const inactiveCount = 7;
  const fixtureDevices = [];

  try {
    const now = new Date();
    const rows = [];
    for (let index = 0; index < activeCount + inactiveCount; index += 1) {
      rows.push({
        _id: new mongoose.Types.ObjectId(),
        conversation: conversationId,
        user: new mongoose.Types.ObjectId(),
        role: 'member',
        status: index < activeCount ? 'active' : 'removed',
        joinedAt: now,
        historyStartSequence: index === activeCount - 1 ? 2 : 0,
        permissionTemplate: 'member',
        permissions: {},
        createdAt: now,
        updatedAt: now,
        testScope: `phase3-scale-${suffix}`,
      });
    }
    await ConversationMember.collection.insertMany(rows, { ordered: true });

    const emissions = [];
    const io = {
      to(rooms) {
        const emission = {
          rooms: [...rooms],
          excluded: null,
          eventName: null,
          payload: null,
        };
        return {
          except(socketId) {
            emission.excluded = socketId;
            return this;
          },
          emit(eventName, payload) {
            emission.eventName = eventName;
            emission.payload = payload;
            emissions.push(emission);
          },
        };
      },
    };
    const payload = { messageId: `scale-${suffix}`, sequence: 1 };
    const outcome = await broadcastToActiveConversationMembers({
      io,
      conversationId,
      eventName: 'message:receive:group',
      payload,
      excludeSocketId: 'sender-socket',
    });

    assert.equal(outcome.recipients, activeCount);
    assert.equal(outcome.batches, 3);
    assert.equal(outcome.batchSize, 500);
    assert.deepEqual(emissions.map(item => item.rooms.length), [500, 500, 201]);
    assert.ok(emissions.every(item => item.excluded === 'sender-socket'));
    assert.ok(emissions.every(item => item.eventName === 'message:receive:group'));
    assert.ok(emissions.every(item => item.payload === payload));
    const rooms = emissions.flatMap(item => item.rooms);
    assert.equal(new Set(rooms).size, activeCount);
    const activeUsers = new Set(rows.slice(0, activeCount).map(row => `user:${row.user}`));
    assert.ok(rooms.every(room => activeUsers.has(room)));

    emissions.length = 0;
    const lockedAt = new Date();
    const event = await ChatOutboxEvent.create({
      eventId: crypto.randomUUID(),
      aggregateType: 'message',
      aggregateId: new mongoose.Types.ObjectId(),
      conversation: conversationId,
      conversationSequence: 1,
      audienceType: 'active_conversation_members',
      eventType: 'message.created',
      payload: {
        messageId: new mongoose.Types.ObjectId(),
        conversationId,
        sequence: 1,
        senderId: rows[0].user,
      },
      status: 'processing',
      attempts: 1,
      lockedAt,
    });
    assert.equal(await publishSharedConversationEvent(event, io), 1);
    const published = await ChatOutboxEvent.findById(event._id)
      .select('+payload')
      .lean();
    assert.equal(published.status, 'published');
    assert.ok(published.syncCursor > 0);
    assert.equal(
      await SyncEvent.countDocuments({ sourceOutboxEvent: event._id }),
      0
    );
    assert.equal(
      emissions.flatMap(item => item.rooms).length,
      activeCount - 1
    );
    assert.equal(
      emissions.flatMap(item => item.rooms)
        .includes(`user:${rows[activeCount - 1].user}`),
      false
    );

    const responseFor = async userId => {
      const deviceId = `qa-group-sync-${crypto.randomUUID()}`;
      const device = { _id: new mongoose.Types.ObjectId(), user: userId, deviceIdHash: hashDeviceId(deviceId) };
      fixtureDevices.push(device._id);
      await DeviceSession.create(device);
      const response = {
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
      };
      await chatSyncController.getChatSync({
        user: { _id: userId },
        query: { cursor: '0', limit: '10' },
        get: header => header === 'X-Chat-Device-ID' ? deviceId : undefined,
      }, response);
      return response;
    };
    const visibleSync = await responseFor(rows[1].user);
    assert.equal(visibleSync.statusCode, 200);
    assert.equal(visibleSync.body.events.length, 1);
    assert.equal(visibleSync.body.events[0].cursor, published.syncCursor);
    const hiddenHistoricalSync = await responseFor(rows[activeCount - 1].user);
    assert.equal(hiddenHistoricalSync.statusCode, 200);
    assert.equal(hiddenHistoricalSync.body.events.length, 0);

    console.log('group scale bounded realtime fan-out integration smoke ok');
  } finally {
    await DeviceSession.deleteMany({ _id: { $in: fixtureDevices } });
    await ChatOutboxEvent.deleteMany({ conversation: conversationId });
    await SyncEvent.deleteMany({ conversation: conversationId });
    await ConversationMember.deleteMany({ conversation: conversationId });
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
