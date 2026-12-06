#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_POSTS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_ENGAGEMENT_ENABLED = 'true';
process.env.CHAT_SEARCH_HMAC_SECRET =
  process.env.CHAT_SEARCH_HMAC_SECRET || 'phase4-channel-engagement-search-secret-value';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const ChannelAnalyticsDailyBucket = require('../models/ChannelAnalyticsDailyBucket');
const Channel = require('../models/Channel');
const ChannelAdministrator = require('../models/ChannelAdministrator');
const ChannelPostMetric = require('../models/ChannelPostMetric');
const ChannelPostReactionAggregate = require('../models/ChannelPostReactionAggregate');
const ChannelPostView = require('../models/ChannelPostView');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const MessageReaction = require('../models/MessageReaction');
const User = require('../models/User');
const {
  addChannelSubscriber,
  createChannel,
} = require('../services/channelFoundationService');
const { publishChannelTextPost } = require('../services/channelPostService');
const {
  deleteChannelPostReaction,
  getChannelPostEngagement,
  putChannelPostReaction,
  recordChannelPostView,
} = require('../services/channelEngagementService');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Channel engagement integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 3 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_channel_engagement_${runId}_${index}`,
    fullName: `QA Channel Engagement ${index}`,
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
      title: `QA Engagement Channel ${runId}`,
    });
    conversationId = created.conversationId;
    channelId = created.id;
    await addChannelSubscriber({
      channelKey: created.key,
      actorUserId: users[0]._id,
      targetUserId: users[1]._id,
    });
    const published = await publishChannelTextPost({
      channelKey: created.key,
      actorUserId: users[0]._id,
      content: 'Channel engagement post',
      clientMessageId: `channel-engagement:${runId}:1`,
    });
    const messageId = published.post.id;

    const firstView = await recordChannelPostView({
      channelKey: created.key,
      userId: users[1]._id,
      postNumber: 1,
      source: 'channel',
    });
    assert.equal(firstView.recorded, true);
    assert.equal(firstView.engagement.authenticatedViewCount, 1);
    const duplicateView = await recordChannelPostView({
      channelKey: created.key,
      userId: users[1]._id,
      postNumber: 1,
      source: 'shared_link',
    });
    assert.equal(duplicateView.recorded, false);
    assert.equal(duplicateView.engagement.authenticatedViewCount, 1);
    await recordChannelPostView({
      channelKey: created.key,
      userId: users[0]._id,
      postNumber: 1,
      source: 'search',
    });
    assert.equal(
      (await getChannelPostEngagement({
        channelKey: created.key,
        userId: users[1]._id,
        postNumber: 1,
      })).authenticatedViewCount,
      2
    );
    await expectCode(
      () => recordChannelPostView({
        channelKey: created.key,
        userId: users[2]._id,
        postNumber: 1,
      }),
      'CHANNEL_SUBSCRIPTION_REQUIRED'
    );
    await expectCode(
      () => recordChannelPostView({
        channelKey: created.key,
        userId: users[1]._id,
        postNumber: 1,
        source: 'tracking-pixel',
      }),
      'INVALID_VIEW_SOURCE'
    );

    const firstReaction = await putChannelPostReaction({
      channelKey: created.key,
      userId: users[1]._id,
      postNumber: 1,
      emoji: '👍',
    });
    assert.equal(firstReaction.changed, true);
    assert.equal(firstReaction.engagement.reactionCount, 1);
    const duplicateReaction = await putChannelPostReaction({
      channelKey: created.key,
      userId: users[1]._id,
      postNumber: 1,
      emoji: '👍',
    });
    assert.equal(duplicateReaction.changed, false);
    await putChannelPostReaction({
      channelKey: created.key,
      userId: users[0]._id,
      postNumber: 1,
      emoji: '❤️',
    });
    const changedReaction = await putChannelPostReaction({
      channelKey: created.key,
      userId: users[1]._id,
      postNumber: 1,
      emoji: '❤️',
    });
    assert.equal(changedReaction.engagement.reactionCount, 2);
    assert.deepEqual(changedReaction.engagement.reactions, [
      { emoji: '❤️', count: 2 },
    ]);
    const removed = await deleteChannelPostReaction({
      channelKey: created.key,
      userId: users[0]._id,
      postNumber: 1,
    });
    assert.equal(removed.changed, true);
    assert.equal(removed.engagement.reactionCount, 1);
    const missingRemove = await deleteChannelPostReaction({
      channelKey: created.key,
      userId: users[0]._id,
      postNumber: 1,
    });
    assert.equal(missingRemove.changed, false);
    const finalEngagement = await getChannelPostEngagement({
      channelKey: created.key,
      userId: users[1]._id,
      postNumber: 1,
    });
    assert.equal(finalEngagement.reactionCount, 1);
    assert.deepEqual(finalEngagement.reactions, [{ emoji: '❤️', count: 1 }]);
    assert.deepEqual(finalEngagement.ownReaction, { emoji: '❤️', version: 2 });

    assert.equal(await ChannelPostView.countDocuments({ message: messageId }), 2);
    assert.equal(
      await ChannelPostView.countDocuments({
        message: messageId,
        retentionReviewAt: { $gt: new Date() },
      }),
      2
    );
    assert.equal(await MessageReaction.countDocuments({ message: messageId }), 1);
    assert.equal(
      await ChannelPostReactionAggregate.countDocuments({
        message: messageId,
        count: { $gt: 0 },
      }),
      1
    );
    const metric = await ChannelPostMetric.findOne({ message: messageId }).lean();
    assert.equal(metric.authenticatedViewCount, 2);
    assert.equal(metric.reactionCount, 1);
    assert.equal((await Message.findById(messageId).lean()).reactions.length, 0);
    const reactionOutbox = await ChatOutboxEvent.find({
      conversation: conversationId,
      eventType: 'message.reaction_updated',
    }).select('+payload').lean();
    assert.equal(reactionOutbox.length, 4);
    assert.ok(reactionOutbox.every(event => (
      event.audienceType === 'active_conversation_members'
      && !Object.prototype.hasOwnProperty.call(event.payload, 'actorUserId')
      && !Object.prototype.hasOwnProperty.call(event.payload, 'memberIds')
    )));

    console.log('channel unique authenticated views, aggregate-only reactions, privacy, idempotency, and shared sync integration smoke ok');
  } finally {
    if (conversationId) {
      await ChannelPostView.deleteMany({ conversation: conversationId });
      await ChannelPostReactionAggregate.deleteMany({ conversation: conversationId });
      await ChannelPostMetric.deleteMany({ conversation: conversationId });
      await MessageReaction.deleteMany({ conversation: conversationId });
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
  console.error('[channel-engagement-integration] Failed:', error);
  process.exitCode = 1;
});
