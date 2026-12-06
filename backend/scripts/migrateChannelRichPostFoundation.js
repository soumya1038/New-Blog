#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const ChannelPollOptionAggregate = require('../models/ChannelPollOptionAggregate');
const ChannelPostForward = require('../models/ChannelPostForward');
const ChannelPostMetric = require('../models/ChannelPostMetric');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const Message = require('../models/Message');
const MessagePollVote = require('../models/MessagePollVote');
const { decrypt, isCurrentEncryption } = require('../utils/encryption');
const { validateRichMessage } = require('../utils/richMessageValidation');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-channel-rich-post-foundation');

const duplicateForwardCount = async () => {
  const rows = await ChannelPostForward.aggregate([
    {
      $group: {
        _id: {
          sourceMessage: '$sourceMessage',
          destinationMessage: '$destinationMessage',
        },
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};

const duplicatePollOptionCount = async () => {
  const rows = await ChannelPollOptionAggregate.aggregate([
    {
      $group: {
        _id: {
          message: '$message',
          optionIndex: '$optionIndex',
        },
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};

const runAudit = async () => {
  const indexes = await ChatMediaAsset.collection.indexes();
  const mediaMessageIndex = indexes.find(
    index => index.name === 'chat_media_message_unique'
  );
  const mediaMessageIndexReady = Boolean(
    mediaMessageIndex?.unique
    && JSON.stringify(mediaMessageIndex.partialFilterExpression)
      === JSON.stringify({ message: { $type: 'objectId' } })
  );
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    channelPollsScanned: 0,
    channelMediaPostsScanned: 0,
    forwardReceiptsScanned: 0,
    mediaMessageIndexReady,
    nonCurrentPollPayloadEncryption: 0,
    unreadableOrInvalidPollPayloads: 0,
    pollOptionAggregateMismatches: 0,
    pollVoterMetricMismatches: 0,
    invalidMediaAssetLinks: 0,
    invalidMediaGroupSizes: 0,
    duplicatePollOptionAggregates: await duplicatePollOptionCount(),
    orphanPollOptionAggregates: 0,
    orphanPollVotes: 0,
    duplicateForwardReceipts: await duplicateForwardCount(),
    invalidForwardSourceLinks: 0,
    invalidForwardRetentionReviews: 0,
    forwardMetricMismatches: 0,
    migrated: {
      pollsInferredFromText: 0,
      mediaAssetsRelinkedByFilename: 0,
      forwardReceiptsInferredFromMessages: 0,
      identifiableReceiptsRestored: 0,
      recordsDeleted: 0,
    },
  };

  const pollCursor = Message.find({
    channel: { $type: 'objectId' },
    type: 'poll',
  }).select('channel conversation richPayload encrypted').sort({ _id: 1 }).cursor();
  for await (const pollMessage of pollCursor) {
    report.channelPollsScanned += 1;
    if (!isCurrentEncryption(pollMessage.richPayload)) {
      report.nonCurrentPollPayloadEncryption += 1;
      continue;
    }
    let poll;
    try {
      poll = JSON.parse(decrypt(pollMessage.richPayload));
      if (validateRichMessage('poll', poll).error) throw new Error('invalid poll');
    } catch {
      report.unreadableOrInvalidPollPayloads += 1;
      continue;
    }
    const [aggregates, votes, metric] = await Promise.all([
      ChannelPollOptionAggregate.find({ message: pollMessage._id })
        .sort({ optionIndex: 1 })
        .lean(),
      MessagePollVote.find({ message: pollMessage._id })
        .select('optionIndexes')
        .lean(),
      ChannelPostMetric.findOne({ message: pollMessage._id }).lean(),
    ]);
    const expectedActiveCounts = Array(poll.options.length).fill(0);
    votes.forEach(vote => {
      vote.optionIndexes.forEach(optionIndex => {
        if (optionIndex < expectedActiveCounts.length) {
          expectedActiveCounts[optionIndex] += 1;
        }
      });
    });
    const aggregatesMatch = (
      aggregates.length === poll.options.length
      && aggregates.every((row, index) => (
        row.optionIndex === index
        && row.redactedCount <= row.count
        && row.count === expectedActiveCounts[index] + Number(row.redactedCount || 0)
      ))
    );
    if (!aggregatesMatch) report.pollOptionAggregateMismatches += 1;
    if (
      !metric
      || metric.redactedPollVoterCount > metric.pollVoterCount
      || metric.pollVoterCount
        !== votes.length + Number(metric.redactedPollVoterCount || 0)
    ) {
      report.pollVoterMetricMismatches += 1;
    }
  }

  const mediaCursor = Message.find({
    channel: { $type: 'objectId' },
    mediaAsset: { $type: 'objectId' },
    deletedForEveryone: { $ne: true },
  }).select('channel conversation mediaAsset mediaGroupId').sort({ _id: 1 }).cursor();
  const mediaGroups = new Map();
  for await (const mediaMessage of mediaCursor) {
    report.channelMediaPostsScanned += 1;
    const asset = await ChatMediaAsset.findById(mediaMessage.mediaAsset)
      .select('conversation message status')
      .lean();
    if (
      !asset
      || String(asset.conversation) !== String(mediaMessage.conversation)
      || String(asset.message) !== String(mediaMessage._id)
      || asset.status !== 'ready'
    ) {
      report.invalidMediaAssetLinks += 1;
    }
    if (mediaMessage.mediaGroupId) {
      const key = `${mediaMessage.channel}:${mediaMessage.mediaGroupId}`;
      mediaGroups.set(key, (mediaGroups.get(key) || 0) + 1);
    }
  }
  for (const size of mediaGroups.values()) {
    if (size < 2 || size > 10) report.invalidMediaGroupSizes += 1;
  }

  const aggregateCursor = ChannelPollOptionAggregate.find({})
    .sort({ _id: 1 })
    .cursor();
  for await (const row of aggregateCursor) {
    const message = await Message.exists({ _id: row.message, type: 'poll' });
    if (!message) report.orphanPollOptionAggregates += 1;
  }
  const voteCursor = MessagePollVote.find({}).select('message').sort({ _id: 1 }).cursor();
  for await (const vote of voteCursor) {
    const message = await Message.exists({ _id: vote.message, type: 'poll' });
    if (!message) report.orphanPollVotes += 1;
  }

  const receiptCountBySource = new Map();
  const forwardCursor = ChannelPostForward.find({})
    .select('+forwardedBy')
    .sort({ _id: 1 })
    .cursor();
  for await (const forward of forwardCursor) {
    report.forwardReceiptsScanned += 1;
    const source = await Message.findOne({
      _id: forward.sourceMessage,
      channel: forward.channel,
      conversation: forward.conversation,
      channelPostNumber: forward.sourcePostNumber,
    }).select('_id').lean();
    if (!source) report.invalidForwardSourceLinks += 1;
    if (!(forward.retentionReviewAt instanceof Date)) {
      report.invalidForwardRetentionReviews += 1;
    }
    const key = String(forward.sourceMessage);
    receiptCountBySource.set(key, (receiptCountBySource.get(key) || 0) + 1);
  }
  const forwardMetricCursor = ChannelPostMetric.find({
    $or: [
      { forwardCount: { $gt: 0 } },
      { redactedForwardCount: { $gt: 0 } },
    ],
  }).sort({ _id: 1 }).cursor();
  for await (const metric of forwardMetricCursor) {
    const receiptCount = receiptCountBySource.get(String(metric.message)) || 0;
    if (
      metric.redactedForwardCount > metric.forwardCount
      || metric.forwardCount
        !== receiptCount + Number(metric.redactedForwardCount || 0)
    ) {
      report.forwardMetricMismatches += 1;
    }
    receiptCountBySource.delete(String(metric.message));
  }
  report.forwardMetricMismatches += receiptCountBySource.size;

  if (!execute) return report;
  if (!confirmed) {
    throw new Error(
      'Execution requires --execute --confirm-channel-rich-post-foundation'
    );
  }
  if (process.env.CHAT_PHASE4_CHANNEL_RICH_POSTS_ENABLED === 'true') {
    throw new Error(
      'Disable CHAT_PHASE4_CHANNEL_RICH_POSTS_ENABLED before migration execution'
    );
  }
  const blockers = [
    ...(!report.mediaMessageIndexReady ? ['mediaMessageIndexReady'] : []),
    ...[
      'nonCurrentPollPayloadEncryption',
      'unreadableOrInvalidPollPayloads',
      'pollOptionAggregateMismatches',
      'pollVoterMetricMismatches',
      'invalidMediaAssetLinks',
      'invalidMediaGroupSizes',
      'duplicatePollOptionAggregates',
      'orphanPollOptionAggregates',
      'orphanPollVotes',
      'duplicateForwardReceipts',
      'invalidForwardSourceLinks',
      'invalidForwardRetentionReviews',
      'forwardMetricMismatches',
    ].filter(key => report[key] > 0),
  ];
  if (blockers.length) {
    throw new Error(`Channel rich-post migration blocked by: ${blockers.join(', ')}`);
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
  console.error('[channel-rich-post-migration] Failed:', error.message);
  process.exitCode = 1;
});
