const cron = require('node-cron');
const mongoose = require('mongoose');
const Message = require('../models/Message');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatMediaViewReceipt = require('../models/ChatMediaViewReceipt');
const Conversation = require('../models/Conversation');
const ConversationAttention = require('../models/ConversationAttention');
const ConversationPin = require('../models/ConversationPin');
const ConversationTopic = require('../models/ConversationTopic');
const ConversationTopicPin = require('../models/ConversationTopicPin');
const Channel = require('../models/Channel');
const ChannelPostMetric = require('../models/ChannelPostMetric');
const ChannelPostReactionAggregate = require('../models/ChannelPostReactionAggregate');
const ChannelPostView = require('../models/ChannelPostView');
const ChannelPollOptionAggregate = require('../models/ChannelPollOptionAggregate');
const ChannelPostForward = require('../models/ChannelPostForward');
const MessagePollVote = require('../models/MessagePollVote');
const MessageReaction = require('../models/MessageReaction');
const MessageRevision = require('../models/MessageRevision');
const ChannelDiscussionComment = require('../models/ChannelDiscussionComment');
const ChannelDiscussionCommentRevision = require('../models/ChannelDiscussionCommentRevision');
const ChannelPostDiscussionThread = require('../models/ChannelPostDiscussionThread');
const {
  getChannelModerationEvidenceHoldUntil,
} = require('../services/channelModerationService');
const { parsePositiveInt } = require('../utils/cacheStore');
const { availableCleanupLease, tombstoneMediaDue, cleanupTombstoneMedia, deleteRetentionMediaAsset } = require('../services/messageMediaCleanupService');
const { assertMessageRetentionIndexes } = require('../utils/messageRetentionIndexes');
const { recordCleanup } = require('./operationsMonitor');
const { deleteCloudinaryPublicIdAcrossResourceTypes } = require('../utils/cloudinaryCleanup');
const { logError, logWarn } = require('../utils/safeErrorLog');

const MESSAGE_RETENTION_DAYS = parsePositiveInt(process.env.MESSAGE_RETENTION_DAYS, 30);
const MESSAGE_CLEANUP_BATCH_LIMIT = parsePositiveInt(
  process.env.MESSAGE_MEDIA_CLEANUP_BATCH_LIMIT,
  100
);
const MESSAGE_CLEANUP_MAX_BATCHES = parsePositiveInt(
  process.env.MESSAGE_CLEANUP_MAX_BATCHES,
  10
);
const MESSAGE_CLEANUP_LOCK_MS = parsePositiveInt(
  process.env.MESSAGE_CLEANUP_LOCK_MS,
  2 * 60 * 60 * 1000
);
const MESSAGE_CLEANUP_QUERY_MAX_TIME_MS = parsePositiveInt(
  process.env.MESSAGE_CLEANUP_QUERY_MAX_TIME_MS,
  10000
);

let cleanupInProgress = false;
const retentionCleanupEnabled = () => (process.env.MESSAGE_RETENTION_CLEANUP_ENABLED ?? 'true') === 'true';

const buildRetentionDueQuery = (now, legacyCutoff) => ({
  $or: [
    {
      conversation: { $type: 'objectId' },
      expiresAt: { $type: 'date', $lte: now },
    },
    {
      $and: [
        { $or: [{ conversation: null }, { conversation: { $exists: false } }] },
        { createdAt: { $lte: legacyCutoff } },
      ],
    },
  ],
});

const buildRetentionClaimQuery = (now, legacyCutoff, staleLockCutoff) => ({
  $and: [
    buildRetentionDueQuery(now, legacyCutoff),
    availableCleanupLease(staleLockCutoff),
  ],
});

