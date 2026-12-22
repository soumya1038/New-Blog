const crypto = require('crypto');
const mongoose = require('mongoose');
const ChannelPostMetric = require('../models/ChannelPostMetric');
const ChannelPostReactionAggregate = require('../models/ChannelPostReactionAggregate');
const ChannelPostView = require('../models/ChannelPostView');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Message = require('../models/Message');
const MessageReaction = require('../models/MessageReaction');
const { isChatPhase4FeatureEnabled } = require('../utils/chatFeatureFlags');
const { validateReactionEmoji } = require('../utils/messageValidation');
const {
  getChannelContext,
  normalizeChannelKey,
  runChannelTransaction,
} = require('./channelFoundationService');
const { normalizePostNumber } = require('./channelPostService');
const {
  incrementChannelAnalytics,
} = require('./channelAnalyticsCounterService');

const engagementError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const requireFeature = () => {
  if (!isChatPhase4FeatureEnabled('channelEngagement')) {
    throw engagementError(404, 'Channel engagement is not enabled', 'FEATURE_DISABLED');
  }
};
const normalizeViewSource = value => {
  const source = String(value || 'channel').trim().toLowerCase();
  if (!['channel', 'search', 'shared_link', 'discussion'].includes(source)) {
    throw engagementError(400, 'Invalid channel view source', 'INVALID_VIEW_SOURCE');
  }
  return source;
};
const retentionReviewAt = () => {
  const days = Math.max(
    1,
    Math.min(3650, Number(process.env.CHAT_CHANNEL_VIEW_RETENTION_REVIEW_DAYS) || 180)
  );
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
};

const requireAccessiblePost = async ({
  context,
  postNumber,
  session = null,
  allowDeleted = false,
}) => {
  const safePostNumber = normalizePostNumber(postNumber);
  const historyStart = Math.max(
    1,
    Number(context.membership.historyStartSequence) || 1
  );
  if (safePostNumber < historyStart) {
    throw engagementError(404, 'Channel post not found', 'CHANNEL_POST_NOT_FOUND');
  }
  const message = await Message.findOne({
    channel: context.channel._id,
    conversation: context.conversation._id,
    channelPostNumber: safePostNumber,
    ...(!allowDeleted ? { deletedForEveryone: { $ne: true } } : {}),
  }).session(session);
  if (!message) {
    throw engagementError(404, 'Channel post not found', 'CHANNEL_POST_NOT_FOUND');
  }
  return message;
};

const readEngagement = async ({ context, message, userId, session = null }) => {
  const metric = await ChannelPostMetric.findOne({
    channel: context.channel._id,
    message: message._id,
  }).session(session).lean();
  const reactions = await ChannelPostReactionAggregate.find({
    channel: context.channel._id,
    message: message._id,
    count: { $gt: 0 },
  })
    .sort({ count: -1, emoji: 1 })
    .select('emoji count')
    .session(session)
    .lean();
  const ownReaction = await MessageReaction.findOne({
    message: message._id,
    user: userId,
  }).select('emoji version').session(session).lean();
  return {
    postNumber: message.channelPostNumber,
    authenticatedViewCount: Number(metric?.authenticatedViewCount || 0),
    reactionCount: Number(metric?.reactionCount || 0),
    forwardCount: Number(metric?.forwardCount || 0),
    reactions: reactions.map(row => ({ emoji: row.emoji, count: row.count })),
    ownReaction: ownReaction
      ? { emoji: ownReaction.emoji, version: ownReaction.version }
      : null,
    metricVersion: Number(metric?.version || 0),
  };
};

