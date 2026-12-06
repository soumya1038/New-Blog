#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const Channel = require('../models/Channel');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Message = require('../models/Message');
const { isCurrentEncryption } = require('../utils/encryption');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-channel-post-foundation');

const duplicateCount = async () => {
  const rows = await Message.aggregate([
    {
      $match: {
        channel: { $type: 'objectId' },
        channelPostNumber: { $type: 'number' },
      },
    },
    {
      $group: {
        _id: { channel: '$channel', postNumber: '$channelPostNumber' },
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};

const runAudit = async () => {
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    channelsScanned: await Channel.countDocuments({}),
    channelsMissingPostDefaults: await Channel.countDocuments({
      $or: [
        { postCount: { $exists: false } },
        { lastPublishedAt: { $exists: false } },
      ],
    }),
    channelPostCounterMismatches: 0,
    channelLastPublishedAtMismatches: 0,
    channelPostsScanned: 0,
    partialChannelPosts: 0,
    invalidChannelPostLinks: 0,
    duplicateChannelPostNumbers: await duplicateCount(),
    channelPostSequenceMismatches: 0,
    invalidChannelIdentityProjections: 0,
    nonCurrentChannelAuthorEncryption: 0,
    channelPostsMissingCreatedOutbox: 0,
    activeChannelPostsMissingSearchIndex: 0,
    deletedChannelPostsWithSearchIndex: 0,
    migrated: {
      channelPostDefaultsBackfilled: 0,
      channelPostCountersBackfilled: 0,
      channelPostingIdentitiesInferred: 0,
      channelPostNumbersInferred: 0,
      recordsDeleted: 0,
    },
  };

  const counterRepairs = [];
  const channelCursor = Channel.find({}).sort({ _id: 1 }).cursor();
  for await (const channel of channelCursor) {
    const [postCount, latest] = await Promise.all([
      Message.countDocuments({
        channel: channel._id,
        channelPostNumber: { $type: 'number' },
      }),
      Message.findOne({
        channel: channel._id,
        channelPostNumber: { $type: 'number' },
      }).sort({ createdAt: -1, _id: -1 }).select('createdAt').lean(),
    ]);
    const expectedLastPublishedAt = latest?.createdAt || null;
    const countMismatch = Number(channel.postCount || 0) !== postCount;
    const timestampMismatch = (
      String(channel.lastPublishedAt || '')
      !== String(expectedLastPublishedAt || '')
    );
    if (countMismatch) report.channelPostCounterMismatches += 1;
    if (timestampMismatch) report.channelLastPublishedAtMismatches += 1;
    if (countMismatch || timestampMismatch) {
      counterRepairs.push({
        channelId: channel._id,
        postCount,
        lastPublishedAt: expectedLastPublishedAt,
      });
    }
  }

  const messageCursor = Message.find({
    $or: [
      { channel: { $type: 'objectId' } },
      { channelPostNumber: { $type: 'number' } },
      { channelIdentityMode: { $in: ['channel', 'administrator'] } },
    ],
  })
    .select('+channelAuthorDisplay')
    .sort({ _id: 1 })
    .cursor();
  for await (const message of messageCursor) {
    report.channelPostsScanned += 1;
    const hasChannel = Boolean(message.channel);
    const hasPostNumber = Number.isSafeInteger(message.channelPostNumber)
      && message.channelPostNumber > 0;
    const hasIdentity = ['channel', 'administrator'].includes(message.channelIdentityMode);
    if (!(hasChannel && hasPostNumber && hasIdentity)) {
      report.partialChannelPosts += 1;
      continue;
    }
    const channel = await Channel.findById(message.channel)
      .select('_id conversation')
      .lean();
    if (!channel || String(channel.conversation) !== String(message.conversation)) {
      report.invalidChannelPostLinks += 1;
    }
    if (message.channelPostNumber !== message.sequence) {
      report.channelPostSequenceMismatches += 1;
    }
    if (
      message.channelIdentityMode === 'administrator'
      && !message.channelAuthorDisplay
    ) {
      report.invalidChannelIdentityProjections += 1;
    }
    if (
      message.channelIdentityMode === 'channel'
      && (message.channelAuthorDisplay || message.channelAuthorProfileVisible)
    ) {
      report.invalidChannelIdentityProjections += 1;
    }
    if (
      message.channelAuthorDisplay
      && !isCurrentEncryption(message.channelAuthorDisplay)
    ) {
      report.nonCurrentChannelAuthorEncryption += 1;
    }
    const [createdOutbox, searchIndex] = await Promise.all([
      ChatOutboxEvent.exists({
        aggregateId: message._id,
        eventType: 'message.created',
        audienceType: 'active_conversation_members',
      }),
      ChatMessageSearchIndex.exists({ message: message._id }),
    ]);
    if (!createdOutbox) report.channelPostsMissingCreatedOutbox += 1;
    if (message.deletedForEveryone) {
      if (searchIndex) report.deletedChannelPostsWithSearchIndex += 1;
    } else if (!searchIndex) {
      report.activeChannelPostsMissingSearchIndex += 1;
    }
  }

  if (!execute) return report;
  if (!confirmed) {
    throw new Error('Execution requires --execute --confirm-channel-post-foundation');
  }
  if (process.env.CHAT_PHASE4_CHANNEL_POSTS_ENABLED === 'true') {
    throw new Error('Disable CHAT_PHASE4_CHANNEL_POSTS_ENABLED before migration execution');
  }
  const blockers = [
    'partialChannelPosts',
    'invalidChannelPostLinks',
    'duplicateChannelPostNumbers',
    'channelPostSequenceMismatches',
    'invalidChannelIdentityProjections',
    'nonCurrentChannelAuthorEncryption',
    'channelPostsMissingCreatedOutbox',
    'activeChannelPostsMissingSearchIndex',
    'deletedChannelPostsWithSearchIndex',
  ].filter(key => report[key] > 0);
  if (blockers.length) {
    throw new Error(`Channel post migration blocked by: ${blockers.join(', ')}`);
  }

  const postDefaultResult = await Channel.updateMany(
    { postCount: { $exists: false } },
    { $set: { postCount: 0 } }
  );
  const timestampDefaultResult = await Channel.updateMany(
    { lastPublishedAt: { $exists: false } },
    { $set: { lastPublishedAt: null } }
  );
  report.migrated.channelPostDefaultsBackfilled = Math.max(
    postDefaultResult.modifiedCount || 0,
    timestampDefaultResult.modifiedCount || 0
  );
  for (const repair of counterRepairs) {
    await Channel.updateOne(
      { _id: repair.channelId },
      {
        $set: {
          postCount: repair.postCount,
          lastPublishedAt: repair.lastPublishedAt,
        },
      }
    );
    report.migrated.channelPostCountersBackfilled += 1;
  }
  return report;
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  try {
    console.log(JSON.stringify(await runAudit()));
  } finally {
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[channel-post-migration] Failed:', error.message);
  process.exitCode = 1;
});
