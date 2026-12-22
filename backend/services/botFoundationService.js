const crypto = require('crypto');
const mongoose = require('mongoose');
const { majorityTransactionOptions } = require('../utils/chatTransaction');
const BotAccount = require('../models/BotAccount');
const BotAuditEvent = require('../models/BotAuditEvent');
const BotInstallation = require('../models/BotInstallation');
const BotTeamMember = require('../models/BotTeamMember');
const BotTokenCredential = require('../models/BotTokenCredential');
const User = require('../models/User');
const {
  BOT_SCOPE_KEYS,
  BOT_TEAM_ROLES,
  normalizeBotScopes,
} = require('../utils/botPlatformTypes');
const { isChatPhase7FeatureEnabled } = require('../utils/chatFeatureFlags');

const TRANSACTION_RETRY_LIMIT = Math.max(
  1,
  Number(process.env.CHAT_TRANSACTION_RETRY_LIMIT) || 3
);
const BOT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TOKEN_PATTERN =
  /^lkn_bot_v1_([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;

const botError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const boundedInt = (value, fallback, minimum, maximum) => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, parsed));
};
const retentionDate = () => new Date(
  Date.now()
  + boundedInt(
    process.env.CHAT_BOT_RETENTION_REVIEW_DAYS,
    365,
    1,
    3650
  ) * 24 * 60 * 60 * 1000
);
const maxOwnedBots = () => boundedInt(
  process.env.CHAT_BOT_MAX_OWNED_BOTS,
  20,
  1,
  500
);
const maxTeamMembers = () => boundedInt(
  process.env.CHAT_BOT_MAX_TEAM_MEMBERS,
  50,
  1,
  500
);
const maxActiveTokens = () => boundedInt(
  process.env.CHAT_BOT_MAX_ACTIVE_TOKENS,
  10,
  1,
  100
);
const maxTokenTtlDays = () => boundedInt(
  process.env.CHAT_BOT_TOKEN_MAX_TTL_DAYS,
  365,
  1,
  3650
);
const defaultQuotas = () => ({
  requestsPerMinute: boundedInt(
    process.env.CHAT_BOT_DEFAULT_REQUESTS_PER_MINUTE,
    60,
    1,
    10000
  ),
  updatesPerMinute: boundedInt(
    process.env.CHAT_BOT_DEFAULT_UPDATES_PER_MINUTE,
    120,
    1,
    10000
  ),
  messagesPerMinute: boundedInt(
    process.env.CHAT_BOT_DEFAULT_MESSAGES_PER_MINUTE,
    30,
    1,
    10000
  ),
});
const idsEqual = (left, right) => (
  String(left?._id || left || '') === String(right?._id || right || '')
);
const requireFeature = () => {
  if (!isChatPhase7FeatureEnabled('botFoundation')) {
    throw botError(404, 'Bot platform is not enabled', 'FEATURE_DISABLED');
  }
};
const normalizeBotId = value => {
  const botId = String(value || '').trim().toLowerCase();
  if (!BOT_ID_PATTERN.test(botId)) {
    throw botError(400, 'Invalid bot identifier', 'INVALID_BOT_ID');
  }
  return botId;
};
const normalizeUserId = value => {
  if (!mongoose.isValidObjectId(value)) {
    throw botError(400, 'Invalid user identifier', 'INVALID_USER_ID');
  }
  return new mongoose.Types.ObjectId(String(value));
};
const normalizeUsername = value => {
  const username = String(value || '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9_]{1,26}bot$/.test(username)) {
    throw botError(
      400,
      'Bot username must be 5-30 lowercase characters and end in bot',
      'INVALID_BOT_USERNAME'
    );
  }
  return username;
};
const normalizeDisplayName = value => {
  const displayName = String(value || '').trim();
  if (!displayName || displayName.length > 64) {
    throw botError(
      400,
      'Bot display name must be 1-64 characters',
      'INVALID_BOT_DISPLAY_NAME'
    );
  }
  return displayName;
};
const normalizeDescription = value => {
  const description = String(value || '').trim();
  if (description.length > 512) {
    throw botError(
      400,
      'Bot description must be 512 characters or fewer',
      'INVALID_BOT_DESCRIPTION'
    );
  }
  return description;
};
const normalizeLabel = value => {
  const label = String(value || '').trim();
  if (!label || label.length > 64) {
    throw botError(
      400,
      'Token label must be 1-64 characters',
      'INVALID_TOKEN_LABEL'
    );
  }
  return label;
};
const normalizeReason = value => {
  const reason = String(value || '').trim();
  if (reason.length > 500) {
    throw botError(400, 'Reason must be 500 characters or fewer', 'INVALID_REASON');
  }
  return reason;
};
const normalizeExpectedVersion = value => {
  const expectedVersion = Number(value);
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
    throw botError(
      400,
      'A non-negative expected version is required',
      'INVALID_VERSION'
    );
  }
  return expectedVersion;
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
    if (!mongoose.isValidObjectId(parsed?.id)) throw new Error('bad cursor');
    return new mongoose.Types.ObjectId(parsed.id);
  } catch (error) {
    throw botError(400, 'Invalid bot cursor', 'INVALID_CURSOR');
  }
};
const runBotTransaction = async work => {
  let lastError;
  for (let attempt = 1; attempt <= TRANSACTION_RETRY_LIMIT; attempt += 1) {
    const session = await mongoose.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        result = await work(session);
      }, majorityTransactionOptions());
      return result;
    } catch (error) {
      lastError = error;
      const retryable = error?.code === 11000
        || error?.hasErrorLabel?.('TransientTransactionError');
      if (!retryable || attempt === TRANSACTION_RETRY_LIMIT) throw error;
    } finally {
      await session.endSession();
    }
  }
  throw lastError;
};
const getTokenPepper = () => {
  const pepper = String(process.env.CHAT_BOT_TOKEN_PEPPER || '');
  if (pepper.length < 32) {
    throw botError(
      503,
      'Bot token hashing is not configured',
      'BOT_TOKEN_HASH_NOT_CONFIGURED'
    );
  }
  return pepper;
};
const hashBotToken = token => crypto
  .createHmac('sha256', getTokenPepper())
  .update(String(token || ''), 'utf8')
  .digest('hex');
