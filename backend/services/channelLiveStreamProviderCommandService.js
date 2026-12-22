const crypto = require('crypto');
const ChannelLiveStreamProviderCommand = require(
  '../models/ChannelLiveStreamProviderCommand'
);

const retentionReviewDays = () => {
  const parsed = Number(process.env.CHAT_LIVE_STREAM_RETENTION_REVIEW_DAYS);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 3650 ? parsed : 365;
};
const plusDays = (date, days) => new Date(date.getTime() + days * 86400000);
const commandError = message => Object.assign(
  new Error(message),
  { statusCode: 500, code: 'CHANNEL_LIVE_STREAM_PROVIDER_COMMAND_INVALID' }
);
const normalizeProviderRoomName = value => {
  const normalized = String(value || '').trim();
  if (!/^lk_stream_[a-f0-9]{32}$/.test(normalized)) {
    throw commandError('Invalid live-stream provider room target');
  }
  return normalized;
};
const normalizeProviderIdentity = (value, required) => {
  const normalized = String(value || '').trim();
  if (required && !/^lks_[a-f0-9]{32}$/.test(normalized)) {
    throw commandError('Invalid live-stream provider participant target');
  }
  return normalized;
};

const enqueueChannelLiveStreamProviderCommand = async ({
  type,
  liveStream,
  participant = null,
  providerRoomName,
  providerIdentity = '',
  version,
  session = null,
  now = new Date(),
}) => {
  if (!['end_room', 'remove_participant'].includes(type)) {
    throw commandError('Invalid live-stream provider command type');
  }
  const participantTargeted = type === 'remove_participant';
  const safeProviderRoomName = normalizeProviderRoomName(providerRoomName);
  const safeProviderIdentity = normalizeProviderIdentity(
    providerIdentity,
    participantTargeted
  );
  const safeVersion = Math.max(0, Number(version) || 0);
  const dedupeKey = [
    type,
    String(liveStream),
    participantTargeted ? safeProviderIdentity : 'room',
    safeVersion,
  ].join(':');
  return ChannelLiveStreamProviderCommand.findOneAndUpdate(
    { dedupeKey },
    {
      $setOnInsert: {
        commandId: crypto.randomUUID(),
        dedupeKey,
        type,
        targetVersion: safeVersion,
        liveStream,
        participant,
        providerRoomName: safeProviderRoomName,
        providerIdentity: safeProviderIdentity,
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

module.exports = { enqueueChannelLiveStreamProviderCommand };