const recordChannelPostView = async ({
  channelKey,
  userId,
  postNumber,
  source = 'channel',
}) => {
  requireFeature();
  const safeChannelKey = normalizeChannelKey(channelKey);
  const safeSource = normalizeViewSource(source);
  return runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey: safeChannelKey,
      userId,
      session,
    });
    const message = await requireAccessiblePost({
      context,
      postNumber,
      session,
    });
    const existing = await ChannelPostView.findOne({
      message: message._id,
      viewer: context.userId,
    }).session(session).lean();
    if (existing) {
      const engagement = await readEngagement({
        context,
        message,
        userId: context.userId,
        session,
      });
      return { recorded: false, engagement };
    }
    const viewedAt = new Date();
    await ChannelPostView.create([{
      channel: context.channel._id,
      conversation: context.conversation._id,
      message: message._id,
      viewer: context.userId,
      source: safeSource,
      firstViewedAt: viewedAt,
      retentionReviewAt: retentionReviewAt(),
    }], { session });
    const metric = await ChannelPostMetric.findOneAndUpdate(
      {
        channel: context.channel._id,
        message: message._id,
        postNumber: message.channelPostNumber,
      },
      {
        $setOnInsert: {
          channel: context.channel._id,
          conversation: context.conversation._id,
          message: message._id,
          postNumber: message.channelPostNumber,
        },
        $inc: {
          authenticatedViewCount: 1,
          version: 1,
        },
      },
      { returnDocument: 'after', upsert: true, session, setDefaultsOnInsert: true }
    );
    const sourceCounter = {
      channel: 'viewSourceChannel',
      search: 'viewSourceSearch',
      shared_link: 'viewSourceSharedLink',
      discussion: 'viewSourceDiscussion',
    }[safeSource];
    await incrementChannelAnalytics({
      channelId: context.channel._id,
      conversationId: context.conversation._id,
      at: viewedAt,
      increments: {
        authenticatedViews: 1,
        [sourceCounter]: 1,
      },
      session,
    });
    return {
      recorded: true,
      engagement: {
        ...(await readEngagement({
          context,
          message,
          userId: context.userId,
          session,
        })),
        authenticatedViewCount: metric.authenticatedViewCount,
        metricVersion: metric.version,
      },
    };
  });
};

const createReactionOutbox = async ({
  context,
  message,
  session,
}) => {
  await ChatOutboxEvent.create([{
    eventId: crypto.randomUUID(),
    aggregateType: 'message',
    aggregateId: message._id,
    conversation: context.conversation._id,
    conversationSequence: message.sequence,
    audienceType: 'active_conversation_members',
    eventType: 'message.reaction_updated',
    payload: {
      messageId: message._id,
      conversationId: context.conversation._id,
      sequence: message.sequence,
      channelId: context.channel._id,
      channelKey: context.channel.key,
      postNumber: message.channelPostNumber,
      version: message.version,
    },
  }], { session });
};

