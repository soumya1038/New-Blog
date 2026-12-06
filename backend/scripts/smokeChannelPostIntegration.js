#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_POSTS_ENABLED = 'true';
process.env.CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED = 'true';
process.env.CHAT_SEARCH_HMAC_SECRET =
  process.env.CHAT_SEARCH_HMAC_SECRET || 'phase4-channel-post-search-secret-value';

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
const MessageRevision = require('../models/MessageRevision');
const User = require('../models/User');
const { getChatOperationalSnapshot } = require('../utils/chatOperationalTelemetry');
const {
  addChannelAdministrator,
  addChannelSubscriber,
  createChannel,
  updateChannel,
} = require('../services/channelFoundationService');
const {
  deleteChannelPost,
  editChannelTextPost,
  getChannelPost,
  listChannelPosts,
  publishChannelTextPost,
} = require('../services/channelPostService');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Channel post integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 4 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_channel_post_${runId}_${index}`,
    fullName: `QA Channel Post ${index}`,
    password: 'integration-only-not-a-login-secret',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  let conversationId = null;
  let channelId = null;

  try {
    await User.collection.insertMany(users, { ordered: true });
    const created = await createChannel({
      ownerUserId: users[0]._id,
      title: `QA Post Channel ${runId}`,
    });
    conversationId = created.conversationId;
    channelId = created.id;
    await addChannelSubscriber({
      channelKey: created.key,
      actorUserId: users[0]._id,
      targetUserId: users[1]._id,
    });
    await addChannelSubscriber({
      channelKey: created.key,
      actorUserId: users[0]._id,
      targetUserId: users[2]._id,
    });
    await addChannelAdministrator({
      channelKey: created.key,
      actorUserId: users[0]._id,
      targetUserId: users[1]._id,
      template: 'publisher',
      customTitle: 'News Editor',
    });

    const first = await publishChannelTextPost({
      channelKey: created.key,
      actorUserId: users[0]._id,
      content: 'First channel post',
      clientMessageId: `channel-post:${runId}:1`,
      identityMode: 'channel',
    });
    assert.equal(first.idempotentReplay, false);
    assert.equal(first.post.postNumber, 1);
    assert.deepEqual(first.post.identity, { mode: 'channel' });
    assert.equal(Object.prototype.hasOwnProperty.call(first.post, 'sender'), false);
    const replay = await publishChannelTextPost({
      channelKey: created.key,
      actorUserId: users[0]._id,
      content: 'First channel post',
      clientMessageId: `channel-post:${runId}:1`,
      identityMode: 'channel',
    });
    assert.equal(replay.idempotentReplay, true);
    assert.equal(replay.post.postNumber, 1);
    await expectCode(
      () => publishChannelTextPost({
        channelKey: created.key,
        actorUserId: users[0]._id,
        content: 'Changed replay payload',
        clientMessageId: `channel-post:${runId}:1`,
        identityMode: 'channel',
      }),
      'IDEMPOTENCY_CONFLICT'
    );
    assert.equal((await Conversation.findById(conversationId).lean()).lastSequence, 1);
    assert.equal((await Channel.findById(channelId).lean()).postCount, 1);

    await expectCode(
      () => publishChannelTextPost({
        channelKey: created.key,
        actorUserId: users[1]._id,
        content: 'Signature should be disabled',
        clientMessageId: `channel-post:${runId}:signature-disabled`,
        identityMode: 'administrator',
      }),
      'CHANNEL_SIGNATURES_DISABLED'
    );
    assert.equal((await Conversation.findById(conversationId).lean()).lastSequence, 1);
    await expectCode(
      () => publishChannelTextPost({
        channelKey: created.key,
        actorUserId: users[2]._id,
        content: 'Subscriber cannot publish',
        clientMessageId: `channel-post:${runId}:subscriber`,
      }),
      'CHANNEL_ADMIN_REQUIRED'
    );

    await updateChannel({
      channelKey: created.key,
      actorUserId: users[0]._id,
      signaturesEnabled: true,
      showAuthorProfiles: true,
      expectedVersion: 0,
    });
    const second = await publishChannelTextPost({
      channelKey: created.key,
      actorUserId: users[1]._id,
      content: 'Signed administrator post',
      clientMessageId: `channel-post:${runId}:2`,
      identityMode: 'administrator',
      silent: true,
    });
    assert.equal(second.post.postNumber, 2);
    assert.equal(second.post.identity.mode, 'administrator');
    assert.equal(second.post.identity.display, 'News Editor');
    assert.equal(String(second.post.identity.userId), String(users[1]._id));
    assert.equal(second.post.silent, true);
    const third = await publishChannelTextPost({
      channelKey: created.key,
      actorUserId: users[1]._id,
      content: 'Third channel post',
      clientMessageId: `channel-post:${runId}:3`,
      identityMode: 'channel',
    });
    assert.equal(third.post.postNumber, 3);

    const pageOne = await listChannelPosts({
      channelKey: created.key,
      userId: users[2]._id,
      limit: 2,
    });
    assert.deepEqual(pageOne.posts.map(post => post.postNumber), [3, 2]);
    assert.equal(pageOne.pagination.hasMore, true);
    const pageTwo = await listChannelPosts({
      channelKey: created.key,
      userId: users[2]._id,
      beforePostNumber: pageOne.pagination.nextBeforePostNumber,
      limit: 2,
    });
    assert.deepEqual(pageTwo.posts.map(post => post.postNumber), [1]);
    assert.equal(pageTwo.pagination.hasMore, false);
    await expectCode(() => listChannelPosts({
      channelKey: created.key,
      userId: users[2]._id,
      beforePostNumber: 'private-cursor',
    }), 'INVALID_CHANNEL_POST_NUMBER');
    const historyMetrics = getChatOperationalSnapshot().records;
    for (const page of ['first', 'continuation']) {
      const record = historyMetrics.find(item => item.operation === `channel_history_${page}_page`);
      assert.equal(record.outcomes.success, 1);
      assert.equal(record.outcomes.client_error, page === 'continuation' ? 1 : 0);
      assert.equal(record.eligible_availability_percent, 100);
    }
    assert.ok(!JSON.stringify(historyMetrics).includes(created.key));
    assert.ok(!JSON.stringify(historyMetrics).includes('private-cursor'));
    assert.equal(
      (await getChannelPost({
        channelKey: created.key,
        userId: users[2]._id,
        postNumber: 2,
      })).content,
      'Signed administrator post'
    );

    const edited = await editChannelTextPost({
      channelKey: created.key,
      actorUserId: users[1]._id,
      postNumber: 2,
      content: 'Signed administrator post edited',
      expectedVersion: 0,
    });
    assert.equal(edited.version, 1);
    assert.equal(edited.content, 'Signed administrator post edited');
    await expectCode(
      () => editChannelTextPost({
        channelKey: created.key,
        actorUserId: users[1]._id,
        postNumber: 2,
        content: 'stale edit',
        expectedVersion: 0,
      }),
      'CHANNEL_POST_VERSION_CONFLICT'
    );
    assert.equal(
      await MessageRevision.countDocuments({
        message: second.post.id,
        version: 1,
      }),
      1
    );
    const deleted = await deleteChannelPost({
      channelKey: created.key,
      actorUserId: users[1]._id,
      postNumber: 2,
      expectedVersion: 1,
    });
    assert.equal(deleted.deleted, true);
    assert.equal(deleted.content, '');
    assert.equal(deleted.version, 2);
    assert.equal(
      await ChatMessageSearchIndex.countDocuments({ message: second.post.id }),
      0
    );
    assert.equal(
      await MessageRevision.countDocuments({ message: second.post.id }),
      2
    );
    assert.equal(
      (await getChannelPost({
        channelKey: created.key,
        userId: users[2]._id,
        postNumber: 2,
      })).deleted,
      true
    );

    const storedChannel = await Channel.findById(channelId).lean();
    const storedConversation = await Conversation.findById(conversationId).lean();
    assert.equal(storedChannel.postCount, 3);
    assert.ok(storedChannel.lastPublishedAt instanceof Date);
    assert.equal(storedConversation.lastSequence, 3);
    assert.equal(
      await Message.countDocuments({ channel: channelId }),
      3
    );
    assert.equal(
      await ChatMessageSearchIndex.countDocuments({ conversation: conversationId }),
      2
    );
    assert.equal(
      await ChatOutboxEvent.countDocuments({
        conversation: conversationId,
        audienceType: 'active_conversation_members',
      }),
      5
    );
    assert.equal(
      await ChatOutboxEvent.countDocuments({
        conversation: conversationId,
        'payload.memberIds.0': { $exists: true },
      }),
      0
    );

    console.log('channel ordered publish, identity privacy, idempotency, pagination, edit/delete CAS, search, and shared-outbox integration smoke ok');
  } finally {
    if (conversationId) {
      const messageIds = await Message.find({ conversation: conversationId }).distinct('_id');
      await MessageRevision.deleteMany({ conversation: conversationId });
      await ChannelPostMetric.deleteMany({ conversation: conversationId });
      await ChatMessageSearchIndex.deleteMany({ conversation: conversationId });
      await ChatOutboxEvent.deleteMany({ conversation: conversationId });
      await Message.deleteMany({ _id: { $in: messageIds } });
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
  console.error('[channel-post-integration] Failed:', error);
  process.exitCode = 1;
});
