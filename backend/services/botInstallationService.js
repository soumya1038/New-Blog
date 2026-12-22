const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotInstallation = require('../models/BotInstallation');
const {
  BOT_INSTALLATION_DEFAULT_PERMISSIONS,
  BOT_INSTALLATION_PERMISSION_KEYS,
} = require('../utils/botPlatformTypes');
const { isChatPhase7FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  requireGroupPermission,
} = require('./groupModerationService');
const {
  getNormalizedGroupActor,
  runGroupMembershipTransaction,
} = require('./groupMembershipFoundationService');
const {
  recordGroupAction,
} = require('./groupActionRecorder');
const {
  botError,
  retentionDate,
  writeAudit,
} = require('./botFoundationService');
const {
  enqueueBotUpdateInTransaction,
} = require('./botUpdateService');
const {
  assertBotTargetAllowed,
} = require('./botGovernanceService');

const requireFeature = () => {
  if (!isChatPhase7FeatureEnabled('botInteractions')) {
    throw botError(404, 'Bot interactions are not enabled', 'FEATURE_DISABLED');
  }
};
const maxBotsPerConversation = () => Math.max(
  1,
  Math.min(
    200,
    Number(process.env.CHAT_BOT_MAX_INSTALLATIONS_PER_CONVERSATION) || 50
  )
);
const normalizeExpectedVersion = value => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw botError(400, 'A non-negative expected version is required', 'INVALID_VERSION');
  }
  return parsed;
};
const normalizePrivacyMode = value => {
  const mode = value === undefined ? 'inherit' : String(value);
  if (!['inherit', 'enabled', 'disabled'].includes(mode)) {
    throw botError(400, 'Invalid bot privacy mode', 'BOT_PRIVACY_MODE_INVALID');
  }
  return mode;
};
const normalizeInstallationPermissions = value => {
  const input = value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
  const normalized = { ...BOT_INSTALLATION_DEFAULT_PERMISSIONS };
  for (const key of BOT_INSTALLATION_PERMISSION_KEYS) {
    if (typeof input[key] === 'boolean') normalized[key] = input[key];
  }
  if (
    Object.keys(input).some(
      key => !BOT_INSTALLATION_PERMISSION_KEYS.includes(key)
    )
  ) {
    throw botError(
      400,
      'Unknown bot installation permission',
      'BOT_INSTALLATION_PERMISSION_INVALID'
    );
  }
  return normalized;
};
const serializeInstallation = (installation, bot) => ({
  installationId: installation.installationId,
  bot: {
    botId: bot.botId,
    username: bot.username,
    displayName: bot.displayName,
    verificationStatus: bot.verificationStatus,
    status: bot.status,
  },
  status: installation.status,
  privacyMode: installation.privacyMode,
  effectivePrivacyMode: installation.privacyMode === 'inherit'
    ? bot.privacyMode
    : installation.privacyMode,
  permissions: installation.permissions,
  version: installation.version,
  createdAt: installation.createdAt,
  updatedAt: installation.updatedAt,
});
const assertSafeGrant = ({ actor, bot, privacyMode, permissions }) => {
  if (!bot.allowedScopes.includes('groups:read')) {
    throw botError(
      409,
      'Bot does not have group read scope',
      'BOT_GROUP_SCOPE_REQUIRED'
    );
  }
  const elevated = (
    privacyMode === 'disabled'
    || permissions.readAllMessages
    || permissions.manageMessages
    || permissions.manageMembers
  );
  if (elevated && actor.membership.role !== 'owner') {
    throw botError(
      403,
      'Only the group owner can grant expanded bot access',
      'BOT_ELEVATED_PERMISSION_OWNER_REQUIRED'
    );
  }
  if (privacyMode !== 'disabled' && permissions.readAllMessages) {
    throw botError(
      400,
      'Read-all permission requires disabled privacy mode',
      'BOT_PRIVACY_PERMISSION_CONFLICT'
    );
  }
  if (
    (
      permissions.sendMessages
      || permissions.sendMedia
      || permissions.createPolls
      || permissions.manageMessages
      || permissions.manageMembers
    )
    && !bot.allowedScopes.includes('groups:write')
  ) {
    throw botError(
      409,
      'Bot does not have group write scope',
      'BOT_GROUP_WRITE_SCOPE_REQUIRED'
    );
  }
};
const writeInstallationNotices = async ({
  installation,
  bot,
  actorUserId,
  action,
  session,
}) => {
  const groupAction = action === 'installation_added'
    ? 'bot_installed'
    : (action === 'installation_removed' ? 'bot_removed' : 'bot_updated');
  await recordGroupAction({
    conversationId: installation.conversation,
    groupId: installation.legacyGroup,
    type: groupAction,
    actorUserId,
    data: {
      botId: bot.botId,
      botUsername: bot.username,
      botPrivacyMode: installation.privacyMode,
    },
    serviceEventType: groupAction,
    serviceEventVisibility: 'members',
    session,
  });
  await writeAudit({
    bot: bot._id,
    action,
    actorUser: actorUserId,
    previousState: action === 'installation_added'
      ? 'none'
      : `v${Math.max(0, installation.version - 1)}`,
    nextState: `${installation.status}:${installation.privacyMode}:v${installation.version}`,
    session,
  });
  await enqueueBotUpdateInTransaction({
    bot,
    type: 'membership.changed',
    sourceEventId: `installation:${installation.installationId}:v${installation.version}`,
    sourceConversation: installation.conversation,
    payload: {
      installation_id: installation.installationId,
      conversation_id: String(installation.conversation),
      conversation_type: 'group',
      status: installation.status,
      privacy_mode: installation.privacyMode,
      permissions: Object.fromEntries(
        BOT_INSTALLATION_PERMISSION_KEYS.map(key => [
          key,
          Boolean(installation.permissions[key]),
        ])
      ),
      version: installation.version,
    },
    session,
  });
};

