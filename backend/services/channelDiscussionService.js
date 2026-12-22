const crypto = require('crypto');
const mongoose = require('mongoose');
const ChannelDiscussionComment = require('../models/ChannelDiscussionComment');
const ChannelDiscussionCommentRevision = require('../models/ChannelDiscussionCommentRevision');
const ChannelDiscussionLink = require('../models/ChannelDiscussionLink');
const ChannelPostDiscussionThread = require('../models/ChannelPostDiscussionThread');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Group = require('../models/Group');
const Message = require('../models/Message');
const { encrypt, decrypt } = require('../utils/encryption');
const { isChatPhase4FeatureEnabled } = require('../utils/chatFeatureFlags');
const { validateTextMessageContent } = require('../utils/messageValidation');
const {
  allocateConversationSequence,
} = require('./conversationFoundationService');
const {
  assertChannelPermission,
  getChannelContext,
  normalizeChannelKey,
  runChannelTransaction,
} = require('./channelFoundationService');
const { normalizePostNumber } = require('./channelPostService');
const {
  getNormalizedGroupActor,
} = require('./groupMembershipFoundationService');
const {
  assertMembershipPermission,
  requireGroupPermission,
} = require('./groupModerationService');
const {
  incrementChannelAnalytics,
} = require('./channelAnalyticsCounterService');

const discussionError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const requireFeature = () => {
  if (!isChatPhase4FeatureEnabled('channelDiscussions')) {
    throw discussionError(404, 'Channel discussions are not enabled', 'FEATURE_DISABLED');
  }
};
const maxComments = () => Math.max(
  1,
  Math.min(
    50000000,
    Number(process.env.CHAT_CHANNEL_DISCUSSION_MAX_COMMENTS) || 10000000
  )
);
const safeLimit = value => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return 50;
  return Math.min(100, parsed);
};
const normalizeExpectedVersion = value => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw discussionError(400, 'A non-negative expected version is required', 'INVALID_VERSION');
  }
  return parsed;
};
const normalizeBeforeSequence = value => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw discussionError(400, 'Invalid comment cursor', 'INVALID_CURSOR');
  }
  return parsed;
};
const serializeLink = ({ link, group }) => ({
  id: link._id,
  channelId: link.channel,
  groupId: link.group,
  groupConversationId: link.groupConversation,
  group: {
    name: group?.name || '',
    description: group?.description || '',
    icon: group?.icon || null,
  },
  status: link.status,
  linkedAt: link.linkedAt,
  unlinkedAt: link.unlinkedAt,
  version: link.version,
});
const serializeThread = thread => ({
  id: thread._id,
  key: thread.key,
  channelId: thread.channel,
  postNumber: thread.postNumber,
  groupId: thread.group,
  groupConversationId: thread.groupConversation,
  status: thread.status,
  commentCount: thread.commentCount,
  lastCommentAt: thread.lastCommentAt,
  version: thread.version,
  createdAt: thread.createdAt,
});
const serializeComment = comment => ({
  id: comment._id,
  threadId: comment.thread,
  sequence: comment.threadSequence,
  groupSequence: comment.groupSequence,
  ...(comment.deleted
    ? { content: '', deleted: true }
    : {
      content: comment.encryptedContent
        ? decrypt(comment.encryptedContent)
        : '',
      deleted: false,
      authorId: comment.author,
    }),
  replyTo: comment.replyTo,
  version: comment.version,
  editedAt: comment.editedAt,
  createdAt: comment.createdAt,
  updatedAt: comment.updatedAt,
});