const createTokenMaterial = () => {
  const tokenId = crypto.randomUUID();
  const secret = crypto.randomBytes(32).toString('base64url');
  const token = `lkn_bot_v1_${tokenId}.${secret}`;
  return {
    tokenId,
    token,
    tokenHash: hashBotToken(token),
    tokenPrefix: `lkn_bot_v1_${tokenId.slice(0, 8)}`,
  };
};
const secureHashMatches = (candidate, expected) => {
  const left = Buffer.from(String(candidate || ''), 'hex');
  const right = Buffer.from(String(expected || ''), 'hex');
  return (
    left.length === 32
    && right.length === 32
    && crypto.timingSafeEqual(left, right)
  );
};
const serializeBot = (bot, teamRole = null) => ({
  botId: bot.botId,
  username: bot.username,
  displayName: bot.displayName,
  description: bot.description,
  environment: bot.environment,
  status: bot.status,
  suspensionSource: bot.suspensionSource,
  privacyMode: bot.privacyMode,
  allowedScopes: [...bot.allowedScopes],
  verificationStatus: bot.verificationStatus,
  reviewStatus: bot.reviewStatus,
  reviewSubmittedAt: bot.reviewSubmittedAt,
  reviewedAt: bot.reviewedAt,
  quotas: bot.quotas,
  version: bot.version,
  teamRole,
  createdAt: bot.createdAt,
  updatedAt: bot.updatedAt,
});
const serializeTeamMember = member => ({
  membershipId: member.membershipId,
  userId: member.user?._id || member.user,
  username: member.user?.username || null,
  role: member.role,
  status: member.status,
  version: member.version,
  createdAt: member.createdAt,
  updatedAt: member.updatedAt,
});
const serializeToken = credential => ({
  tokenId: credential.tokenId,
  label: credential.label,
  tokenPrefix: credential.tokenPrefix,
  scopes: [...credential.scopes],
  status: credential.status,
  lastUsedAt: credential.lastUsedAt,
  expiresAt: credential.expiresAt,
  revokedAt: credential.revokedAt,
  createdAt: credential.createdAt,
});
const writeAudit = async ({
  bot,
  action,
  actorUser = null,
  targetUser = null,
  membershipId = '',
  tokenId = '',
  tokenPrefix = '',
  previousState = '',
  nextState = '',
  reason = '',
  session,
}) => {
  const [event] = await BotAuditEvent.create([{
    eventId: crypto.randomUUID(),
    bot,
    action,
    actorUser,
    targetUser,
    membershipId,
    tokenId,
    tokenPrefix,
    previousState,
    nextState,
    reason,
    retentionReviewAt: retentionDate(),
  }], { session });
  return event;
};
const getBotContext = async ({
  botId,
  userId,
  allowedRoles = BOT_TEAM_ROLES,
  session = null,
}) => {
  const normalizedId = normalizeBotId(botId);
  const queryOptions = session ? { session } : {};
  const bot = await BotAccount.findOne({
    botId: normalizedId,
    status: { $ne: 'deleted' },
  }, null, queryOptions);
  if (!bot) throw botError(404, 'Bot not found', 'BOT_NOT_FOUND');
  const membership = await BotTeamMember.findOne({
    bot: bot._id,
    user: userId,
    status: 'active',
  }, null, queryOptions);
  if (!membership || !allowedRoles.includes(membership.role)) {
    throw botError(403, 'Bot team permission required', 'BOT_PERMISSION_DENIED');
  }
  if (
    membership.role === 'owner'
    && !idsEqual(bot.owner, membership.user)
  ) {
    throw botError(409, 'Bot ownership requires repair', 'BOT_OWNER_CONFLICT');
  }
  return { bot, membership };
};