const putChannelPostReaction = async ({
  channelKey,
  userId,
  postNumber,
  emoji,
}) => {
  requireFeature();
  const safeChannelKey = normalizeChannelKey(channelKey);
  const validation = validateReactionEmoji(emoji);
  if (validation.error) {
    throw engagementError(400, validation.error, 'INVALID_REACTION');
  }
  const safeEmoji = validation.value;
  return runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey: safeChannelKey,
      userId,
      session,
    });
    const message = await requireAccessiblePost({
      context,
      postNumber,
      session,
    });
    const existing = await MessageReaction.findOne({
      message: message._id,
      user: context.userId,
    }).session(session);
    if (existing?.emoji === safeEmoji) {
      return {
        changed: false,
        engagement: await readEngagement({
          context,
          message,
          userId: context.userId,
          session,
        }),
      };
    }
    if (existing) {
      const oldAggregate = await ChannelPostReactionAggregate.updateOne(
        {
          message: message._id,
          emoji: existing.emoji,
          count: { $gt: 0 },
        },
        { $inc: { count: -1 } },
        { session }
      );
      if (oldAggregate.modifiedCount !== 1) {
        throw engagementError(409, 'Reaction aggregate is inconsistent', 'CHANNEL_REACTION_COUNTER_MISMATCH');
      }
    }
    await ChannelPostReactionAggregate.findOneAndUpdate(
      { message: message._id, emoji: safeEmoji },
      {
        $setOnInsert: {
          channel: context.channel._id,
          conversation: context.conversation._id,
          message: message._id,
          emoji: safeEmoji,
        },
        $inc: { count: 1 },
      },
      { returnDocument: 'after', upsert: true, session, setDefaultsOnInsert: true }
    );
    await MessageReaction.findOneAndUpdate(
      { message: message._id, user: context.userId },
      {
        $set: {
          conversation: context.conversation._id,
          emoji: safeEmoji,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', upsert: true, session, setDefaultsOnInsert: true }
    );
    const metric = await ChannelPostMetric.findOneAndUpdate(
      {
        channel: context.channel._id,
        message: message._id,
        postNumber: message.channelPostNumber,
      },
      {
        $setOnInsert: {
          channel: context.channel._id,
          conversation: context.conversation._id,
          message: message._id,
          postNumber: message.channelPostNumber,
        },
        $inc: {
          ...(existing ? {} : { reactionCount: 1 }),
          version: 1,
        },
      },
      { returnDocument: 'after', upsert: true, session, setDefaultsOnInsert: true }
    );
    await createReactionOutbox({
      context,
      message,
      session,
    });
    await incrementChannelAnalytics({
      channelId: context.channel._id,
      conversationId: context.conversation._id,
      increments: existing
        ? { reactionsChanged: 1 }
        : { reactionsAdded: 1 },
      session,
    });
    return {
      changed: true,
      engagement: {
        ...(await readEngagement({
          context,
          message,
          userId: context.userId,
          session,
        })),
        reactionCount: metric.reactionCount,
        metricVersion: metric.version,
      },
    };
  });
};

const deleteChannelPostReaction = async ({
  channelKey,
  userId,
  postNumber,
}) => {
  requireFeature();
  const safeChannelKey = normalizeChannelKey(channelKey);
  return runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey: safeChannelKey,
      userId,
      session,
    });
    const message = await requireAccessiblePost({
      context,
      postNumber,
      session,
    });
    const existing = await MessageReaction.findOne({
      message: message._id,
      user: context.userId,
    }).session(session);
    if (!existing) {
      return {
        changed: false,
        engagement: await readEngagement({
          context,
          message,
          userId: context.userId,
          session,
        }),
      };
    }
    const aggregate = await ChannelPostReactionAggregate.updateOne(
      {
        message: message._id,
        emoji: existing.emoji,
        count: { $gt: 0 },
      },
      { $inc: { count: -1 } },
      { session }
    );
    if (aggregate.modifiedCount !== 1) {
      throw engagementError(409, 'Reaction aggregate is inconsistent', 'CHANNEL_REACTION_COUNTER_MISMATCH');
    }
    const deleted = await MessageReaction.deleteOne({
      _id: existing._id,
      message: message._id,
      user: context.userId,
    }).session(session);
    if (deleted.deletedCount !== 1) {
      throw engagementError(409, 'Reaction changed on another device', 'CHANNEL_REACTION_CONFLICT');
    }
    const metric = await ChannelPostMetric.findOneAndUpdate(
      {
        channel: context.channel._id,
        message: message._id,
        reactionCount: { $gt: 0 },
      },
      {
        $inc: {
          reactionCount: -1,
          version: 1,
        },
      },
      { returnDocument: 'after', session }
    );
    if (!metric) {
      throw engagementError(409, 'Reaction count is inconsistent', 'CHANNEL_REACTION_COUNTER_MISMATCH');
    }
    await createReactionOutbox({
      context,
      message,
      session,
    });
    await incrementChannelAnalytics({
      channelId: context.channel._id,
      conversationId: context.conversation._id,
      increments: { reactionsRemoved: 1 },
      session,
    });
    return {
      changed: true,
      engagement: {
        ...(await readEngagement({
          context,
          message,
          userId: context.userId,
          session,
        })),
        reactionCount: metric.reactionCount,
        metricVersion: metric.version,
      },
    };
  });
};

