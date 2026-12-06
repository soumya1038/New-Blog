const crypto = require('crypto');
const GroupAdminAction = require('../models/GroupAdminAction');
const GroupServiceEvent = require('../models/GroupServiceEvent');
const { isChatPhase3FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  GROUP_ADMIN_ACTION_TYPES,
  GROUP_SERVICE_EVENT_TYPES,
} = require('../utils/groupAuditTypes');
const { GROUP_PERMISSION_KEYS } = require('../utils/groupPermissionTemplates');

const actionRetentionDays = Math.max(
  30,
  Math.min(3650, Number(process.env.CHAT_GROUP_ACTION_RETENTION_REVIEW_DAYS) || 365)
);
const featureEnabled = () => isChatPhase3FeatureEnabled('groupAudit');
const clientError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const normalizeText = (value, maxLength) => String(value || '').trim().slice(0, maxLength);
const normalizeActionData = data => {
  const input = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  const output = {};
  if (input.templateKey) output.templateKey = normalizeText(input.templateKey, 64);
  if (Array.isArray(input.restrictedActions)) {
    output.restrictedActions = [...new Set(
      input.restrictedActions.map(String).filter(item => GROUP_PERMISSION_KEYS.includes(item))
    )];
  }
  if (input.until) output.until = new Date(input.until);
  if (['private', 'public'].includes(input.visibility)) output.visibility = input.visibility;
  if (input.username) output.username = normalizeText(input.username, 32);
  if (['all', 'new_members'].includes(input.historyVisibility)) {
    output.historyVisibility = input.historyVisibility;
  }
  if (input.contentProtectionEnabled !== undefined) {
    output.contentProtectionEnabled = input.contentProtectionEnabled === true;
  }
  if (input.inviteFingerprint) {
    output.inviteFingerprint = normalizeText(input.inviteFingerprint, 12);
  }
  if (input.approvalRequired !== undefined) {
    output.approvalRequired = input.approvalRequired === true;
  }
  if (input.botId) output.botId = normalizeText(input.botId, 36);
  if (input.botUsername) {
    output.botUsername = normalizeText(input.botUsername, 32);
  }
  if (['inherit', 'enabled', 'disabled'].includes(input.botPrivacyMode)) {
    output.botPrivacyMode = input.botPrivacyMode;
  }
  if (
    ['open', 'reviewing', 'resolved', 'dismissed', 'withdrawn'].includes(input.reportStatus)
  ) {
    output.reportStatus = input.reportStatus;
  }
  return output;
};

const recordGroupAction = async ({
  conversationId,
  groupId,
  type,
  actorUserId,
  targetUserId = null,
  subjectMessageId = null,
  subjectReportId = null,
  data = {},
  privateReason = '',
  serviceEventType = null,
  serviceEventVisibility = 'members',
  session = null,
  occurredAt = new Date(),
} = {}) => {
  if (!featureEnabled()) return null;
  if (!GROUP_ADMIN_ACTION_TYPES.includes(type)) {
    throw clientError(500, 'Unknown server admin action', 'UNKNOWN_ADMIN_ACTION');
  }
  if (serviceEventType && !GROUP_SERVICE_EVENT_TYPES.includes(serviceEventType)) {
    throw clientError(500, 'Unknown server service event', 'UNKNOWN_SERVICE_EVENT');
  }
  const { encrypt } = require('../utils/encryption');
  const safeData = normalizeActionData(data);
  const [action] = await GroupAdminAction.create([{
    actionId: crypto.randomUUID(),
    conversation: conversationId,
    legacyGroup: groupId,
    type,
    actor: actorUserId,
    targetUser: targetUserId,
    subjectMessage: subjectMessageId,
    subjectReport: subjectReportId,
    data: safeData,
    privateReasonEncrypted: privateReason ? encrypt(normalizeText(privateReason, 500)) : '',
    occurredAt,
    retentionReviewAt: new Date(
      Date.now() + (actionRetentionDays * 24 * 60 * 60 * 1000)
    ),
  }], { session });

  let event = null;
  if (serviceEventType) {
    [event] = await GroupServiceEvent.create([{
      eventId: crypto.randomUUID(),
      conversation: conversationId,
      legacyGroup: groupId,
      sourceAction: action._id,
      type: serviceEventType,
      actor: actorUserId,
      targetUser: targetUserId,
      visibility: serviceEventVisibility === 'admins' ? 'admins' : 'members',
      data: safeData,
      occurredAt,
    }], { session });
  }
  return { action, event };
};

module.exports = {
  featureEnabled,
  normalizeActionData,
  recordGroupAction,
};
