const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotReport = require('../models/BotReport');
const BotSandboxGrant = require('../models/BotSandboxGrant');
const BotTeamMember = require('../models/BotTeamMember');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const User = require('../models/User');
const {
  BOT_REPORT_CATEGORIES,
} = require('../models/BotReport');
const {
  decrypt,
  encrypt,
} = require('../utils/encryption');
const {
  isChatPhase7FeatureEnabled,
} = require('../utils/chatFeatureFlags');
const {
  instrumentChatOperation,
} = require('../utils/chatOperationalTelemetry');
const {
  botError,
  getBotContext,
  retentionDate,
  runBotTransaction,
  writeAudit,
} = require('./botFoundationService');

const GOVERNANCE_ROLES = Object.freeze(['owner', 'administrator']);
const REVIEW_STATUSES = Object.freeze(['approved', 'rejected']);
const REPORT_REVIEW_STATUSES = Object.freeze([
  'reviewing',
  'actioned',
  'dismissed',
]);
const REPORT_BOT_ACTIONS = Object.freeze(['none', 'suspend', 'restore']);

const governanceEnabled = () =>
  isChatPhase7FeatureEnabled('botGovernance');
const requireFeature = () => {
  if (!governanceEnabled()) {
    throw botError(
      404,
      'Bot governance controls are not enabled',
      'FEATURE_DISABLED'
    );
  }
};
const idsEqual = (left, right) => (
  String(left?._id || left || '') === String(right?._id || right || '')
);
const normalizeObjectId = (value, label) => {
  if (!mongoose.isValidObjectId(value)) {
    throw botError(400, `Invalid ${label}`, 'INVALID_OBJECT_ID');
  }
  return new mongoose.Types.ObjectId(String(value));
};
const normalizeReason = (value, {
  required = false,
  maximum = 500,
  label = 'Reason',
} = {}) => {
  const reason = String(value || '').trim();
  if ((required && !reason) || reason.length > maximum) {
    throw botError(
      400,
      `${label} must be ${required ? '1-' : '0-'}${maximum} characters`,
      'INVALID_REASON'
    );
  }
  return reason;
};
const normalizeExpectedVersion = value => {
  const version = Number(value);
  if (!Number.isSafeInteger(version) || version < 0) {
    throw botError(
      400,
      'A non-negative expected version is required',
      'INVALID_VERSION'
    );
  }
  return version;
};
const safeLimit = (value, fallback = 50, maximum = 200) => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return fallback;
  return Math.min(maximum, parsed);
};
const encodeCursor = id => Buffer.from(
  JSON.stringify({ id: String(id) }),
  'utf8'
).toString('base64url');
const decodeCursor = value => {
  if (!value) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(String(value), 'base64url').toString('utf8')
    );
    return normalizeObjectId(parsed?.id, 'cursor');
  } catch (error) {
    throw botError(400, 'Invalid cursor', 'INVALID_CURSOR');
  }
};
const getPepper = () => {
  const pepper = String(process.env.CHAT_BOT_TOKEN_PEPPER || '');
  if (pepper.length < 32) {
    throw botError(
      503,
      'Bot governance hashing is not configured',
      'BOT_GOVERNANCE_HASH_NOT_CONFIGURED'
    );
  }
  return pepper;
};
const governanceHash = value => crypto
  .createHmac('sha256', getPepper())
  .update(String(value), 'utf8')
  .digest('hex');

const assertBotOperational = bot => {
  if (!bot || bot.status !== 'active') {
    throw botError(403, 'Bot is not active', 'BOT_NOT_ACTIVE');
  }
  if (
    governanceEnabled()
    && bot.environment === 'production'
    && bot.reviewStatus !== 'approved'
  ) {
    throw botError(
      403,
      'Production bot review approval is required',
      'BOT_REVIEW_REQUIRED'
    );
  }
  return bot;
};

const hasActiveSandboxGrant = async ({
  bot,
  userId = null,
  conversationId = null,
  conversationType = '',
  session = null,
}) => {
  const now = new Date();
  const queryOptions = session ? { session } : {};
  const groupTarget = ['group', 'forum'].includes(conversationType);
  if (!groupTarget && userId) {
    const team = await BotTeamMember.exists({
      bot: bot._id,
      user: userId,
      status: 'active',
    }).session(session);
    if (team) return true;
  }
  const targets = [];
  if (conversationId && (groupTarget || !userId)) {
    targets.push({ targetConversation: conversationId });
  }
  if (userId && !groupTarget) targets.push({ targetUser: userId });
  if (!targets.length) return false;
  return Boolean(await BotSandboxGrant.exists({
    bot: bot._id,
    status: 'active',
    expiresAt: { $gt: now },
    $or: targets,
  }, queryOptions));
};

