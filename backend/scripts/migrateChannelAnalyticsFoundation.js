#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const Channel = require('../models/Channel');
const ChannelAnalyticsDailyBucket = require('../models/ChannelAnalyticsDailyBucket');
const ChannelDiscussionComment = require('../models/ChannelDiscussionComment');
const ChannelPostDiscussionThread = require('../models/ChannelPostDiscussionThread');
const ChannelPostMetric = require('../models/ChannelPostMetric');
const ChannelPostView = require('../models/ChannelPostView');
const Conversation = require('../models/Conversation');
const {
  ANALYTICS_COUNTER_KEYS,
} = require('../services/channelAnalyticsCounterService');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-channel-analytics-foundation');

const duplicateBucketCount = async () => {
  const rows = await ChannelAnalyticsDailyBucket.aggregate([
    {
      $group: {
        _id: { channel: '$channel', day: '$day' },
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};

const runAudit = async () => {
  const now = new Date();
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    channelsScanned: 0,
    bucketsScanned: 0,
    postMetricsScanned: 0,
    duplicateDailyBuckets: await duplicateBucketCount(),
    invalidBucketReferences: 0,
    invalidUtcDays: 0,
    invalidBucketCounters: 0,
    invalidViewSourceMath: 0,
    invalidRetentionReviewDates: 0,
    retentionReviewsDue: await ChannelAnalyticsDailyBucket.countDocuments({
      retentionReviewAt: { $lte: now },
    }),
    subscriberDeltaMismatches: 0,
    postEventUndercounts: 0,
    viewEventUndercounts: 0,
    reactionEventUndercounts: 0,
    forwardEventUndercounts: 0,
    pollEventUndercounts: 0,
    discussionEventUndercounts: 0,
    invalidViewRedactionMath: 0,
    migrated: {
      historicalSubscribersInferred: 0,
      historicalViewsInferred: 0,
      historicalReactionsInferred: 0,
      historicalForwardsInferred: 0,
      historicalPollVotesInferred: 0,
      historicalDiscussionEventsInferred: 0,
      analyticsCountersRewritten: 0,
      recordsDeleted: 0,
    },
  };

  const bucketCursor = ChannelAnalyticsDailyBucket.find({})
    .sort({ _id: 1 })
    .cursor();
  for await (const bucket of bucketCursor) {
    report.bucketsScanned += 1;
    const [channel, conversation] = await Promise.all([
      Channel.findById(bucket.channel).lean(),
      Conversation.findOne({
        _id: bucket.conversation,
        type: 'channel',
      }).lean(),
    ]);
    if (
      !channel
      || String(channel.conversation) !== String(bucket.conversation)
      || !conversation
    ) {
      report.invalidBucketReferences += 1;
    }
    const day = new Date(bucket.day);
    if (
      Number.isNaN(day.getTime())
      || day.getUTCHours() !== 0
      || day.getUTCMinutes() !== 0
      || day.getUTCSeconds() !== 0
      || day.getUTCMilliseconds() !== 0
    ) {
      report.invalidUtcDays += 1;
    }
    if (
      ANALYTICS_COUNTER_KEYS.some(key => (
        !Number.isSafeInteger(bucket[key])
        || bucket[key] < 0
      ))
      || !Number.isSafeInteger(bucket.version)
      || bucket.version < 1
    ) {
      report.invalidBucketCounters += 1;
    }
    if (
      bucket.authenticatedViews
      !== (
        bucket.viewSourceChannel
        + bucket.viewSourceSearch
        + bucket.viewSourceSharedLink
        + bucket.viewSourceDiscussion
      )
    ) {
      report.invalidViewSourceMath += 1;
    }
    if (
      !bucket.retentionReviewAt
      || bucket.retentionReviewAt <= bucket.day
    ) {
      report.invalidRetentionReviewDates += 1;
    }
  }

  const metricCursor = ChannelPostMetric.find({})
    .sort({ _id: 1 })
    .cursor();
  for await (const metric of metricCursor) {
    report.postMetricsScanned += 1;
    const receiptCount = await ChannelPostView.countDocuments({
      message: metric.message,
    });
    const redacted = Number(metric.redactedAuthenticatedViewCount || 0);
    if (
      redacted < 0
      || redacted > metric.authenticatedViewCount
      || metric.authenticatedViewCount !== receiptCount + redacted
    ) {
      report.invalidViewRedactionMath += 1;
    }
  }

  const channelCursor = Channel.find({}).sort({ _id: 1 }).cursor();
  for await (const channel of channelCursor) {
    report.channelsScanned += 1;
    const [bucketRows, metricRows, discussionCount] = await Promise.all([
      ChannelAnalyticsDailyBucket.aggregate([
        { $match: { channel: channel._id } },
        {
          $group: {
            _id: null,
            subscriberJoins: { $sum: '$subscriberJoins' },
            subscriberLeaves: { $sum: '$subscriberLeaves' },
            postsPublished: { $sum: '$postsPublished' },
            authenticatedViews: { $sum: '$authenticatedViews' },
            reactionsAdded: { $sum: '$reactionsAdded' },
            reactionsRemoved: { $sum: '$reactionsRemoved' },
            forwardsRecorded: { $sum: '$forwardsRecorded' },
            pollVotersAdded: { $sum: '$pollVotersAdded' },
            discussionCommentsCreated: { $sum: '$discussionCommentsCreated' },
          },
        },
      ]),
      ChannelPostMetric.aggregate([
        { $match: { channel: channel._id } },
        {
          $group: {
            _id: null,
            authenticatedViews: { $sum: '$authenticatedViewCount' },
            reactions: { $sum: '$reactionCount' },
            forwards: { $sum: '$forwardCount' },
            pollVoters: { $sum: '$pollVoterCount' },
          },
        },
      ]),
      ChannelPostDiscussionThread.find({ channel: channel._id })
        .distinct('_id')
        .then(threadIds => (
          threadIds.length
            ? ChannelDiscussionComment.countDocuments({ thread: { $in: threadIds } })
            : 0
        )),
    ]);
    const events = bucketRows[0] || {};
    const metrics = metricRows[0] || {};
    if (
      Number(events.subscriberJoins || 0)
      - Number(events.subscriberLeaves || 0)
      !== Number(channel.subscriberCount || 0)
    ) {
      report.subscriberDeltaMismatches += 1;
    }
    if (Number(events.postsPublished || 0) < Number(channel.postCount || 0)) {
      report.postEventUndercounts += 1;
    }
    if (
      Number(events.authenticatedViews || 0)
      < Number(metrics.authenticatedViews || 0)
    ) {
      report.viewEventUndercounts += 1;
    }
    if (
      Number(events.reactionsAdded || 0)
      - Number(events.reactionsRemoved || 0)
      < Number(metrics.reactions || 0)
    ) {
      report.reactionEventUndercounts += 1;
    }
    if (Number(events.forwardsRecorded || 0) < Number(metrics.forwards || 0)) {
      report.forwardEventUndercounts += 1;
    }
    if (Number(events.pollVotersAdded || 0) < Number(metrics.pollVoters || 0)) {
      report.pollEventUndercounts += 1;
    }
    if (
      Number(events.discussionCommentsCreated || 0)
      < Number(discussionCount || 0)
    ) {
      report.discussionEventUndercounts += 1;
    }
  }

  if (!execute) return report;
  if (!confirmed) {
    throw new Error(
      'Execution requires --execute --confirm-channel-analytics-foundation'
    );
  }
  if (process.env.CHAT_PHASE4_CHANNEL_ANALYTICS_ENABLED === 'true') {
    throw new Error(
      'Disable CHAT_PHASE4_CHANNEL_ANALYTICS_ENABLED before migration execution'
    );
  }
  const blockers = Object.entries(report)
    .filter(([key, value]) => (
      !['mode', 'migrated'].includes(key)
      && typeof value === 'number'
      && value > 0
      && !key.endsWith('Scanned')
    ))
    .map(([key]) => key);
  if (blockers.length) {
    throw new Error(
      `Channel analytics migration blocked by: ${blockers.join(', ')}`
    );
  }
  return report;
};

const main = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  try {
    console.log(JSON.stringify(await runAudit()));
  } finally {
    await mongoose.disconnect();
  }
};

main().catch(error => {
  console.error('[channel-analytics-migration] Failed:', error.message);
  process.exitCode = 1;
});