const getChannelPostEngagement = async ({
  channelKey,
  userId,
  postNumber,
}) => {
  requireFeature();
  const context = await getChannelContext({ channelKey, userId });
  const message = await requireAccessiblePost({
    context,
    postNumber,
    allowDeleted: true,
  });
  return readEngagement({
    context,
    message,
    userId: context.userId,
  });
};

const removeUserChannelEngagement = async ({ userId }) => {
  const safeUserId = new mongoose.Types.ObjectId(String(userId));
  let lastId = null;
  while (true) {
    const rows = await MessageReaction.aggregate([
      {
        $match: {
          user: safeUserId,
          ...(lastId ? { _id: { $gt: lastId } } : {}),
        },
      },
      { $sort: { _id: 1 } },
      {
        $lookup: {
          from: 'messages',
          localField: 'message',
          foreignField: '_id',
          as: 'messageRecord',
        },
      },
      { $unwind: '$messageRecord' },
      { $match: { 'messageRecord.channel': { $type: 'objectId' } } },
      { $limit: 100 },
    ]);
    if (!rows.length) break;
    for (const row of rows) {
      await runChannelTransaction(async session => {
        const reaction = await MessageReaction.findOne({
          _id: row._id,
          user: safeUserId,
        }).session(session);
        if (!reaction) return;
        const aggregate = await ChannelPostReactionAggregate.updateOne(
          {
            message: reaction.message,
            emoji: reaction.emoji,
            count: { $gt: 0 },
          },
          { $inc: { count: -1 } },
          { session }
        );
        const metric = await ChannelPostMetric.updateOne(
          {
            message: reaction.message,
            reactionCount: { $gt: 0 },
          },
          { $inc: { reactionCount: -1, version: 1 } },
          { session }
        );
        if (aggregate.modifiedCount !== 1 || metric.modifiedCount !== 1) {
          throw engagementError(
            409,
            'Channel reaction counters are inconsistent',
            'CHANNEL_REACTION_COUNTER_MISMATCH'
          );
        }
        await MessageReaction.deleteOne({ _id: reaction._id }).session(session);
        const channelMessage = row.messageRecord;
        await incrementChannelAnalytics({
          channelId: channelMessage.channel,
          conversationId: channelMessage.conversation,
          increments: { reactionsRemoved: 1 },
          session,
        });
      });
    }
    lastId = rows[rows.length - 1]._id;
    if (rows.length < 100) break;
  }
  while (true) {
    const views = await ChannelPostView.find({ viewer: safeUserId })
      .sort({ _id: 1 })
      .limit(100)
      .lean();
    if (!views.length) break;
    await runChannelTransaction(async session => {
      const currentViews = await ChannelPostView.find({
        _id: { $in: views.map(view => view._id) },
        viewer: safeUserId,
      }).session(session).lean();
      const byMessage = new Map();
      currentViews.forEach(view => {
        const key = String(view.message);
        byMessage.set(key, (byMessage.get(key) || 0) + 1);
      });
      for (const [message, count] of byMessage) {
        const metric = await ChannelPostMetric.updateOne(
          { message },
          {
            $inc: {
              redactedAuthenticatedViewCount: count,
              version: 1,
            },
          },
          { session }
        );
        if (metric.modifiedCount !== 1) {
          throw engagementError(
            409,
            'Channel view counters are inconsistent during account cleanup',
            'CHANNEL_VIEW_COUNTER_MISMATCH'
          );
        }
      }
      const removed = await ChannelPostView.deleteMany({
        _id: { $in: currentViews.map(view => view._id) },
        viewer: safeUserId,
      }).session(session);
      if (removed.deletedCount !== currentViews.length) {
        throw engagementError(
          409,
          'Channel views changed during account cleanup',
          'CHANNEL_VIEW_CLEANUP_CONFLICT'
        );
      }
    });
  }
};

module.exports = {
  deleteChannelPostReaction,
  getChannelPostEngagement,
  putChannelPostReaction,
  recordChannelPostView,
  removeUserChannelEngagement,
};