const requireAccessibleSourcePost = async ({
  context,
  postNumber,
  session = null,
}) => {
  const safePostNumber = normalizePostNumber(postNumber);
  const historyStart = Math.max(
    1,
    Number(context.membership.historyStartSequence) || 1
  );
  if (safePostNumber < historyStart) {
    throw discussionError(404, 'Channel post not found', 'CHANNEL_POST_NOT_FOUND');
  }
  const message = await Message.findOne({
    channel: context.channel._id,
    conversation: context.conversation._id,
    channelPostNumber: safePostNumber,
    deletedForEveryone: { $ne: true },
  }).session(session);
  if (!message) {
    throw discussionError(404, 'Channel post not found', 'CHANNEL_POST_NOT_FOUND');
  }
  return message;
};
const loadActiveLink = async ({ context, session = null }) => {
  const link = await ChannelDiscussionLink.findOne({
    channel: context.channel._id,
    channelConversation: context.conversation._id,
    status: 'active',
  }).session(session);
  if (!link) {
    throw discussionError(
      409,
      'This channel has no active discussion group',
      'CHANNEL_DISCUSSION_NOT_LINKED'
    );
  }
  return link;
};
const loadGroup = async ({ link, session = null }) => {
  const group = await Group.findById(link.group)
    .select('name description icon owner')
    .session(session);
  if (!group) {
    throw discussionError(409, 'Linked discussion group is unavailable', 'DISCUSSION_GROUP_MISSING');
  }
  return group;
};
const createDiscussionOutbox = async ({
  link,
  thread,
  comment,
  eventType,
  session,
}) => {
  await ChatOutboxEvent.create([{
    eventId: crypto.randomUUID(),
    aggregateType: 'conversation',
    aggregateId: thread._id,
    conversation: link.groupConversation,
    conversationSequence: comment.groupSequence,
    audienceType: 'active_conversation_members',
    eventType,
    payload: {
      threadId: thread._id,
      threadKey: thread.key,
      channelId: thread.channel,
      postNumber: thread.postNumber,
      groupId: thread.group,
      commentId: comment._id,
      commentSequence: comment.threadSequence,
      groupSequence: comment.groupSequence,
      version: comment.version,
      deleted: Boolean(comment.deleted),
      ...(!comment.deleted ? { authorId: comment.author } : {}),
    },
  }], { session });
};

const linkChannelDiscussionGroup = async ({
  channelKey,
  actorUserId,
  groupId,
  expectedPreviousVersion = null,
}) => {
  requireFeature();
  if (!mongoose.isValidObjectId(groupId)) {
    throw discussionError(400, 'Invalid discussion group ID', 'INVALID_DISCUSSION_GROUP');
  }
  const safeKey = normalizeChannelKey(channelKey);
  try {
    return await runChannelTransaction(async session => {
      const context = await getChannelContext({
        channelKey: safeKey,
        userId: actorUserId,
        session,
      });
      assertChannelPermission({ context, permission: 'manageDiscussion' });
      const groupActor = await requireGroupPermission({
        groupId,
        userId: context.userId,
        permission: 'manageConversation',
        session,
      });
      const group = await Group.findById(groupId)
        .select('name description icon owner')
        .session(session);
      if (!group || !groupActor?.conversation) {
        throw discussionError(404, 'Discussion group not found', 'DISCUSSION_GROUP_NOT_FOUND');
      }
      const active = await ChannelDiscussionLink.findOne({
        $or: [
          { channel: context.channel._id, status: 'active' },
          { group: group._id, status: 'active' },
        ],
      }).session(session);
      if (active) {
        if (
          String(active.channel) === String(context.channel._id)
          && String(active.group) === String(group._id)
        ) {
          return serializeLink({ link: active, group });
        }
        throw discussionError(
          409,
          'The channel or group already has an active discussion link',
          'DISCUSSION_LINK_CONFLICT'
        );
      }
      const prior = await ChannelDiscussionLink.findOne({
        channel: context.channel._id,
        group: group._id,
        status: 'unlinked',
      }).sort({ createdAt: -1 }).session(session);
      if (prior) {
        const version = normalizeExpectedVersion(expectedPreviousVersion);
        const reactivated = await ChannelDiscussionLink.findOneAndUpdate(
          {
            _id: prior._id,
            status: 'unlinked',
            version,
          },
          {
            $set: {
              status: 'active',
              linkedBy: context.userId,
              linkedAt: new Date(),
              unlinkedBy: null,
              unlinkedAt: null,
            },
            $inc: { version: 1 },
          },
          { returnDocument: 'after', session }
        );
        if (!reactivated) {
          throw discussionError(
            409,
            'Discussion link changed; refresh and retry',
            'DISCUSSION_LINK_VERSION_CONFLICT'
          );
        }
        await ChannelPostDiscussionThread.updateMany(
          { discussionLink: prior._id, status: 'closed' },
          { $set: { status: 'open' }, $inc: { version: 1 } },
          { session }
        );
        return serializeLink({ link: reactivated, group });
      }
      const priorThread = await ChannelPostDiscussionThread.exists({
        channel: context.channel._id,
      }).session(session);
      if (priorThread) {
        throw discussionError(
          409,
          'Existing discussion history can only be re-linked to its original group',
          'DISCUSSION_HISTORY_LOCKED'
        );
      }
      const [link] = await ChannelDiscussionLink.create([{
        channel: context.channel._id,
        channelConversation: context.conversation._id,
        group: group._id,
        groupConversation: groupActor.conversation._id,
        linkedBy: context.userId,
      }], { session });
      return serializeLink({ link, group });
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw discussionError(
        409,
        'The channel or group already has an active discussion link',
        'DISCUSSION_LINK_CONFLICT'
      );
    }
    throw error;
  }
};

const getChannelDiscussionLink = async ({ channelKey, userId }) => {
  requireFeature();
  const context = await getChannelContext({ channelKey, userId });
  const link = await loadActiveLink({ context });
  const group = await loadGroup({ link });
  await getNormalizedGroupActor({
    groupId: link.group,
    userId: context.userId,
  });
  return serializeLink({ link, group });
};

const unlinkChannelDiscussionGroup = async ({
  channelKey,
  actorUserId,
  expectedVersion,
}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedVersion);
  return runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey,
      userId: actorUserId,
      session,
    });
    assertChannelPermission({ context, permission: 'manageDiscussion' });
    const link = await loadActiveLink({ context, session });
    await requireGroupPermission({
      groupId: link.group,
      userId: context.userId,
      permission: 'manageConversation',
      session,
    });
    const unlinked = await ChannelDiscussionLink.findOneAndUpdate(
      {
        _id: link._id,
        status: 'active',
        version,
      },
      {
        $set: {
          status: 'unlinked',
          unlinkedBy: context.userId,
          unlinkedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    );
    if (!unlinked) {
      throw discussionError(
        409,
        'Discussion link changed; refresh and retry',
        'DISCUSSION_LINK_VERSION_CONFLICT'
      );
    }
    await ChannelPostDiscussionThread.updateMany(
      { discussionLink: link._id, status: 'open' },
      { $set: { status: 'closed' }, $inc: { version: 1 } },
      { session }
    );
    const group = await loadGroup({ link, session });
    return serializeLink({ link: unlinked, group });
  });
};

