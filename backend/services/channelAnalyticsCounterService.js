const ChannelAnalyticsDailyBucket = require('../models/ChannelAnalyticsDailyBucket');

const ANALYTICS_COUNTER_KEYS = Object.freeze([
  'subscriberJoins',
  'subscriberLeaves',
  'postsPublished',
  'authenticatedViews',
  'viewSourceChannel',
  'viewSourceSearch',
  'viewSourceSharedLink',
  'viewSourceDiscussion',
  'reactionsAdded',
  'reactionsRemoved',
  'reactionsChanged',
  'forwardsRecorded',
  'pollVotersAdded',
  'pollVotesChanged',
  'discussionCommentsCreated',
  'discussionCommentsEdited',
  'discussionCommentsDeleted',
]);

const counterError = (message, code) => Object.assign(
  new Error(message),
  { statusCode: 500, code }
);
const utcDay = value => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw counterError('Invalid analytics date', 'INVALID_ANALYTICS_DATE');
  }
  return new Date(Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate()
  ));
};
const retentionReviewAt = day => new Date(
  day.getTime()
  + (
    Math.max(
      30,
      Number(process.env.CHAT_CHANNEL_ANALYTICS_RETENTION_REVIEW_DAYS) || 730
    )
    * 24
    * 60
    * 60
    * 1000
  )
);

const incrementChannelAnalytics = async ({
  channelId,
  conversationId,
  at = new Date(),
  increments,
  session,
}) => {
  const safeIncrements = {};
  for (const [key, value] of Object.entries(increments || {})) {
    if (!ANALYTICS_COUNTER_KEYS.includes(key)) {
      throw counterError(
        'Unknown channel analytics counter',
        'ANALYTICS_COUNTER_INVALID'
      );
    }
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      throw counterError(
        'Invalid channel analytics increment',
        'ANALYTICS_COUNTER_INVALID'
      );
    }
    safeIncrements[key] = parsed;
  }
  if (!Object.keys(safeIncrements).length) return null;
  const day = utcDay(at);
  return ChannelAnalyticsDailyBucket.findOneAndUpdate(
    { channel: channelId, day },
    {
      $setOnInsert: {
        channel: channelId,
        conversation: conversationId,
        day,
        retentionReviewAt: retentionReviewAt(day),
      },
      $inc: {
        ...safeIncrements,
        version: 1,
      },
    },
    {
      returnDocument: 'after',
      upsert: true,
      session,
      setDefaultsOnInsert: true,
      runValidators: true,
    }
  );
};

module.exports = {
  ANALYTICS_COUNTER_KEYS,
  incrementChannelAnalytics,
  utcDay,
};
