#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE2_RICH_MESSAGES_ENABLED = 'true';
process.env.CHAT_PHASE2_MEDIA_PIPELINE_ENABLED = 'true';
process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_POSTS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_ENGAGEMENT_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_RICH_POSTS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_ACCESS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_DISCUSSIONS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_ANALYTICS_ENABLED = 'true';
process.env.CHAT_SEARCH_HMAC_SECRET =
  process.env.CHAT_SEARCH_HMAC_SECRET || 'phase4-channel-analytics-search-secret-value';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const Channel = require('../models/Channel');
const ChannelAdministrator = require('../models/ChannelAdministrator');
const ChannelAnalyticsDailyBucket = require('../models/ChannelAnalyticsDailyBucket');
const ChannelDiscussionComment = require('../models/ChannelDiscussionComment');
const ChannelDiscussionCommentRevision = require('../models/ChannelDiscussionCommentRevision');
const ChannelDiscussionLink = require('../models/ChannelDiscussionLink');
const ChannelPollOptionAggregate = require('../models/ChannelPollOptionAggregate');
const ChannelPostDiscussionThread = require('../models/ChannelPostDiscussionThread');
const ChannelPostForward = require('../models/ChannelPostForward');
const ChannelPostMetric = require('../models/ChannelPostMetric');
const ChannelPostReactionAggregate = require('../models/ChannelPostReactionAggregate');
const ChannelPostView = require('../models/ChannelPostView');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const Message = require('../models/Message');
const MessagePollVote = require('../models/MessagePollVote');
const MessageReaction = require('../models/MessageReaction');
const MessageRevision = require('../models/MessageRevision');
const ReadCursor = require('../models/ReadCursor');
const User = require('../models/User');
const {
  addChannelSubscriber,
  createChannel,
  leaveChannel,
} = require('../services/channelFoundationService');
const {
  getChannelAnalytics,
} = require('../services/channelAnalyticsService');
const {
  deleteChannelPostReaction,
  putChannelPostReaction,
  recordChannelPostView,
  removeUserChannelEngagement,
} = require('../services/channelEngagementService');
const {
  createChannelDiscussionComment,
  deleteChannelDiscussionComment,
  editChannelDiscussionComment,
  ensureChannelPostDiscussionThread,
  linkChannelDiscussionGroup,
} = require('../services/channelDiscussionService');
const {
  publishChannelTextPost,
} = require('../services/channelPostService');
const {
  publishChannelPollPost,
  recordChannelPostForward,
  removeUserChannelRichPostData,
  voteChannelPoll,
} = require('../services/channelRichPostService');
const {
  reconcileNormalizedGroupState,
} = require('../services/groupMembershipFoundationService');
const {
  sendDirectTextCommand,
} = require('../services/orderedMessageCommandService');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Channel analytics integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 3 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_channel_analytics_${runId}_${index}`,
    fullName: `QA Channel Analytics ${index}`,
    password: 'integration-only-not-a-login-secret',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  let channelConversationId = null;
  let directConversationId = null;
  let groupConversationId = null;
  let groupId = null;

  try {
    await User.collection.insertMany(users, { ordered: true });
    const channel = await createChannel({
      ownerUserId: users[0]._id,
      title: `QA Analytics Channel ${runId}`,
    });
    channelConversationId = channel.conversationId;
    await addChannelSubscriber({
      channelKey: channel.key,
      actorUserId: users[0]._id,
      targetUserId: users[1]._id,
    });
    await addChannelSubscriber({
      channelKey: channel.key,
      actorUserId: users[0]._id,
      targetUserId: users[2]._id,
    });

    const textPost = await publishChannelTextPost({
      channelKey: channel.key,
      actorUserId: users[0]._id,
      content: 'Analytics source post',
      clientMessageId: `channel-analytics:${runId}:text`,
    });
    const poll = await publishChannelPollPost({
      channelKey: channel.key,
      actorUserId: users[0]._id,
      payload: {
        question: 'Choose one',
        options: ['First', 'Second'],
        quiz: false,
        anonymous: true,
      },
      clientMessageId: `channel-analytics:${runId}:poll`,
    });
    await recordChannelPostView({
      channelKey: channel.key,
      userId: users[1]._id,
      postNumber: 1,
      source: 'channel',
    });
    await recordChannelPostView({
      channelKey: channel.key,
      userId: users[2]._id,
      postNumber: 1,
      source: 'search',
    });
    await putChannelPostReaction({
      channelKey: channel.key,
      userId: users[1]._id,
      postNumber: 1,
      emoji: '👍',
    });
    await putChannelPostReaction({
      channelKey: channel.key,
      userId: users[1]._id,
      postNumber: 1,
      emoji: '❤️',
    });
    await putChannelPostReaction({
      channelKey: channel.key,
      userId: users[2]._id,
      postNumber: 1,
      emoji: '👍',
    });
    await deleteChannelPostReaction({
      channelKey: channel.key,
      userId: users[2]._id,
      postNumber: 1,
    });
    await voteChannelPoll({
      channelKey: channel.key,
      userId: users[1]._id,
      postNumber: 2,
      optionIndexes: [0],
    });
    await voteChannelPoll({
      channelKey: channel.key,
      userId: users[1]._id,
      postNumber: 2,
      optionIndexes: [1],
    });

    const destination = await sendDirectTextCommand({
      senderId: users[1]._id,
      receiverId: users[2]._id,
      content: 'Analytics source post',
      clientMessageId: `channel-analytics:${runId}:forward`,
      forwardedFrom: textPost.post.id,
      forwardedFromSender: users[0]._id,
      forwardChainDepth: 1,
    });
    directConversationId = destination.message.conversation;
    await recordChannelPostForward({
      sourceMessageId: textPost.post.id,
      destinationMessageId: destination.message._id,
      userId: users[1]._id,
    });

    groupId = new mongoose.Types.ObjectId();
    await Group.create({
      _id: groupId,
      name: `QA Analytics Group ${runId}`,
      description: 'Analytics discussion group',
      createdBy: users[0]._id,
      owner: users[0]._id,
      members: users.map(user => user._id),
      admins: [users[0]._id],
      coAdmins: [],
      unreadCount: users.map(user => ({ user: user._id, count: 0 })),
    });
    await reconcileNormalizedGroupState({ groupId });
    groupConversationId = (await Conversation.findOne({ legacyGroup: groupId }).lean())._id;
    await linkChannelDiscussionGroup({
      channelKey: channel.key,
      actorUserId: users[0]._id,
      groupId,
    });
    await ensureChannelPostDiscussionThread({
      channelKey: channel.key,
      userId: users[1]._id,
      postNumber: 1,
    });
    const comment = await createChannelDiscussionComment({
      channelKey: channel.key,
      userId: users[1]._id,
      postNumber: 1,
      content: 'Analytics comment',
    });
    const editedComment = await editChannelDiscussionComment({
      channelKey: channel.key,
      userId: users[1]._id,
      postNumber: 1,
      commentId: comment.comment.id,
      content: 'Analytics comment edited',
      expectedVersion: 0,
    });
    await deleteChannelDiscussionComment({
      channelKey: channel.key,
      userId: users[1]._id,
      postNumber: 1,
      commentId: comment.comment.id,
      expectedVersion: editedComment.version,
    });

    await expectCode(
      () => getChannelAnalytics({
        channelKey: channel.key,
        actorUserId: users[2]._id,
      }),
      'CHANNEL_ADMIN_REQUIRED'
    );
    await leaveChannel({
      channelKey: channel.key,
      userId: users[2]._id,
    });
    await removeUserChannelEngagement({ userId: users[1]._id });
    const richCleanup = await removeUserChannelRichPostData({
      userId: users[1]._id,
    });
    assert.deepEqual(richCleanup, {
      pollVotesDeleted: 1,
      forwardReceiptsDeleted: 1,
    });

    const analytics = await getChannelAnalytics({
      channelKey: channel.key,
      actorUserId: users[0]._id,
    });
    assert.deepEqual(analytics.current, {
      subscribers: 2,
      posts: 2,
      authenticatedViews: 2,
      reactions: 0,
      forwards: 1,
      pollVoters: 1,
    });
    assert.deepEqual(analytics.privacyRedactions, {
      authenticatedViews: 1,
      forwards: 1,
      pollVoters: 1,
    });
    assert.equal(analytics.timeline.length, 1);
    const day = analytics.timeline[0];
    assert.equal(day.subscriberJoins, 3);
    assert.equal(day.subscriberLeaves, 1);
    assert.equal(day.subscriberNet, 2);
    assert.equal(day.postsPublished, 2);
    assert.equal(day.authenticatedViews, 2);
    assert.deepEqual(day.viewSources, {
      channel: 1,
      search: 1,
      sharedLink: 0,
      discussion: 0,
    });
    assert.deepEqual(day.reactions, {
      added: 2,
      removed: 2,
      changed: 1,
      net: 0,
    });
    assert.equal(day.forwardsRecorded, 1);
    assert.equal(day.pollVotersAdded, 1);
    assert.equal(day.pollVotesChanged, 1);
    assert.deepEqual(day.discussionComments, {
      created: 1,
      edited: 1,
      deleted: 1,
    });
    assert.ok(analytics.topPosts.some(row => row.postNumber === 1));
    assert.equal(
      (await ChannelPostMetric.findOne({ message: textPost.post.id }).lean())
        .redactedAuthenticatedViewCount,
      1
    );
    assert.equal(
      await ChannelAnalyticsDailyBucket.countDocuments({
        channel: channel.id,
        retentionReviewAt: { $gt: new Date() },
      }),
      1
    );
    await expectCode(
      () => getChannelAnalytics({
        channelKey: channel.key,
        actorUserId: users[0]._id,
        from: '2026-07-27',
        to: '2026-07-26',
      }),
      'INVALID_ANALYTICS_RANGE'
    );

    console.log('channel UTC daily analytics, exact transactional counters, permission gate, metric definitions, and privacy-redaction math integration smoke ok');
  } finally {
    const conversationIds = [
      channelConversationId,
      directConversationId,
      groupConversationId,
    ].filter(Boolean);
    if (conversationIds.length) {
      const threadIds = await ChannelPostDiscussionThread.find({
        $or: [
          { channelConversation: { $in: conversationIds } },
          { groupConversation: { $in: conversationIds } },
        ],
      }).distinct('_id');
      if (threadIds.length) {
        await ChannelDiscussionCommentRevision.deleteMany({ thread: { $in: threadIds } });
        await ChannelDiscussionComment.deleteMany({ thread: { $in: threadIds } });
      }
      const messages = await Message.find({
        conversation: { $in: conversationIds },
      }).select('_id').lean();
      const messageIds = messages.map(message => message._id);
      await ChannelDiscussionLink.deleteMany({
        $or: [
          { channelConversation: { $in: conversationIds } },
          { groupConversation: { $in: conversationIds } },
        ],
      });
      await ChannelPostDiscussionThread.deleteMany({ _id: { $in: threadIds } });
      await ChannelPostForward.deleteMany({
        $or: [
          { sourceMessage: { $in: messageIds } },
          { destinationMessage: { $in: messageIds } },
        ],
      });
      await ChannelPollOptionAggregate.deleteMany({ message: { $in: messageIds } });
      await MessagePollVote.deleteMany({ message: { $in: messageIds } });
      await ChannelPostView.deleteMany({ conversation: { $in: conversationIds } });
      await ChannelPostReactionAggregate.deleteMany({
        conversation: { $in: conversationIds },
      });
      await MessageReaction.deleteMany({ conversation: { $in: conversationIds } });
      await ChannelPostMetric.deleteMany({ conversation: { $in: conversationIds } });
      await ChannelAnalyticsDailyBucket.deleteMany({
        conversation: { $in: conversationIds },
      });
      await ChatMessageSearchIndex.deleteMany({ conversation: { $in: conversationIds } });
      await ChatOutboxEvent.deleteMany({ conversation: { $in: conversationIds } });
      await MessageRevision.deleteMany({ conversation: { $in: conversationIds } });
      await Message.deleteMany({ conversation: { $in: conversationIds } });
      await ReadCursor.deleteMany({ conversation: { $in: conversationIds } });
      await ChannelAdministrator.deleteMany({ conversation: { $in: conversationIds } });
      await ConversationMember.deleteMany({ conversation: { $in: conversationIds } });
      await Channel.deleteMany({ conversation: { $in: conversationIds } });
      await Conversation.deleteMany({ _id: { $in: conversationIds } });
    }
    if (groupId) await Group.deleteOne({ _id: groupId });
    await User.deleteMany({ _id: { $in: users.map(user => user._id) } });
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[channel-analytics-integration] Failed:', error);
  process.exitCode = 1;
});
