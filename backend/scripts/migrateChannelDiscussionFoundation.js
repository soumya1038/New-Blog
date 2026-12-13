#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const Channel = require('../models/Channel');
const ChannelDiscussionComment = require('../models/ChannelDiscussionComment');
const ChannelDiscussionCommentRevision = require('../models/ChannelDiscussionCommentRevision');
const ChannelDiscussionLink = require('../models/ChannelDiscussionLink');
const ChannelPostDiscussionThread = require('../models/ChannelPostDiscussionThread');
const Conversation = require('../models/Conversation');
const Group = require('../models/Group');
const Message = require('../models/Message');
const User = require('../models/User');
const { decrypt, isCurrentEncryption } = require('../utils/encryption');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-channel-discussion-foundation');
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const duplicateCount = async (model, match, groupId) => {
  const rows = await model.aggregate([
    { $match: match },
    { $group: { _id: groupId, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};

const runAudit = async () => {
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    linksScanned: 0,
    threadsScanned: 0,
    commentsScanned: 0,
    revisionsScanned: 0,
    duplicateActiveChannelLinks: await duplicateCount(
      ChannelDiscussionLink,
      { status: 'active' },
      '$channel'
    ),
    duplicateActiveGroupLinks: await duplicateCount(
      ChannelDiscussionLink,
      { status: 'active' },
      '$group'
    ),
    duplicateThreadKeys: await duplicateCount(
      ChannelPostDiscussionThread,
      {},
      '$key'
    ),
    duplicateSourceThreads: await duplicateCount(
      ChannelPostDiscussionThread,
      {},
      '$sourceMessage'
    ),
    duplicateChannelPostThreads: await duplicateCount(
      ChannelPostDiscussionThread,
      {},
      { channel: '$channel', postNumber: '$postNumber' }
    ),
    duplicateThreadSequences: await duplicateCount(
      ChannelDiscussionComment,
      {},
      { thread: '$thread', sequence: '$threadSequence' }
    ),
    duplicateGroupSequences: await duplicateCount(
      ChannelDiscussionComment,
      {},
      { conversation: '$groupConversation', sequence: '$groupSequence' }
    ),
    duplicateRevisionVersions: await duplicateCount(
      ChannelDiscussionCommentRevision,
      {},
      { comment: '$comment', version: '$version' }
    ),
    invalidLinkReferences: 0,
    invalidLinkStateProjections: 0,
    invalidThreadReferences: 0,
    invalidThreadKeys: 0,
    invalidThreadStateProjections: 0,
    invalidThreadCounters: 0,
    invalidThreadLastCommentAt: 0,
    invalidCommentReferences: 0,
    invalidCommentSequences: 0,
    invalidCommentStateProjections: 0,
    missingActiveCommentAuthors: 0,
    nonCurrentCommentEncryption: 0,
    unreadableCommentEncryption: 0,
    invalidReplyReferences: 0,
    missingRevisionHistory: 0,
    invalidRevisionReferences: 0,
    nonCurrentRevisionEncryption: 0,
    unreadableRevisionEncryption: 0,
    migrated: {
      linksInferredFromLegacyGroups: 0,
      threadsInferredFromPosts: 0,
      commentsCopiedFromMessages: 0,
      plaintextCommentsCopied: 0,
      countersRewritten: 0,
      recordsDeleted: 0,
    },
  };

  const linkCursor = ChannelDiscussionLink.find({})
    .sort({ _id: 1 })
    .cursor();
  for await (const link of linkCursor) {
    report.linksScanned += 1;
    const [channel, channelConversation, group, groupConversation] = await Promise.all([
      Channel.findById(link.channel).lean(),
      Conversation.findOne({
        _id: link.channelConversation,
        type: 'channel',
      }).lean(),
      Group.findById(link.group).lean(),
      Conversation.findOne({
        _id: link.groupConversation,
        type: 'group',
        legacyGroup: link.group,
      }).lean(),
    ]);
    if (
      !channel
      || String(channel.conversation) !== String(link.channelConversation)
      || !channelConversation
      || !group
      || !groupConversation
    ) {
      report.invalidLinkReferences += 1;
    }
    const invalidState = (
      (link.status === 'active' && Boolean(link.unlinkedAt))
      || (link.status === 'unlinked' && !link.unlinkedAt)
      || !link.linkedAt
    );
    if (invalidState) report.invalidLinkStateProjections += 1;
  }

  const threadCursor = ChannelPostDiscussionThread.find({})
    .sort({ _id: 1 })
    .cursor();
  for await (const thread of threadCursor) {
    report.threadsScanned += 1;
    const [link, channel, channelConversation, group, groupConversation, sourceMessage] =
      await Promise.all([
        ChannelDiscussionLink.findById(thread.discussionLink).lean(),
        Channel.findById(thread.channel).lean(),
        Conversation.findOne({
          _id: thread.channelConversation,
          type: 'channel',
        }).lean(),
        Group.findById(thread.group).lean(),
        Conversation.findOne({
          _id: thread.groupConversation,
          type: 'group',
          legacyGroup: thread.group,
        }).lean(),
        Message.findOne({
          _id: thread.sourceMessage,
          channel: thread.channel,
          conversation: thread.channelConversation,
          channelPostNumber: thread.postNumber,
        }).lean(),
      ]);
    if (
      !link
      || String(link.channel) !== String(thread.channel)
      || String(link.channelConversation) !== String(thread.channelConversation)
      || String(link.group) !== String(thread.group)
      || String(link.groupConversation) !== String(thread.groupConversation)
      || !channel
      || String(channel.conversation) !== String(thread.channelConversation)
      || !channelConversation
      || !group
      || !groupConversation
      || !sourceMessage
    ) {
      report.invalidThreadReferences += 1;
    }
    if (!uuidPattern.test(thread.key || '')) {
      report.invalidThreadKeys += 1;
    }
    const shouldBeOpen = Boolean(
      link
      && link.status === 'active'
      && sourceMessage
      && !sourceMessage.deletedForEveryone
    );
    if (
      (shouldBeOpen && thread.status !== 'open')
      || (!shouldBeOpen && thread.status !== 'closed')
    ) {
      report.invalidThreadStateProjections += 1;
    }
    const [commentCount, latestComment] = await Promise.all([
      ChannelDiscussionComment.countDocuments({ thread: thread._id }),
      ChannelDiscussionComment.findOne({ thread: thread._id })
        .sort({ threadSequence: -1, _id: -1 })
        .select('threadSequence createdAt')
        .lean(),
    ]);
    if (
      thread.commentCount !== commentCount
      || Number(latestComment?.threadSequence || 0) !== commentCount
    ) {
      report.invalidThreadCounters += 1;
    }
    const expectedLastCommentAt = latestComment?.createdAt
      ? new Date(latestComment.createdAt).getTime()
      : null;
    const actualLastCommentAt = thread.lastCommentAt
      ? new Date(thread.lastCommentAt).getTime()
      : null;
    if (actualLastCommentAt !== expectedLastCommentAt) {
      report.invalidThreadLastCommentAt += 1;
    }
  }

  const commentCursor = ChannelDiscussionComment.find({})
    .select('+encryptedContent +deletedBy')
    .sort({ _id: 1 })
    .cursor();
  for await (const comment of commentCursor) {
    report.commentsScanned += 1;
    const [thread, group, groupConversation] = await Promise.all([
      ChannelPostDiscussionThread.findById(comment.thread).lean(),
      Group.findById(comment.group).lean(),
      Conversation.findOne({
        _id: comment.groupConversation,
        type: 'group',
        legacyGroup: comment.group,
      }).lean(),
    ]);
    if (
      !thread
      || String(thread.group) !== String(comment.group)
      || String(thread.groupConversation) !== String(comment.groupConversation)
      || !group
      || !groupConversation
    ) {
      report.invalidCommentReferences += 1;
    }
    if (
      !Number.isSafeInteger(comment.threadSequence)
      || comment.threadSequence < 1
      || !Number.isSafeInteger(comment.groupSequence)
      || comment.groupSequence < 1
      || (
        groupConversation
        && comment.groupSequence > Number(groupConversation.lastSequence || 0)
      )
    ) {
      report.invalidCommentSequences += 1;
    }
    if (
      (comment.deleted && !comment.deletedAt)
      || (!comment.deleted && (comment.deletedAt || comment.deletedBy))
    ) {
      report.invalidCommentStateProjections += 1;
    }
    if (!comment.deleted && !await User.exists({ _id: comment.author })) {
      report.missingActiveCommentAuthors += 1;
    }
    if (!isCurrentEncryption(comment.encryptedContent)) {
      report.nonCurrentCommentEncryption += 1;
    } else {
      try {
        decrypt(comment.encryptedContent);
      } catch {
        report.unreadableCommentEncryption += 1;
      }
    }
    if (comment.replyTo) {
      const parent = await ChannelDiscussionComment.findOne({
        _id: comment.replyTo,
        thread: comment.thread,
        threadSequence: { $lt: comment.threadSequence },
      }).lean();
      if (!parent) report.invalidReplyReferences += 1;
    }
    const revisionCount = await ChannelDiscussionCommentRevision.countDocuments({
      comment: comment._id,
    });
    if (revisionCount !== comment.version) {
      report.missingRevisionHistory += 1;
    }
  }

  const revisionCursor = ChannelDiscussionCommentRevision.find({})
    .select('+previousEncryptedContent +editedBy')
    .sort({ _id: 1 })
    .cursor();
  for await (const revision of revisionCursor) {
    report.revisionsScanned += 1;
    const [thread, comment] = await Promise.all([
      ChannelPostDiscussionThread.findById(revision.thread).lean(),
      ChannelDiscussionComment.findById(revision.comment).lean(),
    ]);
    if (
      !thread
      || !comment
      || String(comment.thread) !== String(revision.thread)
      || revision.version > Number(comment?.version || 0)
    ) {
      report.invalidRevisionReferences += 1;
    }
    if (!isCurrentEncryption(revision.previousEncryptedContent)) {
      report.nonCurrentRevisionEncryption += 1;
    } else {
      try {
        decrypt(revision.previousEncryptedContent);
      } catch {
        report.unreadableRevisionEncryption += 1;
      }
    }
  }

  if (!execute) return report;
  if (!confirmed) {
    throw new Error(
      'Execution requires --execute --confirm-channel-discussion-foundation'
    );
  }
  if (process.env.CHAT_PHASE4_CHANNEL_DISCUSSIONS_ENABLED === 'true') {
    throw new Error(
      'Disable CHAT_PHASE4_CHANNEL_DISCUSSIONS_ENABLED before migration execution'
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
      `Channel discussion migration blocked by: ${blockers.join(', ')}`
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
  console.error('[channel-discussion-migration] Failed:', error.message);
  process.exitCode = 1;
});