const assertBotTargetAllowed = async ({
  bot,
  userId = null,
  conversationId = null,
  conversationType = '',
  session = null,
}) => {
  assertBotOperational(bot);
  if (!governanceEnabled() || bot.environment !== 'test') return true;
  if (await hasActiveSandboxGrant({
    bot,
    userId,
    conversationId,
    conversationType,
    session,
  })) {
    return true;
  }
  throw botError(
    403,
    'Test bot target is outside its sandbox',
    'BOT_SANDBOX_TARGET_REQUIRED'
  );
};

const normalizeGrantExpiry = durationSeconds => {
  const parsed = Number(durationSeconds ?? 7 * 24 * 60 * 60);
  const minimum = 5 * 60;
  const maximum = 30 * 24 * 60 * 60;
  if (
    !Number.isSafeInteger(parsed)
    || parsed < minimum
    || parsed > maximum
  ) {
    throw botError(
      400,
      'Sandbox duration must be 300-2592000 seconds',
      'BOT_SANDBOX_DURATION_INVALID'
    );
  }
  return new Date(Date.now() + parsed * 1000);
};
const serializeGrant = grant => ({
  grant_id: grant.grantId,
  target_type: grant.targetType,
  target_user_id: grant.targetUser ? String(grant.targetUser) : null,
  target_conversation_id: grant.targetConversation
    ? String(grant.targetConversation)
    : null,
  status: grant.status,
  expires_at: grant.expiresAt,
  revoked_at: grant.revokedAt,
  version: grant.version,
  created_at: grant.createdAt,
  updated_at: grant.updatedAt,
});

