#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_POSTS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_SCHEDULING_ENABLED = 'true';
process.env.CHAT_CHANNEL_SCHEDULE_MIN_LEAD_MS = '5000';
process.env.CHAT_CHANNEL_SCHEDULE_LOCK_MS = '5000';
process.env.CHAT_SEARCH_HMAC_SECRET =
  process.env.CHAT_SEARCH_HMAC_SECRET || 'phase4-channel-scheduling-search-secret-value';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const ChannelAnalyticsDailyBucket = require('../models/ChannelAnalyticsDailyBucket');
const Channel = require('../models/Channel');
const ChannelAdministrator = require('../models/ChannelAdministrator');
const ChannelPostMetric = require('../models/ChannelPostMetric');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const ScheduledChannelPost = require('../models/ScheduledChannelPost');
const User = require('../models/User');
const { isCurrentEncryption } = require('../utils/encryption');
const {
  addChannelSubscriber,
  createChannel,
} = require('../services/channelFoundationService');
const { publishChannelTextPost } = require('../services/channelPostService');
const {
  cancelScheduledChannelPost,
  dispatchOneScheduledChannelPost,
  listScheduledChannelPosts,
  scheduleChannelTextPost,
} = require('../services/channelSchedulingService');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Channel scheduling integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 2 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_channel_schedule_${runId}_${index}`,
    fullName: `QA Channel Schedule ${index}`,
    password: 'integration-only-not-a-login-secret',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  let conversationId = null;

  try {
    await User.collection.insertMany(users, { ordered: true });
    const created = await createChannel({
      ownerUserId: users[0]._id,
      title: `QA Scheduled Channel ${runId}`,
    });
    conversationId = created.conversationId;
    await addChannelSubscriber({
      channelKey: created.key,
      actorUserId: users[0]._id,
      targetUserId: users[1]._id,
    });

    const baseNow = new Date();
    const firstScheduleTime = new Date(baseNow.getTime() + 10000);
    const first = await scheduleChannelTextPost({
      channelKey: created.key,
      actorUserId: users[0]._id,
      content: 'Encrypted scheduled channel post',
      clientMessageId: `channel-schedule:${runId}:1`,
      scheduledAt: firstScheduleTime,
      silent: true,
    });
    assert.equal(first.idempotentReplay, false);
    assert.equal(first.scheduledPost.status, 'pending');
    const replay = await scheduleChannelTextPost({
      channelKey: created.key,
      actorUserId: users[0]._id,
      content: 'Encrypted scheduled channel post',
      clientMessageId: `channel-schedule:${runId}:1`,
      scheduledAt: firstScheduleTime,
      silent: true,
    });
    assert.equal(replay.idempotentReplay, true);
    assert.equal(String(replay.scheduledPost.id), String(first.scheduledPost.id));
    await expectCode(
      () => scheduleChannelTextPost({
        channelKey: created.key,
        actorUserId: users[0]._id,
        content: 'Changed idempotent command',
        clientMessageId: `channel-schedule:${runId}:1`,
        scheduledAt: firstScheduleTime,
        silent: true,
      }),
      'IDEMPOTENCY_CONFLICT'
    );
    await expectCode(
      () => scheduleChannelTextPost({
        channelKey: created.key,
        actorUserId: users[1]._id,
        content: 'Subscriber cannot schedule',
        clientMessageId: `channel-schedule:${runId}:subscriber`,
        scheduledAt: firstScheduleTime,
      }),
      'CHANNEL_ADMIN_REQUIRED'
    );

    const stored = await ScheduledChannelPost.findById(first.scheduledPost.id)
      .select('+encryptedContent')
      .lean();
    assert.ok(isCurrentEncryption(stored.encryptedContent));
    assert.notEqual(stored.encryptedContent, 'Encrypted scheduled channel post');
    assert.equal(Object.prototype.hasOwnProperty.call(stored, 'content'), false);
    const listed = await listScheduledChannelPosts({
      channelKey: created.key,
      actorUserId: users[0]._id,
      status: 'pending',
    });
    assert.equal(listed.scheduledPosts.length, 1);
    assert.equal(listed.scheduledPosts[0].content, 'Encrypted scheduled channel post');

    const cancelTime = new Date(baseNow.getTime() + 20000);
    const toCancel = await scheduleChannelTextPost({
      channelKey: created.key,
      actorUserId: users[0]._id,
      content: 'Cancel this scheduled post',
      clientMessageId: `channel-schedule:${runId}:cancel`,
      scheduledAt: cancelTime,
    });
    const canceled = await cancelScheduledChannelPost({
      channelKey: created.key,
      actorUserId: users[0]._id,
      scheduledPostId: toCancel.scheduledPost.id,
      expectedVersion: 0,
    });
    assert.equal(canceled.status, 'canceled');
    assert.equal(canceled.version, 1);
    assert.ok(canceled.retentionReviewAt instanceof Date);
    await expectCode(
      () => cancelScheduledChannelPost({
        channelKey: created.key,
        actorUserId: users[0]._id,
        scheduledPostId: toCancel.scheduledPost.id,
        expectedVersion: 0,
      }),
      'SCHEDULED_POST_VERSION_CONFLICT'
    );

    const dispatched = await dispatchOneScheduledChannelPost({
      now: new Date(firstScheduleTime.getTime() + 1000),
    });
    assert.equal(dispatched.idempotentReplay, false);
    assert.equal(dispatched.scheduledPost.status, 'published');
    assert.ok(dispatched.scheduledPost.retentionReviewAt instanceof Date);
    assert.equal(dispatched.post.postNumber, 1);
    assert.equal(dispatched.post.silent, true);
    assert.equal(
      await ChatMessageSearchIndex.countDocuments({ message: dispatched.post.id }),
      1
    );
    assert.equal(
      await ChatOutboxEvent.countDocuments({
        conversation: conversationId,
        eventType: 'message.created',
      }),
      1
    );

    const recoveryTime = new Date(baseNow.getTime() + 30000);
    const recovery = await scheduleChannelTextPost({
      channelKey: created.key,
      actorUserId: users[0]._id,
      content: 'Recover publish after worker crash',
      clientMessageId: `channel-schedule:${runId}:recovery`,
      scheduledAt: recoveryTime,
    });
    const alreadyPublished = await publishChannelTextPost({
      channelKey: created.key,
      actorUserId: users[0]._id,
      content: 'Recover publish after worker crash',
      clientMessageId: `channel-schedule:${runId}:recovery`,
    });
    assert.equal(alreadyPublished.idempotentReplay, false);
    await ScheduledChannelPost.updateOne(
      { _id: recovery.scheduledPost.id },
      {
        $set: {
          status: 'processing',
          scheduledAt: new Date(baseNow.getTime() - 20000),
          nextAttemptAt: new Date(baseNow.getTime() - 20000),
          lockedAt: new Date(baseNow.getTime() - 10000),
        },
      }
    );
    const recovered = await dispatchOneScheduledChannelPost({ now: baseNow });
    assert.equal(recovered.idempotentReplay, true);
    assert.equal(recovered.scheduledPost.status, 'published');
    assert.equal(String(recovered.post.id), String(alreadyPublished.post.id));
    assert.equal(await Message.countDocuments({ conversation: conversationId }), 2);
    assert.equal((await Conversation.findById(conversationId).lean()).lastSequence, 2);
    assert.equal((await Channel.findOne({ key: created.key }).lean()).postCount, 2);
    assert.equal(await ChannelPostMetric.countDocuments({ conversation: conversationId }), 2);

    console.log('channel scheduling encryption, idempotency, cancellation CAS, dispatch, search/outbox, and crash recovery integration smoke ok');
  } finally {
    if (conversationId) {
      await ScheduledChannelPost.deleteMany({ conversation: conversationId });
      await ChannelPostMetric.deleteMany({ conversation: conversationId });
      await ChatMessageSearchIndex.deleteMany({ conversation: conversationId });
      await ChatOutboxEvent.deleteMany({ conversation: conversationId });
      await Message.deleteMany({ conversation: conversationId });
      await ChannelAnalyticsDailyBucket.deleteMany({ conversation: conversationId });
      await ChannelAdministrator.deleteMany({ conversation: conversationId });
      await ConversationMember.deleteMany({ conversation: conversationId });
      await Channel.deleteMany({ conversation: conversationId });
      await Conversation.deleteOne({ _id: conversationId });
    }
    await User.deleteMany({ _id: { $in: users.map(user => user._id) } });
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[channel-scheduling-integration] Failed:', error);
  process.exitCode = 1;
});