const installBotInGroup = async ({
  groupId,
  actorUserId,
  botId,
  privacyMode,
  permissions,
  expectedVersion = null,
}) => {
  requireFeature();
  return runGroupMembershipTransaction(async session => {
    const actor = await requireGroupPermission({
      groupId,
      userId: actorUserId,
      permission: 'manageConversation',
      session,
    });
    if (!['group', 'forum'].includes(actor.conversation.type)) {
      throw botError(409, 'Bots can be installed only in groups', 'BOT_GROUP_REQUIRED');
    }
    const bot = await BotAccount.findOne({
      botId: String(botId || '').trim().toLowerCase(),
      status: 'active',
    }).session(session);
    if (!bot) throw botError(404, 'Active bot not found', 'BOT_NOT_FOUND');
    await assertBotTargetAllowed({
      bot,
      conversationId: actor.conversation._id,
      conversationType: actor.conversation.type,
      session,
    });
    const normalizedPrivacy = normalizePrivacyMode(privacyMode);
    const normalizedPermissions = normalizeInstallationPermissions(permissions);
    assertSafeGrant({
      actor,
      bot,
      privacyMode: normalizedPrivacy === 'inherit'
        ? bot.privacyMode
        : normalizedPrivacy,
      permissions: normalizedPermissions,
    });
    let installation = await BotInstallation.findOne({
      bot: bot._id,
      conversation: actor.conversation._id,
    }).session(session);
    if (!installation) {
      if (expectedVersion !== null) {
        throw botError(409, 'Bot installation does not exist', 'BOT_INSTALLATION_VERSION_CONFLICT');
      }
      const activeCount = await BotInstallation.countDocuments({
        conversation: actor.conversation._id,
        status: 'active',
      }).session(session);
      if (activeCount >= maxBotsPerConversation()) {
        throw botError(
          409,
          'Group bot installation limit reached',
          'BOT_INSTALLATION_LIMIT_REACHED'
        );
      }
      [installation] = await BotInstallation.create([{
        installationId: crypto.randomUUID(),
        bot: bot._id,
        conversation: actor.conversation._id,
        legacyGroup: groupId,
        privacyMode: normalizedPrivacy,
        permissions: normalizedPermissions,
        installedBy: actorUserId,
        updatedBy: actorUserId,
        retentionReviewAt: retentionDate(),
      }], { session });
      await writeInstallationNotices({
        installation,
        bot,
        actorUserId,
        action: 'installation_added',
        session,
      });
    } else {
      const version = normalizeExpectedVersion(expectedVersion);
      installation = await BotInstallation.findOneAndUpdate(
        { _id: installation._id, version },
        {
          $set: {
            status: 'active',
            privacyMode: normalizedPrivacy,
            permissions: normalizedPermissions,
            updatedBy: actorUserId,
            removedAt: null,
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session }
      );
      if (!installation) {
        throw botError(409, 'Bot installation version changed', 'BOT_INSTALLATION_VERSION_CONFLICT');
      }
      await writeInstallationNotices({
        installation,
        bot,
        actorUserId,
        action: 'installation_updated',
        session,
      });
    }
    return serializeInstallation(installation, bot);
  });
};

const removeBotFromGroup = async ({
  groupId,
  actorUserId,
  installationId,
  expectedVersion,
}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedVersion);
  return runGroupMembershipTransaction(async session => {
    const actor = await requireGroupPermission({
      groupId,
      userId: actorUserId,
      permission: 'manageConversation',
      session,
    });
    const current = await BotInstallation.findOne({
      installationId,
      conversation: actor.conversation._id,
    }).session(session);
    if (!current) {
      throw botError(404, 'Bot installation not found', 'BOT_INSTALLATION_NOT_FOUND');
    }
    const bot = await BotAccount.findById(current.bot).session(session);
    if (!bot) throw botError(409, 'Bot installation requires repair', 'BOT_NOT_FOUND');
    if (current.status === 'removed') return serializeInstallation(current, bot);
    const installation = await BotInstallation.findOneAndUpdate(
      { _id: current._id, status: 'active', version },
      {
        $set: {
          status: 'removed',
          removedAt: new Date(),
          updatedBy: actorUserId,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    );
    if (!installation) {
      throw botError(409, 'Bot installation version changed', 'BOT_INSTALLATION_VERSION_CONFLICT');
    }
    await writeInstallationNotices({
      installation,
      bot,
      actorUserId,
      action: 'installation_removed',
      session,
    });
    return serializeInstallation(installation, bot);
  });
};

const listGroupBots = async ({ groupId, userId }) => {
  requireFeature();
  const actor = await getNormalizedGroupActor({
    groupId,
    userId,
  });
  const installations = await BotInstallation.find({
    conversation: actor.conversation._id,
    status: 'active',
  })
    .sort({ createdAt: 1, _id: 1 })
    .limit(maxBotsPerConversation())
    .populate('bot');
  return installations
    .filter(row => row.bot)
    .map(row => serializeInstallation(row, row.bot));
};

const removeUserBotInstallationData = async ({ userId }) => {
  await BotInstallation.updateMany(
    { $or: [{ installedBy: userId }, { updatedBy: userId }] },
    { $set: { installedBy: null, updatedBy: null } }
  );
};

module.exports = {
  installBotInGroup,
  removeBotFromGroup,
  listGroupBots,
  removeUserBotInstallationData,
  normalizeInstallationPermissions,
  assertSafeGrant,
};