const createBot = async ({
  ownerUserId,
  username,
  displayName,
  description = '',
  environment = 'test',
}) => {
  requireFeature();
  const normalizedUsername = normalizeUsername(username);
  const normalizedEnvironment = environment === 'production'
    ? 'production'
    : 'test';
  return runBotTransaction(async session => {
    const owner = await User.findOne({
      _id: ownerUserId,
      isActive: true,
      isGuest: { $ne: true },
    }).session(session);
    if (!owner) {
      throw botError(403, 'An active permanent account is required', 'BOT_OWNER_INVALID');
    }
    const [ownedCount, collidingUser, collidingBot] = await Promise.all([
      BotAccount.countDocuments({
        owner: ownerUserId,
        status: { $ne: 'deleted' },
      }).session(session),
      User.exists({ username: normalizedUsername }).session(session),
      BotAccount.exists({ username: normalizedUsername }).session(session),
    ]);
    if (ownedCount >= maxOwnedBots()) {
      throw botError(409, 'Bot ownership quota reached', 'BOT_OWNER_QUOTA_REACHED');
    }
    if (collidingUser || collidingBot) {
      throw botError(409, 'Bot username is unavailable', 'BOT_USERNAME_TAKEN');
    }
    const botId = crypto.randomUUID();
    const [bot] = await BotAccount.create([{
      botId,
      username: normalizedUsername,
      displayName: normalizeDisplayName(displayName),
      description: normalizeDescription(description),
      owner: ownerUserId,
      environment: normalizedEnvironment,
      privacyMode: 'enabled',
      allowedScopes: ['updates:read'],
      quotas: defaultQuotas(),
      retentionReviewAt: retentionDate(),
    }], { session });
    await BotTeamMember.create([{
      membershipId: crypto.randomUUID(),
      bot: bot._id,
      user: ownerUserId,
      role: 'owner',
      addedBy: ownerUserId,
      retentionReviewAt: retentionDate(),
    }], { session });
    await writeAudit({
      bot: bot._id,
      action: 'bot_created',
      actorUser: ownerUserId,
      nextState: `${bot.status}:${bot.environment}:privacy_${bot.privacyMode}`,
      session,
    });
    return serializeBot(bot, 'owner');
  });
};

const listMyBots = async ({ userId, cursor, limit }) => {
  requireFeature();
  const cursorId = decodeCursor(cursor);
  const pageLimit = safeLimit(limit);
  const memberships = await BotTeamMember.find({
    user: userId,
    status: 'active',
    ...(cursorId ? { _id: { $lt: cursorId } } : {}),
  })
    .sort({ _id: -1 })
    .limit(pageLimit + 1)
    .populate({
      path: 'bot',
      match: { status: { $ne: 'deleted' } },
    });
  const visible = memberships.filter(row => row.bot);
  const hasMore = visible.length > pageLimit;
  const items = visible.slice(0, pageLimit);
  return {
    items: items.map(row => serializeBot(row.bot, row.role)),
    nextCursor: hasMore ? encodeCursor(items[items.length - 1]._id) : null,
  };
};

const getBot = async ({ botId, userId }) => {
  requireFeature();
  const { bot, membership } = await getBotContext({ botId, userId });
  return serializeBot(bot, membership.role);
};

