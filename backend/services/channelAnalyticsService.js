const ChannelAnalyticsDailyBucket = require('../models/ChannelAnalyticsDailyBucket');
const ChannelPostMetric = require('../models/ChannelPostMetric');
const { isChatPhase4FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  assertChannelPermission,
  getChannelContext,
} = require('./channelFoundationService');
const {
  ANALYTICS_COUNTER_KEYS,
  incrementChannelAnalytics,
  utcDay,
} = require('./channelAnalyticsCounterService');

const analyticsError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const requireFeature = () => {
  if (!isChatPhase4FeatureEnabled('channelAnalytics')) {
    throw analyticsError(404, 'Channel analytics are not enabled', 'FEATURE_DISABLED');
  }
};
const normalizeRange = ({ from, to }) => {
  const today = utcDay(new Date());
  const end = to ? utcDay(to) : today;
  const start = from
    ? utcDay(from)
    : new Date(end.getTime() - (29 * 24 * 60 * 60 * 1000));
  if (start > end) {
    throw analyticsError(400, 'Analytics start must not follow end', 'INVALID_ANALYTICS_RANGE');
  }
  const days = Math.floor((end - start) / (24 * 60 * 60 * 1000)) + 1;
  const maxDays = Math.max(
    1,
    Math.min(3660, Number(process.env.CHAT_CHANNEL_ANALYTICS_MAX_DAYS) || 366)
  );
  if (days > maxDays) {
    throw analyticsError(
      400,
      `Analytics range cannot exceed ${maxDays} days`,
      'ANALYTICS_RANGE_TOO_LARGE'
    );
  }
  return { start, end, days };
};

const serializeBucket = bucket => ({
  day: bucket.day,
  subscriberJoins: bucket.subscriberJoins,
  subscriberLeaves: bucket.subscriberLeaves,
  subscriberNet: bucket.subscriberJoins - bucket.subscriberLeaves,
  postsPublished: bucket.postsPublished,
  authenticatedViews: bucket.authenticatedViews,
  viewSources: {
    channel: bucket.viewSourceChannel,
    search: bucket.viewSourceSearch,
    sharedLink: bucket.viewSourceSharedLink,
    discussion: bucket.viewSourceDiscussion,
  },
  reactions: {
    added: bucket.reactionsAdded,
    removed: bucket.reactionsRemoved,
    changed: bucket.reactionsChanged,
    net: bucket.reactionsAdded - bucket.reactionsRemoved,
  },
  forwardsRecorded: bucket.forwardsRecorded,
  pollVotersAdded: bucket.pollVotersAdded,
  pollVotesChanged: bucket.pollVotesChanged,
  discussionComments: {
    created: bucket.discussionCommentsCreated,
    edited: bucket.discussionCommentsEdited,
    deleted: bucket.discussionCommentsDeleted,
  },
});

const getChannelAnalytics = async ({
  channelKey,
  actorUserId,
  from,
  to,
  topPostLimit = 10,
}) => {
  requireFeature();
  const context = await getChannelContext({
    channelKey,
    userId: actorUserId,
  });
  assertChannelPermission({ context, permission: 'viewAnalytics' });
  const range = normalizeRange({ from, to });
  const parsedTopLimit = Number(topPostLimit);
  const safeTopLimit = Number.isSafeInteger(parsedTopLimit) && parsedTopLimit > 0
    ? Math.min(50, parsedTopLimit)
    : 10;
  const [buckets, metricRows, topPosts] = await Promise.all([
    ChannelAnalyticsDailyBucket.find({
      channel: context.channel._id,
      day: { $gte: range.start, $lte: range.end },
    }).sort({ day: 1 }).lean(),
    ChannelPostMetric.aggregate([
      { $match: { channel: context.channel._id } },
      {
        $group: {
          _id: null,
          authenticatedViews: { $sum: '$authenticatedViewCount' },
          reactions: { $sum: '$reactionCount' },
          forwards: { $sum: '$forwardCount' },
          pollVoters: { $sum: '$pollVoterCount' },
          redactedAuthenticatedViews: { $sum: '$redactedAuthenticatedViewCount' },
          redactedForwards: { $sum: '$redactedForwardCount' },
          redactedPollVoters: { $sum: '$redactedPollVoterCount' },
        },
      },
    ]),
    ChannelPostMetric.find({ channel: context.channel._id })
      .sort({
        authenticatedViewCount: -1,
        reactionCount: -1,
        forwardCount: -1,
        postNumber: -1,
      })
      .limit(safeTopLimit)
      .select(
        'postNumber authenticatedViewCount reactionCount forwardCount pollVoterCount'
      )
      .lean(),
  ]);
  const totals = metricRows[0] || {};
  return {
    channelId: context.channel._id,
    range: {
      from: range.start,
      to: range.end,
      days: range.days,
      timeZone: 'UTC',
    },
    current: {
      subscribers: context.channel.subscriberCount,
      posts: context.channel.postCount,
      authenticatedViews: Number(totals.authenticatedViews || 0),
      reactions: Number(totals.reactions || 0),
      forwards: Number(totals.forwards || 0),
      pollVoters: Number(totals.pollVoters || 0),
    },
    privacyRedactions: {
      authenticatedViews: Number(totals.redactedAuthenticatedViews || 0),
      forwards: Number(totals.redactedForwards || 0),
      pollVoters: Number(totals.redactedPollVoters || 0),
    },
    timeline: buckets.map(serializeBucket),
    topPosts: topPosts.map(row => ({
      postNumber: row.postNumber,
      authenticatedViews: row.authenticatedViewCount,
      reactions: row.reactionCount,
      forwards: row.forwardCount,
      pollVoters: row.pollVoterCount,
    })),
    definitions: {
      authenticatedView: 'One first-view receipt per authenticated account and post.',
      subscriberNet: 'Accepted joins minus accepted leaves/removals in the UTC day.',
      forward: 'One accepted in-product destination receipt; off-platform sharing is excluded.',
      reactionNet: 'Reaction additions minus removals; emoji changes are reported separately.',
      redaction: 'Account links removed while aggregate metric math is preserved.',
    },
  };
};

module.exports = {
  ANALYTICS_COUNTER_KEYS,
  getChannelAnalytics,
  incrementChannelAnalytics,
  normalizeRange,
  utcDay,
};