const cleanupClaimedMessage = async (candidate, now, cutoff, staleLockCutoff) => {
  const claimTime = new Date();
  const claimed = await Message.findOneAndUpdate(
    {
      _id: candidate._id,
      ...buildRetentionClaimQuery(now, cutoff, staleLockCutoff),
    },
    { $set: { cleanupStartedAt: claimTime } },
    { returnDocument: 'after' }
  )
    .select('+cleanupStartedAt cloudinaryPublicId mediaAsset conversation topic channel')
    .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);

  if (!claimed) return false;

  try {
    if (claimed.channel) {
      const evidenceHoldUntil = await getChannelModerationEvidenceHoldUntil({
        messageId: claimed._id,
      });
      if (evidenceHoldUntil) {
        await Message.updateOne(
          {
            _id: claimed._id,
            cleanupStartedAt: claimTime,
          },
          { $set: { cleanupStartedAt: evidenceHoldUntil } }
        ).maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
        return false;
      }
    }
    if (claimed.cloudinaryPublicId) {
      await deleteCloudinaryPublicIdAcrossResourceTypes(claimed.cloudinaryPublicId, { requireConfirmation: true });
    }
    let asset = null;
    if (claimed.mediaAsset) {
      asset = await ChatMediaAsset.findById(claimed.mediaAsset).select('storageKey storageProvider message').maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
      await deleteRetentionMediaAsset(asset, claimed._id);
    }
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const sharedPin = await ConversationPin.findOneAndDelete({
          message: claimed._id,
          scope: 'conversation',
        }, { session }).lean();
        if (sharedPin) {
          const conversationUpdate = await Conversation.updateOne(
            {
              _id: sharedPin.conversation,
              groupPinsCount: { $gt: 0 },
            },
            {
              $inc: {
                groupPinsVersion: 1,
                groupPinsCount: -1,
              },
            },
            { session, maxTimeMS: MESSAGE_CLEANUP_QUERY_MAX_TIME_MS }
          );
          if (conversationUpdate.modifiedCount !== 1) {
            throw new Error('Group pin counter diverged during message retention cleanup');
          }
        }
        await ConversationPin.deleteMany({
          message: claimed._id,
        }).session(session).maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);

        let topicPin = null;
        if (claimed.topic) {
          topicPin = await ConversationTopicPin.findOneAndDelete({
            topic: claimed.topic,
            message: claimed._id,
          }, { session }).lean();
        }
        const removed = await Message.deleteOne({
          _id: claimed._id,
          cleanupStartedAt: claimTime,
          ...buildRetentionDueQuery(now, cutoff),
        }).session(session).maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
        if (removed.deletedCount !== 1) {
          throw new Error('Message retention cleanup claim was lost');
        }
        if (claimed.topic) {
          const previous = await Message.findOne({
            topic: claimed.topic,
          })
            .select('createdAt')
            .sort({ topicSequence: -1, _id: -1 })
            .session(session)
            .lean()
            .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
          const topicUpdate = await ConversationTopic.updateOne(
            {
              _id: claimed.topic,
              conversation: claimed.conversation,
              messageCount: { $gt: 0 },
              ...(topicPin ? { pinCount: { $gt: 0 } } : {}),
            },
            {
              $set: { lastMessageAt: previous?.createdAt || null },
              $inc: {
                messageCount: -1,
                ...(topicPin ? { pinsVersion: 1, pinCount: -1 } : {}),
              },
            },
            { session, maxTimeMS: MESSAGE_CLEANUP_QUERY_MAX_TIME_MS }
          );
          if (topicUpdate.modifiedCount !== 1) {
            throw new Error('Topic counters diverged during message retention cleanup');
          }
        }
        if (claimed.channel) {
          const previousChannelPost = await Message.findOne({
            channel: claimed.channel,
          })
            .select('createdAt')
            .sort({ channelPostNumber: -1, _id: -1 })
            .session(session)
            .lean()
            .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
          const channelUpdate = await Channel.updateOne(
            {
              _id: claimed.channel,
              conversation: claimed.conversation,
              postCount: { $gt: 0 },
            },
            {
              $set: {
                lastPublishedAt: previousChannelPost?.createdAt || null,
              },
              $inc: { postCount: -1 },
            },
            { session, maxTimeMS: MESSAGE_CLEANUP_QUERY_MAX_TIME_MS }
          );
          if (channelUpdate.modifiedCount !== 1) {
            throw new Error('Channel post counters diverged during message retention cleanup');
          }
        }
        await ChatMessageSearchIndex.deleteOne({ message: claimed._id })
          .session(session)
          .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
        await ChatMediaViewReceipt.deleteMany({ message: claimed._id })
          .session(session)
          .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
        await ConversationAttention.deleteMany({ message: claimed._id })
          .session(session)
          .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
        await ChannelPostMetric.deleteOne({ message: claimed._id })
          .session(session)
          .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
        await ChannelPostReactionAggregate.deleteMany({ message: claimed._id })
          .session(session)
          .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
        await ChannelPostView.deleteMany({ message: claimed._id })
          .session(session)
          .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
        await ChannelPollOptionAggregate.deleteMany({ message: claimed._id })
          .session(session)
          .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
        await MessagePollVote.deleteMany({ message: claimed._id })
          .session(session)
          .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
        await ChannelPostForward.deleteMany({ sourceMessage: claimed._id })
          .session(session)
          .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
        await MessageReaction.deleteMany({ message: claimed._id })
          .session(session)
          .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
        await MessageRevision.deleteMany({ message: claimed._id })
          .session(session)
          .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
        const discussionThreads = await ChannelPostDiscussionThread.find({
          sourceMessage: claimed._id,
        }).select('_id').session(session).lean();
        const discussionThreadIds = discussionThreads.map(thread => thread._id);
        if (discussionThreadIds.length) {
          await ChannelDiscussionCommentRevision.deleteMany({
            thread: { $in: discussionThreadIds },
          })
            .session(session)
            .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
          await ChannelDiscussionComment.deleteMany({
            thread: { $in: discussionThreadIds },
          })
            .session(session)
            .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
          await ChannelPostDiscussionThread.deleteMany({
            _id: { $in: discussionThreadIds },
          })
            .session(session)
            .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
        }
        if (asset) {
          await ChatMediaAsset.deleteOne({
            _id: asset._id,
            message: claimed._id,
          })
            .session(session)
            .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS);
        }
      });
    } finally {
      await session.endSession();
    }
    return true;
  } catch (error) {
    await Message.updateOne(
      { _id: claimed._id, cleanupStartedAt: claimTime },
      { $set: { cleanupStartedAt: null } }
    ).maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS).catch(() => {});
    throw error;
  }
};