const updateBot = async ({
  botId,
  userId,
  expectedVersion,
  displayName,
  description,
  privacyMode,
  allowedScopes,
  status,
  reason = '',
}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedVersion);
  return runBotTransaction(async session => {
    const { bot, membership } = await getBotContext({
      botId,
      userId,
      allowedRoles: ['owner', 'administrator'],
      session,
    });
    if (bot.version !== version) {
      throw botError(409, 'Bot version changed', 'BOT_VERSION_CONFLICT');
    }
    const set = {};
    if (displayName !== undefined) set.displayName = normalizeDisplayName(displayName);
    if (description !== undefined) set.description = normalizeDescription(description);
    if (privacyMode !== undefined) {
      if (!['enabled', 'disabled'].includes(privacyMode)) {
        throw botError(400, 'Invalid bot privacy mode', 'INVALID_BOT_PRIVACY_MODE');
      }
      set.privacyMode = privacyMode;
    }
    let normalizedScopes = null;
    if (allowedScopes !== undefined) {
      if (membership.role !== 'owner') {
        throw botError(403, 'Only the bot owner can change scopes', 'BOT_PERMISSION_DENIED');
      }
      normalizedScopes = normalizeBotScopes(allowedScopes);
      if (!normalizedScopes) {
        throw botError(400, 'Invalid bot scopes', 'INVALID_BOT_SCOPES');
      }
      set.allowedScopes = normalizedScopes;
    }
    if (status !== undefined) {
      if (!['active', 'suspended'].includes(status)) {
        throw botError(400, 'Invalid bot status', 'INVALID_BOT_STATUS');
      }
      if (membership.role !== 'owner') {
        throw botError(403, 'Only the bot owner can change status', 'BOT_PERMISSION_DENIED');
      }
      if (
        status === 'active'
        && bot.status === 'suspended'
        && bot.suspensionSource === 'policy'
      ) {
        throw botError(
          403,
          'Policy suspension requires administrator restoration',
          'BOT_POLICY_SUSPENSION_LOCKED'
        );
      }
      set.status = status;
      set.suspensionSource = status === 'suspended' ? 'owner' : 'none';
      set.suspendedAt = status === 'suspended' ? new Date() : null;
      set.suspensionReason = status === 'suspended'
        ? normalizeReason(reason)
        : '';
    }
    if (!Object.keys(set).length) {
      throw botError(400, 'No bot changes supplied', 'BOT_UPDATE_EMPTY');
    }
    const reviewSensitiveChange = (
      bot.environment === 'production'
      && ['approved', 'pending'].includes(bot.reviewStatus)
      && [
        'displayName',
        'description',
        'privacyMode',
        'allowedScopes',
      ].some(key => Object.prototype.hasOwnProperty.call(set, key))
    );
    if (reviewSensitiveChange) {
      set.reviewStatus = 'not_submitted';
      set.reviewReason = '';
      set.reviewSubmittedAt = null;
      set.reviewedAt = null;
      set.reviewedBy = null;
    }
    const previousState = `${bot.status}:privacy_${bot.privacyMode}:v${bot.version}`;
    const updated = await BotAccount.findOneAndUpdate(
      { _id: bot._id, version },
      { $set: set, $inc: { version: 1 } },
      { returnDocument: 'after', session }
    );
    if (!updated) {
      throw botError(409, 'Bot version changed', 'BOT_VERSION_CONFLICT');
    }
    if (normalizedScopes) {
      const activeTokens = await BotTokenCredential.find({
        bot: bot._id,
        status: 'active',
      }).session(session);
      for (const token of activeTokens) {
        if (token.scopes.some(scope => !normalizedScopes.includes(scope))) {
          await BotTokenCredential.updateOne(
            { _id: token._id, status: 'active' },
            {
              $set: {
                status: 'revoked',
                revokedAt: new Date(),
                revokedBy: userId,
                revokeReason: 'Bot scope removed',
              },
            },
            { session }
          );
          await writeAudit({
            bot: bot._id,
            action: 'token_revoked',
            actorUser: userId,
            tokenId: token.tokenId,
            tokenPrefix: token.tokenPrefix,
            previousState: 'active',
            nextState: 'revoked',
            reason: 'Bot scope removed',
            session,
          });
        }
      }
      if (!normalizedScopes.includes('groups:read')) {
        await BotInstallation.updateMany(
          { bot: bot._id, status: 'active' },
          {
            $set: { status: 'suspended' },
            $inc: { version: 1 },
          },
          { session }
        );
      } else if (!normalizedScopes.includes('groups:write')) {
        await BotInstallation.updateMany(
          { bot: bot._id, status: 'active' },
          {
            $set: {
              'permissions.sendMessages': false,
              'permissions.sendMedia': false,
              'permissions.createPolls': false,
              'permissions.manageMessages': false,
              'permissions.manageMembers': false,
            },
            $inc: { version: 1 },
          },
          { session }
        );
      }
    }
    const action = bot.status !== updated.status
      ? (updated.status === 'active' ? 'bot_reactivated' : 'bot_suspended')
      : 'bot_updated';
    await writeAudit({
      bot: bot._id,
      action,
      actorUser: userId,
      previousState,
      nextState: `${updated.status}:privacy_${updated.privacyMode}:v${updated.version}`,
      reason: normalizeReason(reason),
      session,
    });
    if (reviewSensitiveChange) {
      await writeAudit({
        bot: bot._id,
        action: 'review_reset',
        actorUser: userId,
        previousState: `${bot.reviewStatus}:v${bot.version}`,
        nextState: `not_submitted:v${updated.version}`,
        reason: 'Review-sensitive bot configuration changed',
        session,
      });
    }
    return serializeBot(updated, membership.role);
  });
};

