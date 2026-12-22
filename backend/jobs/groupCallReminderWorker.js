const crypto = require('crypto');
const ConversationMember = require('../models/ConversationMember');
const GroupCallInvitation = require('../models/GroupCallInvitation');
const GroupCallRoom = require('../models/GroupCallRoom');
const { isChatPhase6FeatureEnabled } = require('../utils/chatFeatureFlags');
const { logError } = require('../utils/safeErrorLog');
const {
  runGroupMembershipTransaction,
} = require('../services/groupMembershipFoundationService');
const {
  createOutboxEvent,
} = require('../services/groupCallInvitationService');

const boundedInteger = (value, fallback, min, max) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
};
const intervalMs = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_REMINDER_INTERVAL_MS,
  5000,
  1000,
  60000
);
const leaseMs = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_REMINDER_LEASE_MS,
  30000,
  5000,
  300000
);
const batchSize = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_REMINDER_BATCH_SIZE,
  50,
  1,
  500
);
const maxAttempts = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_REMINDER_MAX_ATTEMPTS,
  8,
  1,
  50
);
const safeErrorCode = error => String(
  error?.code || error?.name || 'VOICE_CHAT_REMINDER_FAILED'
).replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 120);

const claimNextVoiceChatReminder = async (now = new Date()) => {
  const reminderClaimToken = crypto.randomUUID();
  return GroupCallInvitation.findOneAndUpdate(
    {
      status: { $in: ['invited', 'accepted'] },
      reminderNextAttemptAt: { $lte: now },
      $or: [
        { reminderStatus: { $in: ['pending', 'retry'] } },
        { reminderStatus: 'processing', reminderLeaseUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        reminderStatus: 'processing',
        reminderLeaseUntil: new Date(now.getTime() + leaseMs()),
        reminderClaimToken,
      },
      $inc: { reminderAttempts: 1 },
    },
    {
      returnDocument: 'after',
      sort: { reminderNextAttemptAt: 1, _id: 1 },
    }
  ).select('+reminderClaimToken');
};

const dispatchClaimedVoiceChatReminder = async ({
  invitation,
  now = new Date(),
}) => runGroupMembershipTransaction(async session => {
  const claimed = await GroupCallInvitation.findOne({
    _id: invitation._id,
    reminderStatus: 'processing',
    reminderClaimToken: invitation.reminderClaimToken,
  }).select('+reminderClaimToken').session(session);
  if (!claimed) {
    throw Object.assign(new Error('Voice-chat reminder claim was lost'), {
      code: 'VOICE_CHAT_REMINDER_CLAIM_LOST',
    });
  }
  const room = await GroupCallRoom.findOne({
    _id: claimed.callRoom,
    status: 'scheduled',
    mode: 'voice_chat',
    scheduledAt: { $gt: now },
  }).session(session);
  const membership = room
    ? await ConversationMember.exists({
        conversation: claimed.conversation,
        user: claimed.invitee,
        status: 'active',
      }).session(session)
    : null;
  if (!room || !membership || !['invited', 'accepted'].includes(claimed.status)) {
    claimed.reminderStatus = 'skipped';
    claimed.reminderLeaseUntil = null;
    claimed.reminderClaimToken = '';
    claimed.reminderLastErrorCode = '';
    await claimed.save({ session });
    return { sent: false, skipped: true };
  }
  await createOutboxEvent({
    eventId: `call.voice_chat.reminder:${claimed.invitationId}:${claimed.version}`,
    aggregateId: claimed._id,
    conversation: claimed.conversation,
    eventType: 'call.voice_chat.reminder',
    invitee: claimed.invitee,
    payload: {
      invitationId: claimed.invitationId,
      callId: room.callId,
      groupId: String(room.group),
      title: room.title,
      scheduledAt: room.scheduledAt,
      version: claimed.version,
    },
    session,
  });
  claimed.reminderStatus = 'sent';
  claimed.reminderSentAt = now;
  claimed.reminderLeaseUntil = null;
  claimed.reminderClaimToken = '';
  claimed.reminderLastErrorCode = '';
  await claimed.save({ session });
  return { sent: true, skipped: false };
});

const failClaimedVoiceChatReminder = async ({
  invitation,
  error,
  now = new Date(),
}) => {
  const dead = invitation.reminderAttempts >= maxAttempts();
  const retryMs = Math.min(
    5 * 60 * 1000,
    1000 * (2 ** Math.min(10, Math.max(0, invitation.reminderAttempts - 1)))
  );
  const result = await GroupCallInvitation.updateOne(
    {
      _id: invitation._id,
      reminderStatus: 'processing',
      reminderClaimToken: invitation.reminderClaimToken,
    },
    {
      $set: {
        reminderStatus: dead ? 'dead' : 'retry',
        reminderNextAttemptAt: dead
          ? invitation.reminderNextAttemptAt
          : new Date(now.getTime() + retryMs),
        reminderLeaseUntil: null,
        reminderClaimToken: '',
        reminderLastErrorCode: safeErrorCode(error),
      },
    }
  );
  if (result.modifiedCount !== 1) {
    throw Object.assign(new Error('Voice-chat reminder claim was lost'), {
      code: 'VOICE_CHAT_REMINDER_CLAIM_LOST',
    });
  }
};

const processVoiceChatReminderBatch = async ({ limit = batchSize() } = {}) => {
  if (
    !isChatPhase6FeatureEnabled('groupCallFoundation')
    || !isChatPhase6FeatureEnabled('voiceChat')
  ) {
    return { skipped: true, processed: 0, sent: 0, ignored: 0, retried: 0 };
  }
  let processed = 0;
  let sent = 0;
  let ignored = 0;
  let retried = 0;
  while (processed < limit) {
    const invitation = await claimNextVoiceChatReminder();
    if (!invitation) break;
    processed += 1;
    try {
      const result = await dispatchClaimedVoiceChatReminder({ invitation });
      if (result.sent) sent += 1;
      else ignored += 1;
    } catch (error) {
      await failClaimedVoiceChatReminder({ invitation, error });
      retried += 1;
    }
  }
  return { skipped: false, processed, sent, ignored, retried };
};

let timer = null;
let running = false;
const startVoiceChatReminderWorker = () => {
  if (
    timer
    || !isChatPhase6FeatureEnabled('groupCallFoundation')
    || !isChatPhase6FeatureEnabled('voiceChat')
  ) return timer;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await processVoiceChatReminderBatch();
    } finally {
      running = false;
    }
  };
  tick().catch(error => logError('[voice-chat-reminder] Startup batch failed:', error));
  timer = setInterval(() => {
    tick().catch(error => logError('[voice-chat-reminder] Batch failed:', error));
  }, intervalMs());
  timer.unref?.();
  return timer;
};
const stopVoiceChatReminderWorker = () => {
  if (timer) clearInterval(timer);
  timer = null;
  running = false;
};

module.exports = {
  claimNextVoiceChatReminder,
  dispatchClaimedVoiceChatReminder,
  processVoiceChatReminderBatch,
  startVoiceChatReminderWorker,
  stopVoiceChatReminderWorker,
};