const getOrCreateThread = async ({
  context,
  sourceMessage,
  link,
  session,
}) => {
  const existing = await ChannelPostDiscussionThread.findOne({
    sourceMessage: sourceMessage._id,
  }).session(session);
  if (existing) {
    if (
      String(existing.discussionLink) !== String(link._id)
      || String(existing.group) !== String(link.group)
    ) {
      throw discussionError(
        409,
        'Discussion thread identity is inconsistent',
        'DISCUSSION_THREAD_MISMATCH'
      );
    }
    return existing;
  }
  const [thread] = await ChannelPostDiscussionThread.create([{
    key: crypto.randomUUID(),
    channel: context.channel._id,
    channelConversation: context.conversation._id,
    sourceMessage: sourceMessage._id,
    postNumber: sourceMessage.channelPostNumber,
    discussionLink: link._id,
    group: link.group,
    groupConversation: link.groupConversation,
  }], { session });
  return thread;
};

const ensureChannelPostDiscussionThread = async ({
  channelKey,
  userId,
  postNumber,
}) => {
  requireFeature();
  const safeKey = normalizeChannelKey(channelKey);
  return runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey: safeKey,
      userId,
      session,
    });
    const sourceMessage = await requireAccessibleSourcePost({
      context,
      postNumber,
      session,
    });
    const link = await loadActiveLink({ context, session });
    await getNormalizedGroupActor({
      groupId: link.group,
      userId: context.userId,
      session,
    });
    return serializeThread(await getOrCreateThread({
      context,
      sourceMessage,
      link,
      session,
    }));
  });
};

