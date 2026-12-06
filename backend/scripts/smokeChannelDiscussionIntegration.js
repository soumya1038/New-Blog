#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_POSTS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_DISCUSSIONS_ENABLED = 'true';
process.env.CHAT_SEARCH_HMAC_SECRET =
  process.env.CHAT_SEARCH_HMAC_SECRET || 'phase4-channel-discussion-search-secret-value';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const ChannelAnalyticsDailyBucket = require('../models/ChannelAnalyticsDailyBucket');
const Channel = require('../models/Channel');
const ChannelAdministrator = require('../models/ChannelAdministrator');
const ChannelDiscussionComment = require('../models/ChannelDiscussionComment');
const ChannelDiscussionCommentRevision = require('../models/ChannelDiscussionCommentRevision');
const ChannelDiscussionLink = require('../models/ChannelDiscussionLink');
const ChannelPostDiscussionThread = require('../models/ChannelPostDiscussionThread');
const ChannelPostMetric = require('../models/ChannelPostMetric');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const Message = require('../models/Message');
const MessageRevision = require('../models/MessageRevision');
const ReadCursor = require('../models/ReadCursor');
const User = require('../models/User');
const {
  addChannelSubscriber,
  createChannel,
} = require('../services/channelFoundationService');
const {
  deleteChannelPost,
  publishChannelTextPost,
} = require('../services/channelPostService');
const {
  createChannelDiscussionComment,
  deleteChannelDiscussionComment,
  editChannelDiscussionComment,
  ensureChannelPostDiscussionThread,
  getChannelDiscussionLink,
  linkChannelDiscussionGroup,
  listChannelDiscussionComments,
  removeUserChannelDiscussionData,
  unlinkChannelDiscussionGroup,
} = require('../services/channelDiscussionService');
const {
  reconcileNormalizedGroupState,
} = require('../services/groupMembershipFoundationService');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Channel discussion integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 3 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_channel_discussion_${runId}_${index}`,
    fullName: `QA Channel Discussion ${index}`,
    password: 'integration-only-not-a-login-secret',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  let channelConversationId = null;
  let groupConversationId = null;
  let groupId = null;

  try {
    await User.collection.insertMany(users, { ordered: true });
    const channel = await createChannel({
      ownerUserId: users[0]._id,
      title: `QA Discussion Channel ${runId}`,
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
    groupId = new mongoose.Types.ObjectId();
    await Group.create({
      _id: groupId,
      name: `QA Discussion Group ${runId}`,
      description: 'Linked discussion integration group',
      createdBy: users[0]._id,
      owner: users[0]._id,
      members: users.map(user => user._id),
      admins: [users[0]._id],
      coAdmins: [],
      unreadCount: users.map(user => ({ user: user._id, count: 0 })),
    });
    await reconcileNormalizedGroupState({ groupId });
    const groupConversation = await Conversation.findOne({ legacyGroup: groupId }).lean();
    groupConversationId = groupConversation._id;

    const post = await publishChannelTextPost({
      channelKey: channel.key,
      actorUserId: users[0]._id,
      content: 'Discuss this channel post',
      clientMessageId: `channel-discussion:${runId}:post`,
    });
    const linked = await linkChannelDiscussionGroup({
      channelKey: channel.key,
      actorUserId: users[0]._id,
      groupId,
    });
    assert.equal(linked.status, 'active');
    assert.equal(String(linked.groupId), String(groupId));
    const visibleLink = await getChannelDiscussionLink({
      channelKey: channel.key,
      userId: users[1]._id,
    });
    assert.equal(visibleLink.group.name, `QA Discussion Group ${runId}`);

    const thread = await ensureChannelPostDiscussionThread({
      channelKey: channel.key,
      userId: users[1]._id,
      postNumber: 1,
    });
    const threadReplay = await ensureChannelPostDiscussionThread({
      channelKey: channel.key,
      userId: users[2]._id,
      postNumber: 1,
    });
    assert.equal(String(threadReplay.id), String(thread.id));
    assert.equal(thread.commentCount, 0);

    const first = await createChannelDiscussionComment({
      channelKey: channel.key,
      userId: users[1]._id,
      postNumber: 1,
      content: 'First linked comment',
    });
    assert.equal(first.comment.sequence, 1);
    assert.equal(first.comment.groupSequence, 1);
    const second = await createChannelDiscussionComment({
      channelKey: channel.key,
      userId: users[2]._id,
      postNumber: 1,
      content: 'Reply in linked group',
      replyTo: first.comment.id,
    });
    assert.equal(second.comment.sequence, 2);
    assert.equal(second.comment.groupSequence, 2);
    const edited = await editChannelDiscussionComment({
      channelKey: channel.key,
      userId: users[1]._id,
      postNumber: 1,
      commentId: first.comment.id,
      content: 'First linked comment edited',
      expectedVersion: 0,
    });
    assert.equal(edited.version, 1);
    await expectCode(
      () => editChannelDiscussionComment({
        channelKey: channel.key,
        userId: users[1]._id,
        postNumber: 1,
        commentId: first.comment.id,
        content: 'stale',
        expectedVersion: 0,
      }),
      'COMMENT_VERSION_CONFLICT'
    );
    const third = await createChannelDiscussionComment({
      channelKey: channel.key,
      userId: users[2]._id,
      postNumber: 1,
      content: 'Moderator deletion target',
    });
    await expectCode(
      () => deleteChannelDiscussionComment({
        channelKey: channel.key,
        userId: users[1]._id,
        postNumber: 1,
        commentId: third.comment.id,
        expectedVersion: 0,
      }),
      'PERMISSION_DENIED'
    );
    const moderated = await deleteChannelDiscussionComment({
      channelKey: channel.key,
      userId: users[0]._id,
      postNumber: 1,
      commentId: third.comment.id,
      expectedVersion: 0,
    });
    assert.equal(moderated.deleted, true);
    assert.equal(Object.prototype.hasOwnProperty.call(moderated, 'authorId'), false);

    const page = await listChannelDiscussionComments({
      channelKey: channel.key,
      userId: users[2]._id,
      postNumber: 1,
      limit: 2,
    });
    assert.deepEqual(page.comments.map(comment => comment.sequence), [3, 2]);
    assert.equal(page.pagination.hasMore, true);
    const nextPage = await listChannelDiscussionComments({
      channelKey: channel.key,
      userId: users[2]._id,
      postNumber: 1,
      beforeSequence: page.pagination.nextBeforeSequence,
      limit: 2,
    });
    assert.deepEqual(nextPage.comments.map(comment => comment.sequence), [1]);

    const unlinked = await unlinkChannelDiscussionGroup({
      channelKey: channel.key,
      actorUserId: users[0]._id,
      expectedVersion: 0,
    });
    assert.equal(unlinked.status, 'unlinked');
    assert.equal(
      (await ChannelPostDiscussionThread.findById(thread.id).lean()).status,
      'closed'
    );
    await expectCode(
      () => createChannelDiscussionComment({
        channelKey: channel.key,
        userId: users[1]._id,
        postNumber: 1,
        content: 'Closed thread comment',
      }),
      'DISCUSSION_THREAD_NOT_FOUND'
    );
    const relinked = await linkChannelDiscussionGroup({
      channelKey: channel.key,
      actorUserId: users[0]._id,
      groupId,
      expectedPreviousVersion: 1,
    });
    assert.equal(relinked.status, 'active');
    assert.equal(relinked.version, 2);
    assert.equal(
      (await ChannelPostDiscussionThread.findById(thread.id).lean()).status,
      'open'
    );
    const fourth = await createChannelDiscussionComment({
      channelKey: channel.key,
      userId: users[1]._id,
      postNumber: 1,
      content: 'Comment after safe re-link',
    });
    assert.equal(fourth.comment.sequence, 4);
    assert.equal(fourth.comment.groupSequence, 4);

    const accountCleanup = await removeUserChannelDiscussionData({
      userId: users[1]._id,
    });
    assert.equal(accountCleanup.commentsRedacted, 2);
    const redactedComments = await ChannelDiscussionComment.find({
      _id: { $in: [first.comment.id, fourth.comment.id] },
    }).lean();
    assert.ok(redactedComments.every(comment => comment.deleted));
    const deletedPost = await deleteChannelPost({
      channelKey: channel.key,
      actorUserId: users[0]._id,
      postNumber: 1,
      expectedVersion: 0,
    });
    assert.equal(deletedPost.deleted, true);
    const finalThread = await ChannelPostDiscussionThread.findById(thread.id).lean();
    assert.equal(finalThread.status, 'closed');
    assert.equal(finalThread.commentCount, 4);
    assert.equal((await Conversation.findById(groupConversationId).lean()).lastSequence, 4);
    assert.equal(
      await ChannelDiscussionCommentRevision.countDocuments({ thread: thread.id }),
      4
    );
    const outbox = await ChatOutboxEvent.find({
      conversation: groupConversationId,
      eventType: { $regex: '^channel\\.discussion_comment_' },
    }).select('+payload').lean();
    assert.equal(outbox.length, 8);
    assert.ok(outbox.every(event => (
      event.audienceType === 'active_conversation_members'
      && !Object.prototype.hasOwnProperty.call(event.payload, 'memberIds')
    )));
    assert.ok(outbox.filter(event => event.payload.deleted).every(event => (
      !Object.prototype.hasOwnProperty.call(event.payload, 'authorId')
    )));

    console.log('channel/group dual authorization, stable thread identity, ordered comments, reply/edit/moderation, unlink/relink, account redaction, and post-delete closure integration smoke ok');
  } finally {
    const conversationIds = [channelConversationId, groupConversationId].filter(Boolean);
    if (conversationIds.length) {
      const discussionThreadIds = await ChannelPostDiscussionThread.find({
        $or: [
          { channelConversation: { $in: conversationIds } },
          { groupConversation: { $in: conversationIds } },
        ],
      }).distinct('_id');
      if (discussionThreadIds.length) {
        await ChannelDiscussionCommentRevision.deleteMany({
          thread: { $in: discussionThreadIds },
        });
      }
      await ChannelDiscussionComment.deleteMany({
        groupConversation: { $in: conversationIds },
      });
      await ChannelPostDiscussionThread.deleteMany({
        $or: [
          { channelConversation: { $in: conversationIds } },
          { groupConversation: { $in: conversationIds } },
        ],
      });
      await ChannelDiscussionLink.deleteMany({
        $or: [
          { channelConversation: { $in: conversationIds } },
          { groupConversation: { $in: conversationIds } },
        ],
      });
      await ChannelPostMetric.deleteMany({ conversation: { $in: conversationIds } });
      await ChatMessageSearchIndex.deleteMany({ conversation: { $in: conversationIds } });
      await ChatOutboxEvent.deleteMany({ conversation: { $in: conversationIds } });
      await MessageRevision.deleteMany({ conversation: { $in: conversationIds } });
      await Message.deleteMany({ conversation: { $in: conversationIds } });
      await ReadCursor.deleteMany({ conversation: { $in: conversationIds } });
      await ChannelAnalyticsDailyBucket.deleteMany({
        conversation: { $in: conversationIds },
      });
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
  console.error('[channel-discussion-integration] Failed:', error);
  process.exitCode = 1;
});
