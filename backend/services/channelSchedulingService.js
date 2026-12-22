const mongoose = require('mongoose');
const ScheduledChannelPost = require('../models/ScheduledChannelPost');
const { encrypt, decrypt } = require('../utils/encryption');
const { isChatPhase4FeatureEnabled } = require('../utils/chatFeatureFlags');
const { validateTextMessageContent } = require('../utils/messageValidation');
const {
  assertChannelPermission,
  getChannelContext,
  normalizeChannelKey,
  runChannelTransaction,
} = require('./channelFoundationService');
const {
  publishChannelTextPost,
} = require('./channelPostService');
const { normalizeClientMessageId } = require('./orderedMessageCommandService');
const {
  broadcastToActiveConversationMembers,
} = require('./groupRealtimeFanoutService');

const schedulingError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const requireFeature = () => {
  if (!isChatPhase4FeatureEnabled('channelScheduling')) {
    throw schedulingError(404, 'Channel scheduling is not enabled', 'FEATURE_DISABLED');
  }
};
const minLeadMs = () => Math.max(
  5000,
  Number(process.env.CHAT_CHANNEL_SCHEDULE_MIN_LEAD_MS) || 30000
);
const maxAheadMs = () => Math.max(
  60000,
  Number(process.env.CHAT_CHANNEL_SCHEDULE_MAX_AHEAD_MS)
    || 365 * 24 * 60 * 60 * 1000
);
const lockMs = () => Math.max(
  5000,
  Number(process.env.CHAT_CHANNEL_SCHEDULE_LOCK_MS) || 60000
);
const maxAttempts = () => Math.max(
  1,
  Number(process.env.CHAT_CHANNEL_SCHEDULE_MAX_ATTEMPTS) || 10
);
const dispatchBatchSize = () => Math.max(
  1,
  Math.min(100, Number(process.env.CHAT_CHANNEL_SCHEDULE_BATCH_SIZE) || 25)
);
const terminalRetentionReviewAt = now => new Date(
  now.getTime()
  + Math.max(
    1,
    Number(process.env.CHAT_CHANNEL_SCHEDULE_RETENTION_REVIEW_DAYS) || 90
  ) * 24 * 60 * 60 * 1000
);
const normalizeScheduledAt = (value, now = new Date()) => {
  const scheduledAt = new Date(value);
  if (Number.isNaN(scheduledAt.getTime())) {
    throw schedulingError(400, 'A valid scheduledAt value is required', 'INVALID_SCHEDULE_TIME');
  }
  const delay = scheduledAt.getTime() - now.getTime();
  if (delay < minLeadMs() || delay > maxAheadMs()) {
    throw schedulingError(
      400,
      'Scheduled channel post is outside the allowed time window',
      'INVALID_SCHEDULE_TIME'
    );
  }
  return scheduledAt;
};
const normalizeIdentityMode = value => {
  const mode = String(value || 'channel').trim().toLowerCase();
  if (!['channel', 'administrator'].includes(mode)) {
    throw schedulingError(400, 'Posting identity must be channel or administrator', 'INVALID_POSTING_IDENTITY');
  }
  return mode;
};
const normalizeExpectedVersion = value => {
  const version = Number(value);
  if (!Number.isSafeInteger(version) || version < 0) {
    throw schedulingError(400, 'A non-negative expected version is required', 'INVALID_VERSION');
  }
  return version;
};
const safeLimit = value => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return 30;
  return Math.min(100, parsed);
};
const serializeScheduledPost = (row, { includeContent = true } = {}) => ({
  id: row._id,
  channelId: row.channel,
  conversationId: row.conversation,
  createdBy: row.createdBy,
  ...(includeContent
    ? { content: row.encryptedContent ? decrypt(row.encryptedContent) : '' }
    : {}),
  clientMessageId: row.clientMessageId,
  identityMode: row.identityMode,
  silent: Boolean(row.silent),
  scheduledAt: row.scheduledAt,
  status: row.status,
  attempts: row.attempts,
  publishedAt: row.publishedAt,
  canceledAt: row.canceledAt,
  retentionReviewAt: row.retentionReviewAt,
  publishedMessage: row.publishedMessage,
  lastErrorCode: row.lastErrorCode,
  version: row.version,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const scheduleChannelTextPost = async ({
  channelKey,
  actorUserId,
  content,
  clientMessageId,
  identityMode = 'channel',
  silent = false,
  scheduledAt,
}) => {
  requireFeature();
  const safeChannelKey = normalizeChannelKey(channelKey);
  const validation = validateTextMessageContent(content);
  if (validation.error) {
    throw schedulingError(400, validation.error, 'INVALID_CONTENT');
  }
  const safeClientMessageId = normalizeClientMessageId(clientMessageId);
  const safeIdentityMode = normalizeIdentityMode(identityMode);
  if (typeof silent !== 'boolean') {
    throw schedulingError(400, 'silent must be boolean', 'INVALID_SILENT_SETTING');
  }
  const safeScheduledAt = normalizeScheduledAt(scheduledAt);

  return runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey: safeChannelKey,
      userId: actorUserId,
      session,
    });
    assertChannelPermission({ context, permission: 'publishPosts' });
    if (
      safeIdentityMode === 'administrator'
      && !context.channel.signaturesEnabled
    ) {
      throw schedulingError(
        409,
        'Administrator signatures are disabled for this channel',
        'CHANNEL_SIGNATURES_DISABLED'
      );
    }
    const existing = await ScheduledChannelPost.findOne({
      channel: context.channel._id,
      createdBy: context.userId,
      clientMessageId: safeClientMessageId,
    }).select('+encryptedContent').session(session);
    if (existing) {
      const sameCommand = (
        decrypt(existing.encryptedContent) === validation.value
        && existing.identityMode === safeIdentityMode
        && existing.silent === silent
        && existing.scheduledAt.getTime() === safeScheduledAt.getTime()
      );
      if (!sameCommand) {
        throw schedulingError(
          409,
          'Scheduled post idempotency key was used with different data',
          'IDEMPOTENCY_CONFLICT'
        );
      }
      return {
        scheduledPost: serializeScheduledPost(existing),
        idempotentReplay: true,
      };
    }
    const [scheduledPost] = await ScheduledChannelPost.create([{
      channel: context.channel._id,
      conversation: context.conversation._id,
      createdBy: context.userId,
      encryptedContent: encrypt(validation.value),
      clientMessageId: safeClientMessageId,
      identityMode: safeIdentityMode,
      silent,
      scheduledAt: safeScheduledAt,
      status: 'pending',
      nextAttemptAt: safeScheduledAt,
      version: 0,
    }], { session });
    return {
      scheduledPost: serializeScheduledPost(scheduledPost),
      idempotentReplay: false,
    };
  });
};