const loadThreadAccess = async ({
  channelKey,
  userId,
  postNumber,
  session = null,
  requireOpen = false,
}) => {
  const context = await getChannelContext({
    channelKey,
    userId,
    session,
  });
  const sourceMessage = await requireAccessibleSourcePost({
    context,
    postNumber,
    session,
  });
  const thread = await ChannelPostDiscussionThread.findOne({
    channel: context.channel._id,
    sourceMessage: sourceMessage._id,
    postNumber: sourceMessage.channelPostNumber,
  }).session(session);
  if (!thread || (requireOpen && thread.status !== 'open')) {
    throw discussionError(404, 'Discussion thread not found', 'DISCUSSION_THREAD_NOT_FOUND');
  }
  const groupActor = await getNormalizedGroupActor({
    groupId: thread.group,
    userId: context.userId,
    session,
  });
  return { context, sourceMessage, thread, groupActor };
};

const createChannelDiscussionComment = async ({
  channelKey,
  userId,
  postNumber,
  content,
  replyTo = null,
}) => {
  requireFeature();
  const validation = validateTextMessageContent(content);
  if (validation.error) {
    throw discussionError(400, validation.error, 'INVALID_COMMENT');
  }
  if (replyTo && !mongoose.isValidObjectId(replyTo)) {
    throw discussionError(400, 'Invalid comment reply', 'INVALID_REPLY');
  }
  return runChannelTransaction(async session => {
    const access = await loadThreadAccess({
      channelKey,
      userId,
      postNumber,
      session,
      requireOpen: true,
    });
    assertMembershipPermission({
      membership: access.groupActor.membership,
      permission: 'sendMessages',
    });
    const link = await ChannelDiscussionLink.findOne({
      _id: access.thread.discussionLink,
      status: 'active',
    }).session(session);
    if (!link) {
      throw discussionError(
        409,
        'Discussion group is no longer linked',
        'CHANNEL_DISCUSSION_NOT_LINKED'
      );
    }
    if (replyTo) {
      const parent = await ChannelDiscussionComment.exists({
        _id: replyTo,
        thread: access.thread._id,
        deleted: { $ne: true },
      }).session(session);
      if (!parent) {
        throw discussionError(404, 'Reply comment not found', 'COMMENT_NOT_FOUND');
      }
    }
    const now = new Date();
    const thread = await ChannelPostDiscussionThread.findOneAndUpdate(
      {
        _id: access.thread._id,
        status: 'open',
        commentCount: { $lt: maxComments() },
      },
      {
        $inc: { commentCount: 1, version: 1 },
        $set: { lastCommentAt: now },
      },
      { returnDocument: 'after', session }
    );
    if (!thread) {
      throw discussionError(409, 'Discussion comment limit reached', 'DISCUSSION_COMMENT_LIMIT');
    }
    const groupSequence = await allocateConversationSequence({
      conversationId: access.thread.groupConversation,
      session,
    });
    const [comment] = await ChannelDiscussionComment.create([{
      thread: thread._id,
      threadSequence: thread.commentCount,
      groupSequence,
      group: thread.group,
      groupConversation: thread.groupConversation,
      author: access.context.userId,
      encryptedContent: encrypt(validation.value),
      replyTo,
      createdAt: now,
      updatedAt: now,
    }], { session });
    await createDiscussionOutbox({
      link,
      thread,
      comment,
      eventType: 'channel.discussion_comment_created',
      session,
    });
    await incrementChannelAnalytics({
      channelId: thread.channel,
      conversationId: thread.channelConversation,
      at: comment.createdAt,
      increments: { discussionCommentsCreated: 1 },
      session,
    });
    return {
      thread: serializeThread(thread),
      comment: serializeComment(comment),
    };
  });
};

