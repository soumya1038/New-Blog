const BOT_SCOPE_KEYS = Object.freeze([
  'updates:read',
  'messages:write',
  'media:write',
  'polls:write',
  'groups:read',
  'groups:write',
  'channels:read',
  'channels:write',
  'commands:manage',
  'callbacks:answer',
  'inline:query',
  'webhooks:manage',
]);

const BOT_TEAM_ROLES = Object.freeze([
  'owner',
  'administrator',
  'developer',
  'auditor',
]);

const BOT_AUDIT_ACTIONS = Object.freeze([
  'bot_created',
  'bot_updated',
  'bot_suspended',
  'bot_reactivated',
  'verification_changed',
  'review_submitted',
  'review_approved',
  'review_rejected',
  'review_reset',
  'sandbox_grant_created',
  'sandbox_grant_revoked',
  'report_reviewed',
  'report_bot_suspended',
  'report_bot_restored',
  'team_member_added',
  'team_member_role_changed',
  'team_member_removed',
  'token_created',
  'token_rotated',
  'token_revoked',
  'owner_account_cleanup_blocked',
  'team_account_removed',
  'webhook_configured',
  'webhook_rotated',
  'webhook_paused',
  'webhook_resumed',
  'webhook_disabled',
  'update_dead_lettered',
  'update_requeued',
  'installation_added',
  'installation_updated',
  'installation_removed',
  'commands_changed',
]);

const BOT_UPDATE_TYPES = Object.freeze([
  'message.created',
  'message.edited',
  'message.deleted',
  'membership.changed',
  'command.received',
  'callback_query.received',
  'inline_query.received',
  'poll.updated',
  'poll.answer_received',
]);

const BOT_INSTALLATION_PERMISSION_KEYS = Object.freeze([
  'receiveCommands',
  'receiveMentions',
  'readAllMessages',
  'sendMessages',
  'sendMedia',
  'createPolls',
  'manageMessages',
  'manageMembers',
]);

const BOT_INSTALLATION_DEFAULT_PERMISSIONS = Object.freeze({
  receiveCommands: true,
  receiveMentions: true,
  readAllMessages: false,
  sendMessages: false,
  sendMedia: false,
  createPolls: false,
  manageMessages: false,
  manageMembers: false,
});

const normalizeBotScopes = (values, {
  allowEmpty = false,
  maximum = BOT_SCOPE_KEYS.length,
} = {}) => {
  if (!Array.isArray(values)) return null;
  const normalized = [...new Set(values.map(value => String(value || '').trim()))]
    .sort();
  if (
    (!allowEmpty && normalized.length === 0)
    || normalized.length > maximum
    || normalized.some(value => !BOT_SCOPE_KEYS.includes(value))
  ) {
    return null;
  }
  return normalized;
};

module.exports = {
  BOT_SCOPE_KEYS,
  BOT_TEAM_ROLES,
  BOT_AUDIT_ACTIONS,
  BOT_UPDATE_TYPES,
  BOT_INSTALLATION_PERMISSION_KEYS,
  BOT_INSTALLATION_DEFAULT_PERMISSIONS,
  normalizeBotScopes,
};