const cleanupDeletedMediaAssets = async () => {
  const tombstones = await Message.find(tombstoneMediaDue())
    .select('_id').limit(MESSAGE_CLEANUP_BATCH_LIMIT).maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS).lean();
  let failed = 0;
  for (const tombstone of tombstones) {
    try {
      await cleanupTombstoneMedia(tombstone._id);
    } catch (error) {
      failed += 1;
      logError('[message-cleanup] Tombstone media cleanup failed:', error);
    }
  }
  return failed;
};

const runCleanup = async () => {
  if (!retentionCleanupEnabled()) return { skipped: true, cleaned: 0, failed: 0 };
  if (cleanupInProgress) {
    logWarn('[message-cleanup] Previous retention cleanup is still active; skipping overlap.');
    return { skipped: true, cleaned: 0, failed: 0 };
  }

  cleanupInProgress = true;
  let cleaned = 0;
  let failed = 0;

  try {
    assertMessageRetentionIndexes(await Message.collection.indexes({
      maxTimeMS: MESSAGE_CLEANUP_QUERY_MAX_TIME_MS,
    }));
    failed += await cleanupDeletedMediaAssets();
    const cutoff = new Date(Date.now() - MESSAGE_RETENTION_DAYS * 24 * 60 * 60 * 1000);

    for (let batch = 0; batch < MESSAGE_CLEANUP_MAX_BATCHES; batch += 1) {
      const staleLockCutoff = new Date(Date.now() - MESSAGE_CLEANUP_LOCK_MS);
      const now = new Date();
      const candidates = await Message.find(buildRetentionClaimQuery(now, cutoff, staleLockCutoff))
        .select('_id')
        .sort({ createdAt: 1, _id: 1 })
        .limit(MESSAGE_CLEANUP_BATCH_LIMIT)
        .maxTimeMS(MESSAGE_CLEANUP_QUERY_MAX_TIME_MS)
        .lean();

      if (!candidates.length) break;

      for (const candidate of candidates) {
        try {
          if (await cleanupClaimedMessage(candidate, now, cutoff, staleLockCutoff)) cleaned += 1;
        } catch (error) {
          failed += 1;
          logError('[message-cleanup] Failed to clean a claimed message:', error);
        }
      }

      if (candidates.length < MESSAGE_CLEANUP_BATCH_LIMIT) break;
    }

    recordCleanup(failed ? 'failed' : 'ok');
    return { skipped: false, cleaned, failed };
  } catch (error) {
    recordCleanup(error?.code === 'MESSAGE_TTL_CONFLICT' ? 'ttl' :
      error?.code === 'MESSAGE_RETENTION_INDEX_MISSING' ? 'indexes' : 'failed');
    logError('[message-cleanup] Retention cleanup failed:', error);
    return { skipped: false, cleaned, failed: failed + 1 };
  } finally {
    cleanupInProgress = false;
  }
};

const cleanupExpiredMessages = () => {
  if (!retentionCleanupEnabled()) {
    recordCleanup('disabled');
    return false;
  }
  runCleanup().catch((error) => logError('[message-cleanup] Startup cleanup failed:', error));
  cron.schedule('17 * * * *', () => {
    runCleanup().catch((error) => logError('[message-cleanup] Scheduled cleanup failed:', error));
  });
  return true;
};

module.exports = cleanupExpiredMessages;
module.exports.runCleanup = runCleanup;
module.exports.buildRetentionDueQuery = buildRetentionDueQuery;
module.exports.buildRetentionClaimQuery = buildRetentionClaimQuery;
module.exports.cleanupClaimedMessage = cleanupClaimedMessage;
module.exports.cleanupDeletedMediaAssets = cleanupDeletedMediaAssets;