const listChannelDiscussionComments = async ({
  channelKey,
  userId,
  postNumber,
  beforeSequence = null,
  limit = 50,
}) => {
  requireFeature();
  const access = await loadThreadAccess({
    channelKey,
    userId,
    postNumber,
  });
  const before = normalizeBeforeSequence(beforeSequence);
  const pageLimit = safeLimit(limit);
  const historyStart = Math.max(
    1,
    Number(access.groupActor.membership.historyStartSequence) || 1
  );
  const rows = await ChannelDiscussionComment.find({
    thread: access.thread._id,
    groupSequence: { $gte: historyStart },
    ...(before ? { threadSequence: { $lt: before } } : {}),
  })
    .select('+encryptedContent')
    .sort({ threadSequence: -1, _id: -1 })
    .limit(pageLimit + 1)
    .lean();
  const hasMore = rows.length > pageLimit;
  const page = rows.slice(0, pageLimit);
  return {
    thread: serializeThread(access.thread),
    comments: page.map(serializeComment),
    pagination: {
      limit: pageLimit,
      hasMore,
      nextBeforeSequence: hasMore
        ? page[page.length - 1].threadSequence
        : null,
    },
  };
};

const editChannelDiscussionComment = async ({
  channelKey,
  userId,
  postNumber,
  commentId,
  content,
  expectedVersion,
}) => {
  requireFeature();
  if (!mongoose.isValidObjectId(commentId)) {
    throw discussionError(400, 'Invalid comment ID', 'INVALID_COMMENT');
  }
  const version = normalizeExpectedVersion(expectedVersion);
  const validation = validateTextMessageContent(content);
  if (validation.error) {
    throw discussionError(400, validation.error, 'INVALID_COMMENT');
  }
  return runChannelTransaction(async session => {
    const access = await loadThreadAccess({
      channelKey,
      userId,
      postNumber,
      session,
    });
    const existing = await ChannelDiscussionComment.findOne({
      _id: commentId,
      thread: access.thread._id,
      author: access.context.userId,
      deleted: { $ne: true },
    }).select('+encryptedContent').session(session);
    if (!existing) {
      throw discussionError(404, 'Editable comment not found', 'COMMENT_NOT_FOUND');
    }
    const updated = await ChannelDiscussionComment.findOneAndUpdate(
      {
        _id: existing._id,
        author: access.context.userId,
        deleted: { $ne: true },
        version,
      },
      {
        $set: {
          encryptedContent: encrypt(validation.value),
          editedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    ).select('+encryptedContent');
    if (!updated) {
      throw discussionError(
        409,
        'Comment changed on another device',
        'COMMENT_VERSION_CONFLICT'
      );
    }
    await ChannelDiscussionCommentRevision.create([{
      thread: access.thread._id,
      comment: existing._id,
      version: updated.version,
      previousEncryptedContent: existing.encryptedContent,
      editedBy: access.context.userId,
      reason: 'author_edit',
    }], { session });
    const link = await ChannelDiscussionLink.findById(access.thread.discussionLink)
      .session(session);
    await createDiscussionOutbox({
      link,
      thread: access.thread,
      comment: updated,
      eventType: 'channel.discussion_comment_updated',
      session,
    });
    await incrementChannelAnalytics({
      channelId: access.thread.channel,
      conversationId: access.thread.channelConversation,
      at: updated.editedAt,
      increments: { discussionCommentsEdited: 1 },
      session,
    });
    return serializeComment(updated);
  });
};

const deleteChannelDiscussionComment = async ({
  channelKey,
  userId,
  postNumber,
  commentId,
  expectedVersion,
}) => {
  requireFeature();
  if (!mongoose.isValidObjectId(commentId)) {
    throw discussionError(400, 'Invalid comment ID', 'INVALID_COMMENT');
  }
  const version = normalizeExpectedVersion(expectedVersion);
  return runChannelTransaction(async session => {
    const access = await loadThreadAccess({
      channelKey,
      userId,
      postNumber,
      session,
    });
    const existing = await ChannelDiscussionComment.findOne({
      _id: commentId,
      thread: access.thread._id,
      deleted: { $ne: true },
    }).select('+encryptedContent').session(session);
    if (!existing) {
      throw discussionError(404, 'Comment not found', 'COMMENT_NOT_FOUND');
    }
    const ownComment = String(existing.author) === String(access.context.userId);
    if (!ownComment) {
      assertMembershipPermission({
        membership: access.groupActor.membership,
        permission: 'manageMessages',
      });
    }
    const updated = await ChannelDiscussionComment.findOneAndUpdate(
      {
        _id: existing._id,
        deleted: { $ne: true },
        version,
      },
      {
        $set: {
          encryptedContent: encrypt('[deleted]'),
          deleted: true,
          deletedAt: new Date(),
          deletedBy: access.context.userId,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    ).select('+encryptedContent');
    if (!updated) {
      throw discussionError(
        409,
        'Comment changed on another device',
        'COMMENT_VERSION_CONFLICT'
      );
    }
    await ChannelDiscussionCommentRevision.create([{
      thread: access.thread._id,
      comment: existing._id,
      version: updated.version,
      previousEncryptedContent: existing.encryptedContent,
      editedBy: access.context.userId,
      reason: ownComment ? 'author_delete' : 'moderation',
    }], { session });
    const link = await ChannelDiscussionLink.findById(access.thread.discussionLink)
      .session(session);
    await createDiscussionOutbox({
      link,
      thread: access.thread,
      comment: updated,
      eventType: 'channel.discussion_comment_deleted',
      session,
    });
    await incrementChannelAnalytics({
      channelId: access.thread.channel,
      conversationId: access.thread.channelConversation,
      at: updated.deletedAt,
      increments: { discussionCommentsDeleted: 1 },
      session,
    });
    return serializeComment(updated);
  });
};

const removeUserChannelDiscussionData = async ({ userId }) => {
  const batchSize = Math.max(
    10,
    Math.min(500, Number(process.env.ACCOUNT_CLEANUP_CHUNK_SIZE) || 200)
  );
  let commentsRedacted = 0;
  while (true) {
    const comments = await ChannelDiscussionComment.find({
      author: userId,
      deleted: { $ne: true },
    }).select('+encryptedContent').sort({ _id: 1 }).limit(batchSize);
    if (!comments.length) break;
    await runChannelTransaction(async session => {
      for (const comment of comments) {
        const updated = await ChannelDiscussionComment.findOneAndUpdate(
          {
            _id: comment._id,
            author: userId,
            deleted: { $ne: true },
            version: comment.version,
          },
          {
            $set: {
              encryptedContent: encrypt('[deleted account]'),
              deleted: true,
              deletedAt: new Date(),
              deletedBy: null,
            },
            $inc: { version: 1 },
          },
          { returnDocument: 'after', session }
        ).select('+encryptedContent');
        if (!updated) {
          throw discussionError(
            409,
            'Discussion comment changed during account cleanup',
            'COMMENT_VERSION_CONFLICT'
          );
        }
        await ChannelDiscussionCommentRevision.create([{
          thread: updated.thread,
          comment: updated._id,
          version: updated.version,
          previousEncryptedContent: comment.encryptedContent,
          editedBy: null,
          reason: 'account_deletion',
        }], { session });
        const thread = await ChannelPostDiscussionThread.findById(updated.thread)
          .session(session);
        const link = thread
          ? await ChannelDiscussionLink.findById(thread.discussionLink).session(session)
          : null;
        if (thread && link) {
          await createDiscussionOutbox({
            link,
            thread,
            comment: updated,
            eventType: 'channel.discussion_comment_deleted',
            session,
          });
          await incrementChannelAnalytics({
            channelId: thread.channel,
            conversationId: thread.channelConversation,
            at: updated.deletedAt,
            increments: { discussionCommentsDeleted: 1 },
            session,
          });
        }
        commentsRedacted += 1;
      }
    });
  }
  await Promise.all([
    ChannelDiscussionComment.updateMany(
      { deletedBy: userId },
      { $unset: { deletedBy: '' } }
    ),
    ChannelDiscussionCommentRevision.updateMany(
      { editedBy: userId },
      { $unset: { editedBy: '' } }
    ),
    ChannelDiscussionLink.updateMany(
      { linkedBy: userId },
      { $unset: { linkedBy: '' } }
    ),
    ChannelDiscussionLink.updateMany(
      { unlinkedBy: userId },
      { $unset: { unlinkedBy: '' } }
    ),
  ]);
  return { commentsRedacted };
};

module.exports = {
  createChannelDiscussionComment,
  deleteChannelDiscussionComment,
  editChannelDiscussionComment,
  ensureChannelPostDiscussionThread,
  getChannelDiscussionLink,
  linkChannelDiscussionGroup,
  listChannelDiscussionComments,
  removeUserChannelDiscussionData,
  unlinkChannelDiscussionGroup,
};
