#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const Channel = require('../models/Channel');
const Message = require('../models/Message');
const ScheduledChannelPost = require('../models/ScheduledChannelPost');
const User = require('../models/User');
const { decrypt, isCurrentEncryption } = require('../utils/encryption');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-channel-scheduling-foundation');
const lockMs = Math.max(
  5000,
  Number(process.env.CHAT_CHANNEL_SCHEDULE_LOCK_MS) || 60000
);

const duplicateIdempotencyCount = async () => {
  const rows = await ScheduledChannelPost.aggregate([
    {
      $group: {
        _id: {
          channel: '$channel',
          createdBy: '$createdBy',
          clientMessageId: '$clientMessageId',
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
  const now = new Date();
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    scheduledPostsScanned: 0,
    duplicateIdempotencyKeys: await duplicateIdempotencyCount(),
    invalidChannelConversationLinks: 0,
    missingCreators: 0,
    nonCurrentEncryptedContent: 0,
    unreadableEncryptedContent: 0,
    invalidScheduleDates: 0,
    invalidStateProjections: 0,
    terminalRowsMissingRetentionReview: 0,
    publishedMessageMismatches: 0,
    staleProcessingRows: await ScheduledChannelPost.countDocuments({
      status: 'processing',
      lockedAt: { $lte: new Date(now.getTime() - lockMs) },
    }),
    duePendingRows: await ScheduledChannelPost.countDocuments({
      status: 'pending',
      scheduledAt: { $lte: now },
      nextAttemptAt: { $lte: now },
    }),
    migrated: {
      schedulesInferredFromMessages: 0,
      plaintextContentCopied: 0,
      terminalRowsDeleted: 0,
      recordsDeleted: 0,
    },
  };

  const cursor = ScheduledChannelPost.find({})
    .select('+encryptedContent')
    .sort({ _id: 1 })
    .cursor();
  for await (const row of cursor) {
    report.scheduledPostsScanned += 1;
    const [channel, creator] = await Promise.all([
      Channel.findById(row.channel).select('conversation').lean(),
      User.exists({ _id: row.createdBy }),
    ]);
    if (!channel || String(channel.conversation) !== String(row.conversation)) {
      report.invalidChannelConversationLinks += 1;
    }
    if (!creator) report.missingCreators += 1;
    if (!isCurrentEncryption(row.encryptedContent)) {
      report.nonCurrentEncryptedContent += 1;
    } else {
      try {
        decrypt(row.encryptedContent);
      } catch {
        report.unreadableEncryptedContent += 1;
      }
    }
    if (
      !(row.scheduledAt instanceof Date)
      || !(row.nextAttemptAt instanceof Date)
    ) {
      report.invalidScheduleDates += 1;
    }

    const terminal = ['published', 'canceled', 'failed'].includes(row.status);
    if (terminal && !(row.retentionReviewAt instanceof Date)) {
      report.terminalRowsMissingRetentionReview += 1;
    }
    const invalidState = (
      (row.status === 'pending' && Boolean(row.lockedAt))
      || (row.status === 'processing' && !row.lockedAt)
      || (row.status === 'published' && (!row.publishedAt || !row.publishedMessage || row.lockedAt))
      || (row.status === 'canceled' && (!row.canceledAt || row.publishedMessage || row.lockedAt))
      || (row.status === 'failed' && (!row.lastErrorCode || row.publishedMessage || row.lockedAt))
      || (row.status !== 'published' && Boolean(row.publishedAt))
      || (row.status !== 'canceled' && Boolean(row.canceledAt))
    );
    if (invalidState) report.invalidStateProjections += 1;

    if (row.status === 'published') {
      const message = await Message.findById(row.publishedMessage)
        .select('channel conversation clientMessageId')
        .lean();
      if (
        !message
        || String(message.channel) !== String(row.channel)
        || String(message.conversation) !== String(row.conversation)
        || message.clientMessageId !== row.clientMessageId
      ) {
        report.publishedMessageMismatches += 1;
      }
    }
  }

  if (!execute) return report;
  if (!confirmed) {
    throw new Error(
      'Execution requires --execute --confirm-channel-scheduling-foundation'
    );
  }
  if (process.env.CHAT_PHASE4_CHANNEL_SCHEDULING_ENABLED === 'true') {
    throw new Error(
      'Disable CHAT_PHASE4_CHANNEL_SCHEDULING_ENABLED before migration execution'
    );
  }
  const blockers = [
    'duplicateIdempotencyKeys',
    'invalidChannelConversationLinks',
    'missingCreators',
    'nonCurrentEncryptedContent',
    'unreadableEncryptedContent',
    'invalidScheduleDates',
    'invalidStateProjections',
    'terminalRowsMissingRetentionReview',
    'publishedMessageMismatches',
  ].filter(key => report[key] > 0);
  if (blockers.length) {
    throw new Error(`Channel scheduling migration blocked by: ${blockers.join(', ')}`);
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
  console.error('[channel-scheduling-migration] Failed:', error.message);
  process.exitCode = 1;
});