const putBotSandboxGrant = async ({
  botId,
  actorUserId,
  targetType,
  targetId,
  durationSeconds,
}) => {
  requireFeature();
  if (!['user', 'conversation'].includes(targetType)) {
    throw botError(
      400,
      'Sandbox target type must be user or conversation',
      'BOT_SANDBOX_TARGET_INVALID'
    );
  }
  const targetObjectId = normalizeObjectId(targetId, 'sandbox target');
  const expiresAt = normalizeGrantExpiry(durationSeconds);
  return runBotTransaction(async session => {
    const { bot } = await getBotContext({
      botId,
      userId: actorUserId,
      allowedRoles: GOVERNANCE_ROLES,
      session,
    });
    if (bot.environment !== 'test') {
      throw botError(
        409,
        'Sandbox grants apply only to test bots',
        'BOT_SANDBOX_ENVIRONMENT_REQUIRED'
      );
    }
    if (targetType === 'user') {
      const user = await User.findOne({
        _id: targetObjectId,
        isActive: true,
      }).session(session);
      if (!user) {
        throw botError(
          404,
          'Sandbox user not found',
          'BOT_SANDBOX_TARGET_NOT_FOUND'
        );
      }
    } else {
      const conversation = await Conversation.findOne({
        _id: targetObjectId,
        type: { $in: ['group', 'forum'] },
        status: 'active',
      }).session(session);
      if (!conversation) {
        throw botError(
          404,
          'Sandbox group conversation not found',
          'BOT_SANDBOX_TARGET_NOT_FOUND'
        );
      }
    }
    const targetField = targetType === 'user'
      ? 'targetUser'
      : 'targetConversation';
    let grant = await BotSandboxGrant.findOne({
      bot: bot._id,
      [targetField]: targetObjectId,
    }).session(session);
    if (!grant) {
      [grant] = await BotSandboxGrant.create([{
        grantId: crypto.randomUUID(),
        bot: bot._id,
        targetType,
        [targetField]: targetObjectId,
        createdBy: actorUserId,
        expiresAt,
        retentionReviewAt: retentionDate(),
      }], { session });
    } else {
      grant = await BotSandboxGrant.findOneAndUpdate(
        { _id: grant._id, version: grant.version },
        {
          $set: {
            status: 'active',
            expiresAt,
            revokedAt: null,
            revokedBy: null,
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session }
      );
    }
    await writeAudit({
      bot: bot._id,
      action: 'sandbox_grant_created',
      actorUser: actorUserId,
      nextState: `${targetType}:active:v${grant.version}`,
      session,
    });
    return serializeGrant(grant);
  });
};

const listBotSandboxGrants = async ({
  botId,
  userId,
  cursor,
  limit,
}) => {
  requireFeature();
  const { bot } = await getBotContext({
    botId,
    userId,
    allowedRoles: GOVERNANCE_ROLES,
  });
  const cursorId = decodeCursor(cursor);
  const pageLimit = safeLimit(limit);
  const rows = await BotSandboxGrant.find({
    bot: bot._id,
    ...(cursorId ? { _id: { $lt: cursorId } } : {}),
  })
    .select('+targetUser')
    .sort({ _id: -1 })
    .limit(pageLimit + 1);
  const hasMore = rows.length > pageLimit;
  const items = rows.slice(0, pageLimit);
  return {
    items: items.map(serializeGrant),
    next_cursor: hasMore
      ? encodeCursor(items[items.length - 1]._id)
      : null,
  };
};

const revokeBotSandboxGrant = async ({
  botId,
  grantId,
  actorUserId,
  expectedVersion,
}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedVersion);
  return runBotTransaction(async session => {
    const { bot } = await getBotContext({
      botId,
      userId: actorUserId,
      allowedRoles: GOVERNANCE_ROLES,
      session,
    });
    const current = await BotSandboxGrant.findOne({
      bot: bot._id,
      grantId,
    })
      .select('+targetUser')
      .session(session);
    if (!current) {
      throw botError(
        404,
        'Sandbox grant not found',
        'BOT_SANDBOX_GRANT_NOT_FOUND'
      );
    }
    if (current.status === 'revoked') return serializeGrant(current);
    const grant = await BotSandboxGrant.findOneAndUpdate(
      { _id: current._id, status: 'active', version },
      {
        $set: {
          status: 'revoked',
          revokedAt: new Date(),
          revokedBy: actorUserId,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    ).select('+targetUser');
    if (!grant) {
      throw botError(
        409,
        'Sandbox grant version changed',
        'BOT_SANDBOX_VERSION_CONFLICT'
      );
    }
    await writeAudit({
      bot: bot._id,
      action: 'sandbox_grant_revoked',
      actorUser: actorUserId,
      previousState: `active:v${version}`,
      nextState: `revoked:v${grant.version}`,
      session,
    });
    return serializeGrant(grant);
  });
};

const submitBotReview = async ({
  botId,
  userId,
  expectedVersion,
}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedVersion);
  return runBotTransaction(async session => {
    const { bot } = await getBotContext({
      botId,
      userId,
      allowedRoles: ['owner'],
      session,
    });
    if (bot.environment !== 'production') {
      throw botError(
        409,
        'Only production bots require release review',
        'BOT_REVIEW_ENVIRONMENT_REQUIRED'
      );
    }
    if (bot.reviewStatus === 'approved') {
      throw botError(
        409,
        'Bot is already approved',
        'BOT_REVIEW_ALREADY_APPROVED'
      );
    }
    const updated = await BotAccount.findOneAndUpdate(
      { _id: bot._id, version },
      {
        $set: {
          reviewStatus: 'pending',
          reviewReason: '',
          reviewSubmittedAt: new Date(),
          reviewedAt: null,
          reviewedBy: null,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    );
    if (!updated) {
      throw botError(
        409,
        'Bot version changed',
        'BOT_VERSION_CONFLICT'
      );
    }
    await writeAudit({
      bot: bot._id,
      action: 'review_submitted',
      actorUser: userId,
      previousState: `${bot.reviewStatus}:v${version}`,
      nextState: `pending:v${updated.version}`,
      session,
    });
    return {
      bot_id: updated.botId,
      review_status: updated.reviewStatus,
      review_submitted_at: updated.reviewSubmittedAt,
      version: updated.version,
    };
  });
};

const reviewBotRelease = async ({
  botId,
  administratorUserId,
  reviewStatus,
  reason,
  expectedVersion,
}) => {
  requireFeature();
  if (!REVIEW_STATUSES.includes(reviewStatus)) {
    throw botError(
      400,
      'Review status must be approved or rejected',
      'BOT_REVIEW_STATUS_INVALID'
    );
  }
  const version = normalizeExpectedVersion(expectedVersion);
  const safeReason = normalizeReason(reason, {
    required: reviewStatus === 'rejected',
  });
  return runBotTransaction(async session => {
    const bot = await BotAccount.findOne({
      botId: String(botId || '').trim().toLowerCase(),
      status: { $ne: 'deleted' },
      environment: 'production',
    })
      .select('+reviewReason +reviewedBy')
      .session(session);
    if (!bot) {
      throw botError(404, 'Production bot not found', 'BOT_NOT_FOUND');
    }
    if (bot.reviewStatus !== 'pending') {
      throw botError(
        409,
        'Bot does not have a pending review',
        'BOT_REVIEW_NOT_PENDING'
      );
    }
    const updated = await BotAccount.findOneAndUpdate(
      { _id: bot._id, version, reviewStatus: 'pending' },
      {
        $set: {
          reviewStatus,
          reviewReason: safeReason,
          reviewedAt: new Date(),
          reviewedBy: administratorUserId,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    );
    if (!updated) {
      throw botError(
        409,
        'Bot review version changed',
        'BOT_VERSION_CONFLICT'
      );
    }
    await writeAudit({
      bot: bot._id,
      action: reviewStatus === 'approved'
        ? 'review_approved'
        : 'review_rejected',
      actorUser: administratorUserId,
      previousState: `pending:v${version}`,
      nextState: `${reviewStatus}:v${updated.version}`,
      reason: safeReason,
      session,
    });
    return {
      bot_id: updated.botId,
      review_status: updated.reviewStatus,
      reviewed_at: updated.reviewedAt,
      version: updated.version,
    };
  });
};

const normalizeReportDetails = value =>
  normalizeReason(value, {
    required: false,
    maximum: 2000,
    label: 'Report details',
  });
const serializeReport = (report, {
  includeSensitive = false,
} = {}) => ({
  report_id: report.reportId,
  bot_id: report.bot?.botId || null,
  bot_username: report.bot?.username || null,
  category: report.category,
  conversation_id: report.conversation
    ? String(report.conversation)
    : null,
  message_id: report.message ? String(report.message) : null,
  status: report.status,
  version: report.version,
  created_at: report.createdAt,
  updated_at: report.updatedAt,
  ...(includeSensitive
    ? {
      reporter_user_id: report.reporter
        ? String(report.reporter)
        : null,
      details: decrypt(report.detailsEncrypted),
      resolution: decrypt(report.resolutionEncrypted),
      reviewer_user_id: report.reviewer
        ? String(report.reviewer)
        : null,
      bot_action: report.botAction || 'none',
      decided_at: report.decidedAt,
    }
    : {}),
});

const reportBot = async ({
  botId,
  reporterUserId,
  category,
  details,
  conversationId = null,
  messageId = null,
}) => {
  requireFeature();
  if (!BOT_REPORT_CATEGORIES.includes(category)) {
    throw botError(
      400,
      'Unknown bot report category',
      'BOT_REPORT_CATEGORY_INVALID'
    );
  }
  const safeDetails = normalizeReportDetails(details);
  const bot = await BotAccount.findOne({
    botId: String(botId || '').trim().toLowerCase(),
    status: { $ne: 'deleted' },
  });
  if (!bot) throw botError(404, 'Bot not found', 'BOT_NOT_FOUND');
  let conversation = null;
  let message = null;
  if (conversationId || messageId) {
    if (!conversationId) {
      throw botError(
        400,
        'Conversation is required when reporting a message',
        'BOT_REPORT_CONVERSATION_REQUIRED'
      );
    }
    const safeConversationId = normalizeObjectId(
      conversationId,
      'conversation'
    );
    conversation = await Conversation.findById(safeConversationId);
    const membership = await ConversationMember.findOne({
      conversation: safeConversationId,
      user: reporterUserId,
      status: 'active',
    });
    if (!conversation || !membership) {
      throw botError(
        404,
        'Report target is unavailable',
        'BOT_REPORT_TARGET_NOT_FOUND'
      );
    }
    if (messageId) {
      message = await Message.findOne({
        _id: normalizeObjectId(messageId, 'message'),
        conversation: safeConversationId,
        $or: [
          { botSender: bot._id },
          { viaBot: bot._id },
        ],
      });
      if (!message) {
        throw botError(
          404,
          'Report message is unavailable',
          'BOT_REPORT_TARGET_NOT_FOUND'
        );
      }
    }
  }
  const window = Math.floor(Date.now() / (24 * 60 * 60 * 1000));
  const dedupeKey = governanceHash(JSON.stringify({
    v: 1,
    bot: String(bot._id),
    category,
    conversation: conversation ? String(conversation._id) : '',
    message: message ? String(message._id) : '',
    window,
  }));
  const replay = await BotReport.findOne({
    reporter: reporterUserId,
    dedupeKey,
  });
  if (replay) {
    return {
      ...serializeReport(replay),
      idempotent_replay: true,
    };
  }
  try {
    const report = await BotReport.create({
      reportId: crypto.randomUUID(),
      bot: bot._id,
      reporter: reporterUserId,
      conversation: conversation?._id || null,
      message: message?._id || null,
      category,
      detailsEncrypted: encrypt(safeDetails || 'No additional details'),
      dedupeKey,
      retentionReviewAt: retentionDate(),
    });
    return serializeReport(report);
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const existing = await BotReport.findOne({
      reporter: reporterUserId,
      dedupeKey,
    });
    if (!existing) throw error;
    return {
      ...serializeReport(existing),
      idempotent_replay: true,
    };
  }
};

const listBotReportsForReview = async ({
  status = 'open',
  cursor,
  limit,
}) => {
  requireFeature();
  const statuses = status === 'all'
    ? ['open', 'reviewing', 'actioned', 'dismissed']
    : [String(status || 'open')];
  if (
    statuses.some(value => (
      !['open', 'reviewing', 'actioned', 'dismissed'].includes(value)
    ))
  ) {
    throw botError(
      400,
      'Invalid bot report status',
      'BOT_REPORT_STATUS_INVALID'
    );
  }
  const cursorId = decodeCursor(cursor);
  const pageLimit = safeLimit(limit);
  const rows = await BotReport.find({
    status: { $in: statuses },
    ...(cursorId ? { _id: { $gt: cursorId } } : {}),
  })
    .select('+reporter +detailsEncrypted +reviewer +resolutionEncrypted')
    .populate('bot', 'botId username status environment reviewStatus')
    .sort({ _id: 1 })
    .limit(pageLimit + 1);
  const hasMore = rows.length > pageLimit;
  const items = rows.slice(0, pageLimit);
  return {
    items: items.map(row => serializeReport(row, {
      includeSensitive: true,
    })),
    next_cursor: hasMore
      ? encodeCursor(items[items.length - 1]._id)
      : null,
  };
};

const reviewBotReport = async ({
  reportId,
  administratorUserId,
  status,
  resolution,
  expectedVersion,
  botAction = 'none',
}) => {
  requireFeature();
  if (!REPORT_REVIEW_STATUSES.includes(status)) {
    throw botError(
      400,
      'Invalid bot report review status',
      'BOT_REPORT_STATUS_INVALID'
    );
  }
  if (!REPORT_BOT_ACTIONS.includes(botAction)) {
    throw botError(
      400,
      'Invalid bot report action',
      'BOT_REPORT_ACTION_INVALID'
    );
  }
  if (status === 'reviewing' && botAction !== 'none') {
    throw botError(
      400,
      'A reviewing report cannot apply a bot action',
      'BOT_REPORT_ACTION_INVALID'
    );
  }
  const version = normalizeExpectedVersion(expectedVersion);
  const safeResolution = normalizeReason(resolution, {
    required: status !== 'reviewing',
    maximum: 2000,
    label: 'Resolution',
  });
  return runBotTransaction(async session => {
    const report = await BotReport.findOne({
      reportId,
    })
      .select('+reporter +detailsEncrypted +reviewer +resolutionEncrypted')
      .session(session);
    if (!report) {
      throw botError(404, 'Bot report not found', 'BOT_REPORT_NOT_FOUND');
    }
    if (['actioned', 'dismissed'].includes(report.status)) {
      const existingResolution = report.resolutionEncrypted
        ? decrypt(report.resolutionEncrypted)
        : '';
      if (
        report.status === status
        && (report.botAction || 'none') === botAction
        && existingResolution === safeResolution
        && idsEqual(report.reviewer, administratorUserId)
        && report.version === version + 1
      ) {
        await report.populate(
          'bot',
          'botId username status environment reviewStatus'
        );
        return {
          ...serializeReport(report, { includeSensitive: true }),
          idempotent_replay: true,
        };
      }
      throw botError(
        409,
        'Bot report review is already final',
        'BOT_REPORT_ALREADY_FINAL'
      );
    }
    const bot = await BotAccount.findById(report.bot)
      .select('+suspensionReason')
      .session(session);
    if (!bot) throw botError(409, 'Reported bot is missing', 'BOT_NOT_FOUND');
    if (botAction === 'suspend' && bot.status !== 'active') {
      throw botError(409, 'Bot is not active', 'BOT_NOT_ACTIVE');
    }
    if (botAction === 'restore' && bot.status !== 'suspended') {
      throw botError(409, 'Bot is not suspended', 'BOT_NOT_SUSPENDED');
    }
    const updated = await BotReport.findOneAndUpdate(
      { _id: report._id, version },
      {
        $set: {
          status,
          botAction,
          reviewer: administratorUserId,
          resolutionEncrypted: safeResolution
            ? encrypt(safeResolution)
            : '',
          decidedAt: status === 'reviewing' ? null : new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    )
      .select('+reporter +detailsEncrypted +reviewer +resolutionEncrypted')
      .populate('bot', 'botId username status environment reviewStatus');
    if (!updated) {
      throw botError(
        409,
        'Bot report version changed',
        'BOT_REPORT_VERSION_CONFLICT'
      );
    }
    if (botAction !== 'none') {
      const nextStatus = botAction === 'suspend' ? 'suspended' : 'active';
      await BotAccount.updateOne(
        { _id: bot._id, status: bot.status },
        {
          $set: {
            status: nextStatus,
            suspensionSource: botAction === 'suspend'
              ? 'policy'
              : 'none',
            suspendedAt: botAction === 'suspend' ? new Date() : null,
            suspensionReason: botAction === 'suspend'
              ? safeResolution
              : '',
          },
          $inc: { version: 1 },
        },
        { session }
      );
      await writeAudit({
        bot: bot._id,
        action: botAction === 'suspend'
          ? 'report_bot_suspended'
          : 'report_bot_restored',
        actorUser: administratorUserId,
        previousState: bot.status,
        nextState: nextStatus,
        reason: safeResolution,
        session,
      });
    }
    await writeAudit({
      bot: bot._id,
      action: 'report_reviewed',
      actorUser: administratorUserId,
      previousState: `${report.status}:v${version}`,
      nextState: `${status}:v${updated.version}`,
      reason: safeResolution,
      session,
    });
    return serializeReport(updated, { includeSensitive: true });
  });
};

const removeUserBotGovernanceData = async ({ userId }) => {
  const userObjectId = normalizeObjectId(userId, 'user');
  const grants = await BotSandboxGrant.find({
    targetUser: userObjectId,
  }).select('_id');
  const grantIds = grants.map(row => row._id);
  const deletedReports = await BotReport.deleteMany({
    reporter: userObjectId,
  });
  await Promise.all([
    grantIds.length
      ? BotSandboxGrant.deleteMany({ _id: { $in: grantIds } })
      : Promise.resolve(),
    BotSandboxGrant.updateMany(
      { $or: [{ createdBy: userObjectId }, { revokedBy: userObjectId }] },
      { $set: { createdBy: null, revokedBy: null } }
    ),
    BotReport.updateMany(
      { reviewer: userObjectId },
      { $set: { reviewer: null } }
    ),
    BotAccount.updateMany(
      { reviewedBy: userObjectId },
      { $set: { reviewedBy: null } }
    ),
  ]);
  return {
    deletedSandboxGrants: grantIds.length,
    deletedReports: deletedReports.deletedCount || 0,
  };
};

module.exports = {
  assertBotOperational,
  assertBotTargetAllowed,
  governanceEnabled,
  hasActiveSandboxGrant,
  listBotReportsForReview,
  listBotSandboxGrants,
  putBotSandboxGrant,
  removeUserBotGovernanceData,
  reportBot,
  reviewBotRelease,
  reviewBotReport: instrumentChatOperation(
    { service: 'moderation', operation: 'moderation_review' },
    reviewBotReport
  ),
  revokeBotSandboxGrant,
  submitBotReview,
};
