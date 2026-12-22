const crypto = require('crypto');
const GroupCallProviderCommand = require('../models/GroupCallProviderCommand');

const retentionReviewDays = () => {
  const parsed = Number(process.env.CHAT_GROUP_CALL_RETENTION_REVIEW_DAYS);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 3650 ? parsed : 365;
};
const plusDays = (date, days) => new Date(date.getTime() + days * 86400000);
const commandError = message => Object.assign(
  new Error(message),
  { statusCode: 500, code: 'GROUP_CALL_PROVIDER_COMMAND_INVALID' }
);
const normalizeProviderRoomName = value => {
  const normalized = String(value || '').trim();
  if (!/^lk_group_[a-f0-9]{32}$/.test(normalized)) {
    throw commandError('Invalid provider room command target');
  }
  return normalized;
};
const normalizeProviderIdentity = (value, required) => {
  const normalized = String(value || '').trim();
  if (required && !/^lkp_[a-f0-9]{32}$/.test(normalized)) {
    throw commandError('Invalid provider participant command target');
  }
  return normalized;
};
const normalizePermissions = value => ({
  canPublishAudio: value?.canPublishAudio === true,
  canPublishVideo: value?.canPublishVideo === true,
  canPublishScreen: value?.canPublishScreen === true,
});

const enqueueGroupCallProviderCommand = async ({
  type,
  callRoom,
  participant = null,
  providerRoomName,
  providerIdentity = '',
  permissions = {},
  version,
  session = null,
  now = new Date(),
}) => {
  if (!['end_room', 'update_permissions', 'remove_participant'].includes(type)) {
    throw commandError('Invalid provider command type');
  }
  const participantTargeted = type !== 'end_room';
  const safeProviderRoomName = normalizeProviderRoomName(providerRoomName);
  const safeProviderIdentity = normalizeProviderIdentity(
    providerIdentity,
    participantTargeted
  );
  const safeVersion = Math.max(0, Number(version) || 0);
  const dedupeKey = [
    type,
    String(callRoom),
    participantTargeted ? safeProviderIdentity : 'room',
    safeVersion,
  ].join(':');
  return GroupCallProviderCommand.findOneAndUpdate(
    { dedupeKey },
    {
      $setOnInsert: {
        commandId: crypto.randomUUID(),
        dedupeKey,
        type,
        targetVersion: safeVersion,
        callRoom,
        participant,
        providerRoomName: safeProviderRoomName,
        providerIdentity: safeProviderIdentity,
        permissions: normalizePermissions(permissions),
        status: 'pending',
        attempts: 0,
        nextAttemptAt: now,
        retentionReviewAt: plusDays(now, retentionReviewDays()),
      },
    },
    {
      upsert: true,
      returnDocument: 'after',
      setDefaultsOnInsert: true,
      session,
    }
  );
};

module.exports = { enqueueGroupCallProviderCommand };