const putBotTeamMember = async ({
  botId,
  actorUserId,
  targetUserId,
  role,
  expectedVersion = null,
}) => {
  requireFeature();
  if (!['administrator', 'developer', 'auditor'].includes(role)) {
    throw botError(400, 'Invalid assignable bot role', 'INVALID_BOT_TEAM_ROLE');
  }
  const normalizedTargetUserId = normalizeUserId(targetUserId);
  return runBotTransaction(async session => {
    const { bot } = await getBotContext({
      botId,
      userId: actorUserId,
      allowedRoles: ['owner'],
      session,
    });
    if (idsEqual(actorUserId, normalizedTargetUserId)) {
      throw botError(400, 'Owner role cannot be replaced', 'BOT_OWNER_ROLE_PROTECTED');
    }
    const target = await User.findOne({
      _id: normalizedTargetUserId,
      isActive: true,
      isGuest: { $ne: true },
    }).session(session);
    if (!target) {
      throw botError(404, 'Team account not found', 'BOT_TEAM_USER_NOT_FOUND');
    }
    let member = await BotTeamMember.findOne({
      bot: bot._id,
      user: normalizedTargetUserId,
    }).session(session);
    if (!member) {
      const activeCount = await BotTeamMember.countDocuments({
        bot: bot._id,
        status: 'active',
      }).session(session);
      if (activeCount >= maxTeamMembers()) {
        throw botError(409, 'Bot team quota reached', 'BOT_TEAM_QUOTA_REACHED');
      }
      [member] = await BotTeamMember.create([{
        membershipId: crypto.randomUUID(),
        bot: bot._id,
        user: normalizedTargetUserId,
        role,
        status: 'active',
        addedBy: actorUserId,
        retentionReviewAt: retentionDate(),
      }], { session });
      await writeAudit({
        bot: bot._id,
        action: 'team_member_added',
        actorUser: actorUserId,
        targetUser: normalizedTargetUserId,
        membershipId: member.membershipId,
        nextState: role,
        session,
      });
    } else {
      if (member.role === 'owner') {
        throw botError(409, 'Bot owner role is protected', 'BOT_OWNER_ROLE_PROTECTED');
      }
      if (member.status === 'active' && member.role === role) {
        return serializeTeamMember(member);
      }
      if (expectedVersion === null || member.version !== normalizeExpectedVersion(expectedVersion)) {
        throw botError(409, 'Team membership version changed', 'BOT_TEAM_VERSION_CONFLICT');
      }
      const previousState = `${member.status}:${member.role}`;
      member = await BotTeamMember.findOneAndUpdate(
        { _id: member._id, version: member.version },
        {
          $set: {
            status: 'active',
            role,
            removedAt: null,
            removedBy: null,
            addedBy: actorUserId,
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session }
      );
      if (!member) {
        throw botError(409, 'Team membership version changed', 'BOT_TEAM_VERSION_CONFLICT');
      }
      await writeAudit({
        bot: bot._id,
        action: 'team_member_role_changed',
        actorUser: actorUserId,
        targetUser: normalizedTargetUserId,
        membershipId: member.membershipId,
        previousState,
        nextState: `active:${role}`,
        session,
      });
    }
    return serializeTeamMember(member);
  });
};

const removeBotTeamMember = async ({
  botId,
  actorUserId,
  membershipId,
  expectedVersion,
  reason = '',
}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedVersion);
  return runBotTransaction(async session => {
    const { bot } = await getBotContext({
      botId,
      userId: actorUserId,
      allowedRoles: ['owner'],
      session,
    });
    const member = await BotTeamMember.findOne({
      bot: bot._id,
      membershipId,
    }).session(session);
    if (!member) throw botError(404, 'Team membership not found', 'BOT_TEAM_MEMBER_NOT_FOUND');
    if (member.role === 'owner') {
      throw botError(409, 'Bot owner role is protected', 'BOT_OWNER_ROLE_PROTECTED');
    }
    if (member.status === 'removed') return serializeTeamMember(member);
    const updated = await BotTeamMember.findOneAndUpdate(
      { _id: member._id, version, status: 'active' },
      {
        $set: {
          status: 'removed',
          removedAt: new Date(),
          removedBy: actorUserId,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    );
    if (!updated) {
      throw botError(409, 'Team membership version changed', 'BOT_TEAM_VERSION_CONFLICT');
    }
    await writeAudit({
      bot: bot._id,
      action: 'team_member_removed',
      actorUser: actorUserId,
      targetUser: member.user,
      membershipId: member.membershipId,
      previousState: `active:${member.role}`,
      nextState: 'removed',
      reason: normalizeReason(reason),
      session,
    });
    return serializeTeamMember(updated);
  });
};

const listBotTeam = async ({ botId, userId }) => {
  requireFeature();
  const { bot } = await getBotContext({ botId, userId });
  const members = await BotTeamMember.find({
    bot: bot._id,
    status: 'active',
  })
    .sort({ role: 1, createdAt: 1, _id: 1 })
    .limit(maxTeamMembers())
    .populate('user', 'username');
  return members.map(serializeTeamMember);
};

const issueTokenRecord = async ({
  bot,
  actorUserId,
  label,
  scopes,
  ttlDays,
  session,
  rotatedFrom = null,
}) => {
  const normalizedScopes = normalizeBotScopes(scopes);
  if (
    !normalizedScopes
    || normalizedScopes.some(scope => !bot.allowedScopes.includes(scope))
  ) {
    throw botError(400, 'Token scopes exceed bot scopes', 'INVALID_BOT_TOKEN_SCOPES');
  }
  const requestedTtl = boundedInt(ttlDays, 30, 1, maxTokenTtlDays());
  const material = createTokenMaterial();
  const expiresAt = new Date(Date.now() + requestedTtl * 24 * 60 * 60 * 1000);
  const [credential] = await BotTokenCredential.create([{
    tokenId: material.tokenId,
    bot: bot._id,
    label: normalizeLabel(label),
    tokenHash: material.tokenHash,
    tokenPrefix: material.tokenPrefix,
    scopes: normalizedScopes,
    issuedBy: actorUserId,
    rotatedFrom,
    expiresAt,
    retentionReviewAt: retentionDate(),
  }], { session });
  return { credential, token: material.token };
};

const createBotToken = async ({
  botId,
  userId,
  label,
  scopes,
  ttlDays,
}) => {
  requireFeature();
  return runBotTransaction(async session => {
    const { bot } = await getBotContext({
      botId,
      userId,
      allowedRoles: ['owner', 'administrator'],
      session,
    });
    if (bot.status !== 'active') {
      throw botError(409, 'Bot must be active to issue tokens', 'BOT_NOT_ACTIVE');
    }
    const activeCount = await BotTokenCredential.countDocuments({
      bot: bot._id,
      status: 'active',
      expiresAt: { $gt: new Date() },
    }).session(session);
    if (activeCount >= maxActiveTokens()) {
      throw botError(409, 'Active bot token quota reached', 'BOT_TOKEN_QUOTA_REACHED');
    }
    const issued = await issueTokenRecord({
      bot,
      actorUserId: userId,
      label,
      scopes,
      ttlDays,
      session,
    });
    await writeAudit({
      bot: bot._id,
      action: 'token_created',
      actorUser: userId,
      tokenId: issued.credential.tokenId,
      tokenPrefix: issued.credential.tokenPrefix,
      nextState: 'active',
      session,
    });
    return {
      ...serializeToken(issued.credential),
      token: issued.token,
    };
  });
};

const listBotTokens = async ({ botId, userId }) => {
  requireFeature();
  const { bot } = await getBotContext({
    botId,
    userId,
    allowedRoles: ['owner', 'administrator', 'auditor'],
  });
  const rows = await BotTokenCredential.find({ bot: bot._id })
    .sort({ createdAt: -1, _id: -1 })
    .limit(maxActiveTokens() * 5);
  return rows.map(serializeToken);
};

const rotateBotToken = async ({
  botId,
  tokenId,
  userId,
  label,
  scopes,
  ttlDays,
  reason = '',
}) => {
  requireFeature();
  return runBotTransaction(async session => {
    const { bot } = await getBotContext({
      botId,
      userId,
      allowedRoles: ['owner', 'administrator'],
      session,
    });
    if (bot.status !== 'active') {
      throw botError(409, 'Bot must be active to rotate tokens', 'BOT_NOT_ACTIVE');
    }
    const current = await BotTokenCredential.findOne({
      bot: bot._id,
      tokenId,
      status: 'active',
      expiresAt: { $gt: new Date() },
    }).session(session);
    if (!current) throw botError(404, 'Active bot token not found', 'BOT_TOKEN_NOT_FOUND');
    const issued = await issueTokenRecord({
      bot,
      actorUserId: userId,
      label: label === undefined ? current.label : label,
      scopes: scopes === undefined ? current.scopes : scopes,
      ttlDays,
      session,
      rotatedFrom: current._id,
    });
    const updated = await BotTokenCredential.updateOne(
      { _id: current._id, status: 'active' },
      {
        $set: {
          status: 'rotated',
          revokedAt: new Date(),
          revokedBy: userId,
          revokeReason: normalizeReason(reason) || 'Rotated',
          rotatedTo: issued.credential._id,
        },
      },
      { session }
    );
    if (updated.modifiedCount !== 1) {
      throw botError(409, 'Bot token changed', 'BOT_TOKEN_CONFLICT');
    }
    await writeAudit({
      bot: bot._id,
      action: 'token_rotated',
      actorUser: userId,
      tokenId: current.tokenId,
      tokenPrefix: current.tokenPrefix,
      previousState: 'active',
      nextState: `rotated_to:${issued.credential.tokenId}`,
      reason: normalizeReason(reason),
      session,
    });
    await writeAudit({
      bot: bot._id,
      action: 'token_created',
      actorUser: userId,
      tokenId: issued.credential.tokenId,
      tokenPrefix: issued.credential.tokenPrefix,
      previousState: `rotated_from:${current.tokenId}`,
      nextState: 'active',
      session,
    });
    return {
      ...serializeToken(issued.credential),
      token: issued.token,
    };
  });
};

const revokeBotToken = async ({
  botId,
  tokenId,
  userId,
  reason = '',
}) => {
  requireFeature();
  return runBotTransaction(async session => {
    const { bot } = await getBotContext({
      botId,
      userId,
      allowedRoles: ['owner', 'administrator'],
      session,
    });
    const credential = await BotTokenCredential.findOne({
      bot: bot._id,
      tokenId,
    }).session(session);
    if (!credential) throw botError(404, 'Bot token not found', 'BOT_TOKEN_NOT_FOUND');
    if (credential.status !== 'active') return serializeToken(credential);
    const updated = await BotTokenCredential.findOneAndUpdate(
      { _id: credential._id, status: 'active' },
      {
        $set: {
          status: 'revoked',
          revokedAt: new Date(),
          revokedBy: userId,
          revokeReason: normalizeReason(reason) || 'Revoked',
        },
      },
      { returnDocument: 'after', session }
    );
    if (!updated) throw botError(409, 'Bot token changed', 'BOT_TOKEN_CONFLICT');
    await writeAudit({
      bot: bot._id,
      action: 'token_revoked',
      actorUser: userId,
      tokenId: credential.tokenId,
      tokenPrefix: credential.tokenPrefix,
      previousState: 'active',
      nextState: 'revoked',
      reason: normalizeReason(reason),
      session,
    });
    return serializeToken(updated);
  });
};

const setBotVerification = async ({
  botId,
  administratorUserId,
  verificationStatus,
  reason = '',
}) => {
  requireFeature();
  if (!['unverified', 'pending', 'verified', 'rejected'].includes(verificationStatus)) {
    throw botError(400, 'Invalid verification status', 'INVALID_BOT_VERIFICATION');
  }
  return runBotTransaction(async session => {
    const bot = await BotAccount.findOne({
      botId: normalizeBotId(botId),
      status: { $ne: 'deleted' },
    }).session(session);
    if (!bot) throw botError(404, 'Bot not found', 'BOT_NOT_FOUND');
    const previous = bot.verificationStatus;
    bot.verificationStatus = verificationStatus;
    bot.verificationReason = normalizeReason(reason);
    bot.verifiedAt = verificationStatus === 'verified' ? new Date() : null;
    bot.verifiedBy = administratorUserId;
    bot.version += 1;
    await bot.save({ session });
    await writeAudit({
      bot: bot._id,
      action: 'verification_changed',
      actorUser: administratorUserId,
      previousState: previous,
      nextState: verificationStatus,
      reason: normalizeReason(reason),
      session,
    });
    return serializeBot(bot);
  });
};

const listBotAuditEvents = async ({ botId, userId, cursor, limit }) => {
  requireFeature();
  const { bot } = await getBotContext({
    botId,
    userId,
    allowedRoles: BOT_TEAM_ROLES,
  });
  const cursorId = decodeCursor(cursor);
  const pageLimit = safeLimit(limit, 50, 100);
  const rows = await BotAuditEvent.find({
    bot: bot._id,
    ...(cursorId ? { _id: { $lt: cursorId } } : {}),
  })
    .sort({ _id: -1 })
    .limit(pageLimit + 1);
  const hasMore = rows.length > pageLimit;
  const items = rows.slice(0, pageLimit);
  return {
    items: items.map(row => ({
      eventId: row.eventId,
      action: row.action,
      membershipId: row.membershipId || null,
      tokenId: row.tokenId || null,
      tokenPrefix: row.tokenPrefix || null,
      previousState: row.previousState || null,
      nextState: row.nextState || null,
      createdAt: row.createdAt,
    })),
    nextCursor: hasMore ? encodeCursor(items[items.length - 1]._id) : null,
  };
};

const authenticateBotToken = async ({
  authorization,
  requiredScopes = [],
}) => {
  requireFeature();
  const header = String(authorization || '');
  if (!header.startsWith('Bearer ')) {
    throw botError(401, 'Bot bearer token required', 'BOT_TOKEN_REQUIRED');
  }
  const rawToken = header.slice('Bearer '.length).trim();
  if (rawToken.length > 160 || /[\s\0\r\n]/.test(rawToken)) {
    throw botError(401, 'Invalid bot token', 'BOT_TOKEN_INVALID');
  }
  const match = rawToken.match(TOKEN_PATTERN);
  if (!match) throw botError(401, 'Invalid bot token', 'BOT_TOKEN_INVALID');
  const tokenId = match[1];
  const credential = await BotTokenCredential.findOne({
    tokenId,
    status: 'active',
  }).select('+tokenHash');
  if (!credential) throw botError(401, 'Invalid bot token', 'BOT_TOKEN_INVALID');
  if (credential.expiresAt <= new Date()) {
    await BotTokenCredential.updateOne(
      { _id: credential._id, status: 'active' },
      { $set: { status: 'expired' } }
    );
    throw botError(401, 'Bot token expired', 'BOT_TOKEN_EXPIRED');
  }
  if (!secureHashMatches(hashBotToken(rawToken), credential.tokenHash)) {
    throw botError(401, 'Invalid bot token', 'BOT_TOKEN_INVALID');
  }
  const bot = await BotAccount.findOne({
    _id: credential.bot,
    status: 'active',
  });
  if (!bot) throw botError(403, 'Bot is not active', 'BOT_NOT_ACTIVE');
  if (isChatPhase7FeatureEnabled('botGovernance')) {
    const {
      assertBotOperational,
    } = require('./botGovernanceService');
    assertBotOperational(bot);
  }
  const normalizedRequired = normalizeBotScopes(requiredScopes, {
    allowEmpty: true,
  });
  if (normalizedRequired === null) {
    throw botError(500, 'Invalid required bot scopes', 'BOT_SCOPE_CONFIGURATION_INVALID');
  }
  if (normalizedRequired.some(scope => !credential.scopes.includes(scope))) {
    throw botError(403, 'Bot token scope required', 'BOT_SCOPE_REQUIRED');
  }
  const sampleBefore = new Date(Date.now() - 5 * 60 * 1000);
  await BotTokenCredential.updateOne(
    {
      _id: credential._id,
      status: 'active',
      $or: [
        { lastUsedAt: null },
        { lastUsedAt: { $lte: sampleBefore } },
      ],
    },
    { $set: { lastUsedAt: new Date() } }
  );
  return { bot, credential };
};

const assertUserOwnsNoBots = async ({ userId }) => {
  const owned = await BotAccount.findOne({
    owner: userId,
    status: { $ne: 'deleted' },
  }).select('botId username').lean();
  if (owned) {
    throw botError(
      409,
      `Transfer or remove bot ownership before account deletion: ${owned.username}`,
      'BOT_OWNERSHIP_TRANSFER_REQUIRED'
    );
  }
};

const removeUserBotData = async ({ userId }) => {
  const now = new Date();
  const memberships = await BotTeamMember.find({
    user: userId,
    role: { $ne: 'owner' },
    status: 'active',
  }).select('_id bot membershipId role').lean();
  if (memberships.length) {
    await BotTeamMember.updateMany(
      { _id: { $in: memberships.map(row => row._id) } },
      {
        $set: {
          status: 'removed',
          removedAt: now,
          addedBy: null,
          removedBy: null,
        },
        $inc: { version: 1 },
      }
    );
    await BotAuditEvent.insertMany(memberships.map(row => ({
      eventId: crypto.randomUUID(),
      bot: row.bot,
      action: 'team_account_removed',
      actorUser: null,
      targetUser: null,
      membershipId: row.membershipId,
      previousState: `active:${row.role}`,
      nextState: 'removed:account_cleanup',
      retentionReviewAt: retentionDate(),
    })));
  }
  await Promise.all([
    BotTeamMember.updateMany(
      { $or: [{ addedBy: userId }, { removedBy: userId }] },
      { $set: { addedBy: null, removedBy: null } }
    ),
    BotTokenCredential.updateMany(
      { $or: [{ issuedBy: userId }, { revokedBy: userId }] },
      { $set: { issuedBy: null, revokedBy: null } }
    ),
    BotAccount.updateMany(
      { verifiedBy: userId },
      { $set: { verifiedBy: null } }
    ),
    BotAccount.updateMany(
      { reviewedBy: userId },
      { $set: { reviewedBy: null } }
    ),
    BotAuditEvent.updateMany(
      { $or: [{ actorUser: userId }, { targetUser: userId }] },
      { $set: { actorUser: null, targetUser: null } }
    ),
  ]);
  return { removedMemberships: memberships.length };
};

module.exports = {
  BOT_ID_PATTERN,
  TOKEN_PATTERN,
  createBot,
  listMyBots,
  getBot,
  updateBot,
  putBotTeamMember,
  removeBotTeamMember,
  listBotTeam,
  createBotToken,
  listBotTokens,
  rotateBotToken,
  revokeBotToken,
  setBotVerification,
  listBotAuditEvents,
  authenticateBotToken,
  assertUserOwnsNoBots,
  removeUserBotData,
  botError,
  retentionDate,
  runBotTransaction,
  getBotContext,
  writeAudit,
};