const listScheduledChannelPosts = async ({
  channelKey,
  actorUserId,
  status = null,
  beforeId = null,
  limit = 30,
}) => {
  requireFeature();
  const context = await getChannelContext({
    channelKey,
    userId: actorUserId,
  });
  assertChannelPermission({ context, permission: 'publishPosts' });
  const pageLimit = safeLimit(limit);
  const statuses = status
    ? String(status).split(',').map(value => value.trim()).filter(Boolean)
    : ['pending', 'processing', 'published', 'canceled', 'failed'];
  if (
    !statuses.length
    || statuses.some(value => !['pending', 'processing', 'published', 'canceled', 'failed'].includes(value))
  ) {
    throw schedulingError(400, 'Invalid scheduled post status', 'INVALID_SCHEDULE_STATUS');
  }
  if (beforeId && !mongoose.isValidObjectId(beforeId)) {
    throw schedulingError(400, 'Invalid scheduled post cursor', 'INVALID_CURSOR');
  }
  const rows = await ScheduledChannelPost.find({
    channel: context.channel._id,
    status: { $in: statuses },
    ...(beforeId ? { _id: { $lt: beforeId } } : {}),
  })
    .select('+encryptedContent')
    .sort({ _id: -1 })
    .limit(pageLimit + 1)
    .lean();
  const hasMore = rows.length > pageLimit;
  const page = rows.slice(0, pageLimit);
  return {
    scheduledPosts: page.map(row => serializeScheduledPost(row)),
    pagination: {
      limit: pageLimit,
      hasMore,
      nextBeforeId: hasMore ? page[page.length - 1]._id : null,
    },
  };
};

const cancelScheduledChannelPost = async ({
  channelKey,
  actorUserId,
  scheduledPostId,
  expectedVersion,
}) => {
  requireFeature();
  if (!mongoose.isValidObjectId(scheduledPostId)) {
    throw schedulingError(400, 'Invalid scheduled post ID', 'INVALID_SCHEDULED_POST');
  }
  const version = normalizeExpectedVersion(expectedVersion);
  return runChannelTransaction(async session => {
    const context = await getChannelContext({
      channelKey,
      userId: actorUserId,
      session,
    });
    assertChannelPermission({ context, permission: 'publishPosts' });
    const row = await ScheduledChannelPost.findOne({
      _id: scheduledPostId,
      channel: context.channel._id,
    }).select('createdBy status version').session(session).lean();
    if (!row) {
      throw schedulingError(404, 'Scheduled channel post not found', 'SCHEDULED_POST_NOT_FOUND');
    }
    const canCancel = String(row.createdBy) === String(context.userId)
      || context.administrator.role === 'owner'
      || context.administrator.permissions?.deletePosts === true;
    if (!canCancel) {
      throw schedulingError(403, 'Not allowed to cancel this scheduled post', 'CHANNEL_PERMISSION_DENIED');
    }
    const canceled = await ScheduledChannelPost.findOneAndUpdate(
      {
        _id: row._id,
        channel: context.channel._id,
        status: 'pending',
        version,
      },
      {
        $set: {
          status: 'canceled',
          canceledAt: new Date(),
          retentionReviewAt: terminalRetentionReviewAt(new Date()),
          lockedAt: null,
          lastErrorCode: '',
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    ).select('+encryptedContent');
    if (!canceled) {
      throw schedulingError(409, 'Scheduled post changed or is already dispatching', 'SCHEDULED_POST_VERSION_CONFLICT');
    }
    return serializeScheduledPost(canceled);
  });
};

const claimDueScheduledPost = async now => ScheduledChannelPost.findOneAndUpdate(
  {
    scheduledAt: { $lte: now },
    nextAttemptAt: { $lte: now },
    $or: [
      { status: 'pending' },
      {
        status: 'processing',
        lockedAt: { $lte: new Date(now.getTime() - lockMs()) },
      },
    ],
  },
  {
    $set: {
      status: 'processing',
      lockedAt: now,
    },
    $inc: {
      attempts: 1,
      version: 1,
    },
  },
  {
    returnDocument: 'after',
    sort: { scheduledAt: 1, _id: 1 },
  }
).select('+encryptedContent');

const dispatchOneScheduledChannelPost = async ({ now = new Date(), io = null } = {}) => {
  requireFeature();
  const claimed = await claimDueScheduledPost(now);
  if (!claimed) return null;
  try {
    const channel = await mongoose.model('Channel').findById(claimed.channel)
      .select('key')
      .lean();
    if (!channel) {
      throw schedulingError(409, 'Scheduled channel no longer exists', 'CHANNEL_NOT_FOUND');
    }
    const result = await publishChannelTextPost({
      channelKey: channel.key,
      actorUserId: claimed.createdBy,
      content: decrypt(claimed.encryptedContent),
      clientMessageId: claimed.clientMessageId,
      identityMode: claimed.identityMode,
      silent: claimed.silent,
    });
    const published = await ScheduledChannelPost.findOneAndUpdate(
      {
        _id: claimed._id,
        status: 'processing',
        lockedAt: claimed.lockedAt,
      },
      {
        $set: {
          status: 'published',
          publishedAt: now,
          retentionReviewAt: terminalRetentionReviewAt(now),
          publishedMessage: result.post.id,
          lockedAt: null,
          lastErrorCode: '',
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after' }
    ).select('+encryptedContent');
    if (!published) {
      throw schedulingError(409, 'Scheduled publish claim was lost', 'SCHEDULE_CLAIM_LOST');
    }
    if (io && !result.idempotentReplay) {
      await broadcastToActiveConversationMembers({
        io,
        conversationId: result.post.conversationId,
        eventName: 'channel:post:receive',
        payload: result.post,
        conversationSequence: result.post.sequence,
      });
    }
    return {
      scheduledPost: serializeScheduledPost(published),
      post: result.post,
      idempotentReplay: result.idempotentReplay,
    };
  } catch (error) {
    const statusCode = Number(error?.statusCode || error?.status);
    const permanentCodes = new Set([
      'CHANNEL_NOT_FOUND',
      'CHANNEL_PERMISSION_DENIED',
      'CHANNEL_SIGNATURES_DISABLED',
      'FEATURE_DISABLED',
      'INVALID_CONTENT',
      'INVALID_POSTING_IDENTITY',
    ]);
    const permanent = permanentCodes.has(error?.code)
      || (
        Number.isInteger(statusCode)
        && statusCode >= 400
        && statusCode < 500
        && statusCode !== 409
      );
    const exhausted = claimed.attempts >= maxAttempts();
    const nextAttemptAt = new Date(
      now.getTime() + Math.min(5 * 60 * 1000, 1000 * (2 ** Math.min(claimed.attempts, 8)))
    );
    await ScheduledChannelPost.updateOne(
      {
        _id: claimed._id,
        status: 'processing',
        lockedAt: claimed.lockedAt,
      },
      {
        $set: {
          status: permanent || exhausted ? 'failed' : 'pending',
          nextAttemptAt,
          lockedAt: null,
          lastErrorCode: String(error?.code || 'CHANNEL_SCHEDULE_DISPATCH_FAILED').slice(0, 100),
          retentionReviewAt: permanent || exhausted
            ? terminalRetentionReviewAt(now)
            : null,
        },
        $inc: { version: 1 },
      }
    );
    return {
      failed: permanent || exhausted,
      retryScheduled: !permanent && !exhausted,
      errorCode: error?.code || null,
    };
  }
};

const dispatchScheduledChannelPosts = async ({
  now = new Date(),
  io = null,
  limit = dispatchBatchSize(),
} = {}) => {
  const safeBatch = Math.max(1, Math.min(dispatchBatchSize(), Number(limit) || 1));
  const results = [];
  for (let index = 0; index < safeBatch; index += 1) {
    const result = await dispatchOneScheduledChannelPost({ now, io });
    if (!result) break;
    results.push(result);
  }
  return results;
};

let dispatcherTimer = null;
let dispatchRunning = false;
const startScheduledChannelPostDispatcher = io => {
  if (!isChatPhase4FeatureEnabled('channelScheduling') || dispatcherTimer) return false;
  const intervalMs = Math.max(
    1000,
    Number(process.env.CHAT_CHANNEL_SCHEDULE_DISPATCH_INTERVAL_MS) || 5000
  );
  dispatcherTimer = setInterval(async () => {
    if (dispatchRunning) return;
    dispatchRunning = true;
    try {
      await dispatchScheduledChannelPosts({ io });
    } catch (error) {
      console.error('[channel-scheduling] Dispatch failed:', error?.message || error);
    } finally {
      dispatchRunning = false;
    }
  }, intervalMs);
  dispatcherTimer.unref?.();
  return true;
};

const stopScheduledChannelPostDispatcher = () => {
  if (dispatcherTimer) clearInterval(dispatcherTimer);
  dispatcherTimer = null;
  dispatchRunning = false;
};

module.exports = {
  cancelScheduledChannelPost,
  dispatchOneScheduledChannelPost,
  dispatchScheduledChannelPosts,
  listScheduledChannelPosts,
  scheduleChannelTextPost,
  startScheduledChannelPostDispatcher,
  stopScheduledChannelPostDispatcher,
};
