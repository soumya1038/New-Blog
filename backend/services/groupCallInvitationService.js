const crypto = require('crypto');
const mongoose = require('mongoose');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const ConversationMember = require('../models/ConversationMember');
const GroupCallInvitation = require('../models/GroupCallInvitation');
const GroupCallRoom = require('../models/GroupCallRoom');
const { isChatPhase6FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  getNormalizedGroupActor,
  runGroupMembershipTransaction,
} = require('./groupMembershipFoundationService');
const { requireGroupPermission } = require('./groupModerationService');

const invitationError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const requireFeature = () => {
  if (
    !isChatPhase6FeatureEnabled('groupCallFoundation')
    || !isChatPhase6FeatureEnabled('voiceChat')
  ) {
    throw invitationError(404, 'Voice-chat invitations are not enabled', 'FEATURE_DISABLED');
  }
};
const boundedInteger = (value, fallback, min, max) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
};
const invitationBatchLimit = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_INVITATION_BATCH_LIMIT,
  100,
  1,
  500
);
const reminderLeadMinutes = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_REMINDER_LEAD_MINUTES,
  15,
  1,
  1440
);
const retentionReviewDays = () => boundedInteger(
  process.env.CHAT_GROUP_CALL_RETENTION_REVIEW_DAYS,
  365,
  1,
  3650
);
const plusDays = (date, days) => new Date(date.getTime() + days * 86400000);
const toObjectId = (value, label) => {
  if (!mongoose.isValidObjectId(value)) {
    throw invitationError(400, `Invalid ${label}`, 'INVALID_IDENTIFIER');
  }
  return new mongoose.Types.ObjectId(String(value));
};
const normalizeInvitees = values => {
  if (!Array.isArray(values) || !values.length) {
    throw invitationError(400, 'At least one invitee is required', 'INVITEES_REQUIRED');
  }
  const unique = [...new Set(values.map(String))];
  if (
    unique.length > invitationBatchLimit()
    || unique.some(value => !mongoose.isValidObjectId(value))
  ) {
    throw invitationError(400, 'Invalid voice-chat invitee batch', 'INVALID_INVITEE_BATCH');
  }
  return unique.map(value => new mongoose.Types.ObjectId(value));
};
const reminderTime = ({ scheduledAt, now }) => new Date(Math.max(
  now.getTime(),
  scheduledAt.getTime() - reminderLeadMinutes() * 60 * 1000
));
const serializeInvitation = invitation => {
  const value = invitation?.toObject
    ? invitation.toObject()
    : { ...(invitation || {}) };
  delete value.invitedBy;
  delete value.reminderClaimToken;
  delete value.__v;
  return value;
};
const createOutboxEvent = async ({
  eventId,
  aggregateId,
  conversation,
  eventType,
  invitee,
  payload,
  session,
}) => ChatOutboxEvent.findOneAndUpdate(
  { eventId },
  {
    $setOnInsert: {
      eventId,
      aggregateType: 'call',
      aggregateId,
      conversation,
      audienceType: 'explicit',
      eventType,
      payload: {
        audienceUserIds: [String(invitee)],
        ...payload,
      },
      status: 'pending',
      attempts: 0,
      nextAttemptAt: new Date(),
    },
  },
  {
    upsert: true,
    returnDocument: 'after',
    setDefaultsOnInsert: true,
    session,
  }
);

const inviteVoiceChatMembers = async ({
  callId,
  actorId,
  inviteeIds,
  now = new Date(),
}) => {
  requireFeature();
  const actor = toObjectId(actorId, 'actor');
  const invitees = normalizeInvitees(inviteeIds);
  return runGroupMembershipTransaction(async session => {
    const room = await GroupCallRoom.findOne({
      callId: String(callId || '').trim().toLowerCase(),
      mode: 'voice_chat',
      status: 'scheduled',
      activeSlot: null,
    }).session(session);
    if (!room) {
      throw invitationError(404, 'Scheduled voice chat not found', 'VOICE_CHAT_NOT_FOUND');
    }
    await requireGroupPermission({
      groupId: room.group,
      userId: actor,
      permission: 'manageCalls',
      session,
    });
    const activeMembers = await ConversationMember.find({
      conversation: room.conversation,
      user: { $in: invitees },
      status: 'active',
    }).select('user').session(session).lean();
    const activeIds = new Set(activeMembers.map(item => String(item.user)));
    if (activeIds.size !== invitees.length) {
      throw invitationError(
        409,
        'Every invitee must be an active group member',
        'INVITEE_MEMBERSHIP_REQUIRED'
      );
    }
    const reminderAt = reminderTime({ scheduledAt: room.scheduledAt, now });
    const invitations = [];
    for (const invitee of invitees) {
      let invitation = await GroupCallInvitation.findOne({
        callRoom: room._id,
        invitee,
      }).session(session);
      if (!invitation) {
        [invitation] = await GroupCallInvitation.create([{
          invitationId: crypto.randomUUID(),
          callRoom: room._id,
          callId: room.callId,
          conversation: room.conversation,
          invitee,
          invitedBy: actor,
          status: 'invited',
          version: 0,
          invitedAt: now,
          reminderAt,
          reminderStatus: 'pending',
          reminderAttempts: 0,
          reminderNextAttemptAt: reminderAt,
          retentionReviewAt: plusDays(now, retentionReviewDays()),
        }], { session });
      } else if (invitation.status === 'declined') {
        invitation.status = 'invited';
        invitation.invitedBy = actor;
        invitation.invitedAt = now;
        invitation.respondedAt = null;
        invitation.reminderAt = reminderAt;
        invitation.reminderStatus = 'pending';
        invitation.reminderAttempts = 0;
        invitation.reminderNextAttemptAt = reminderAt;
        invitation.reminderSentAt = null;
        invitation.reminderLastErrorCode = '';
        invitation.version += 1;
        await invitation.save({ session });
      }
      await createOutboxEvent({
        eventId: `call.voice_chat.invited:${invitation.invitationId}:${invitation.version}`,
        aggregateId: invitation._id,
        conversation: room.conversation,
        eventType: 'call.voice_chat.invited',
        invitee,
        payload: {
          invitationId: invitation.invitationId,
          callId: room.callId,
          groupId: String(room.group),
          title: room.title,
          scheduledAt: room.scheduledAt,
          version: invitation.version,
        },
        session,
      });
      invitations.push(serializeInvitation(invitation));
    }
    return { invitations };
  });
};

const respondVoiceChatInvitation = async ({
  invitationId,
  userId,
  response,
  expectedVersion,
  now = new Date(),
}) => {
  requireFeature();
  const user = toObjectId(userId, 'user');
  const safeResponse = String(response || '').trim().toLowerCase();
  if (!['accepted', 'declined'].includes(safeResponse)) {
    throw invitationError(400, 'Invitation response must be accepted or declined', 'INVALID_INVITATION_RESPONSE');
  }
  const version = Number(expectedVersion);
  if (!Number.isInteger(version) || version < 0) {
    throw invitationError(400, 'expectedVersion is required', 'EXPECTED_VERSION_REQUIRED');
  }
  return runGroupMembershipTransaction(async session => {
    const invitation = await GroupCallInvitation.findOne({
      invitationId: String(invitationId || '').trim().toLowerCase(),
      invitee: user,
    }).session(session);
    if (!invitation) {
      throw invitationError(404, 'Voice-chat invitation not found', 'INVITATION_NOT_FOUND');
    }
    const room = await GroupCallRoom.findById(invitation.callRoom).session(session);
    if (!room || room.status !== 'scheduled') {
      throw invitationError(409, 'The scheduled voice chat is no longer available', 'INVITATION_NOT_ACTIVE');
    }
    await getNormalizedGroupActor({
      groupId: room.group,
      userId: user,
      session,
    });
    const updated = await GroupCallInvitation.findOneAndUpdate(
      {
        _id: invitation._id,
        status: 'invited',
        version,
      },
      {
        $set: {
          status: safeResponse,
          respondedAt: now,
          ...(safeResponse === 'declined'
            ? { reminderStatus: 'skipped' }
            : {}),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    );
    if (!updated) {
      throw invitationError(409, 'Invitation state changed', 'INVITATION_VERSION_CONFLICT');
    }
    return { invitation: serializeInvitation(updated) };
  });
};

const listMyVoiceChatInvitations = async ({
  userId,
  after = null,
  limit = 20,
}) => {
  requireFeature();
  const user = toObjectId(userId, 'user');
  const cursor = after ? toObjectId(after, 'cursor') : null;
  const safeLimit = boundedInteger(limit, 20, 1, 100);
  const rows = await GroupCallInvitation.find({
    invitee: user,
    status: { $in: ['invited', 'accepted'] },
    ...(cursor ? { _id: { $gt: cursor } } : {}),
  })
    .sort({ _id: 1 })
    .limit(safeLimit + 1)
    .lean();
  const hasMore = rows.length > safeLimit;
  const items = hasMore ? rows.slice(0, safeLimit) : rows;
  const rooms = await GroupCallRoom.find({
    _id: { $in: items.map(item => item.callRoom) },
    status: 'scheduled',
  }).select('callId group title scheduledAt maxParticipants').lean();
  const roomById = new Map(rooms.map(room => [String(room._id), room]));
  const memberships = await ConversationMember.find({
    conversation: { $in: items.map(item => item.conversation) },
    user,
    status: 'active',
  }).select('conversation').lean();
  const activeConversationIds = new Set(
    memberships.map(item => String(item.conversation))
  );
  const visible = items
    .filter(item => (
      roomById.has(String(item.callRoom))
      && activeConversationIds.has(String(item.conversation))
    ))
    .map(item => ({
      invitation: serializeInvitation(item),
      room: roomById.get(String(item.callRoom)),
    }));
  return {
    items: visible,
    nextCursor: hasMore ? String(items[items.length - 1]._id) : null,
  };
};

const transitionVoiceChatInvitations = async ({
  room,
  status,
  eventType = null,
  session,
  now = new Date(),
}) => {
  const invitations = await GroupCallInvitation.find({
    callRoom: room._id,
    status: { $in: ['invited', 'accepted'] },
  }).session(session);
  if (!invitations.length) return { transitioned: 0 };
  for (const invitation of invitations) {
    if (status) {
      invitation.status = status;
      invitation.version += 1;
    }
    if (invitation.reminderStatus === 'pending' || invitation.reminderStatus === 'retry') {
      invitation.reminderStatus = 'skipped';
    }
    await invitation.save({ session });
    if (eventType) {
      await createOutboxEvent({
        eventId: `${eventType}:${invitation.invitationId}:${invitation.version}`,
        aggregateId: invitation._id,
        conversation: room.conversation,
        eventType,
        invitee: invitation.invitee,
        payload: {
          invitationId: invitation.invitationId,
          callId: room.callId,
          groupId: String(room.group),
          title: room.title,
          scheduledAt: room.scheduledAt,
          version: invitation.version,
        },
        session,
      });
    }
  }
  return { transitioned: invitations.length };
};

const removeUserGroupCallInvitationData = async ({ userId, session = null }) => {
  const user = toObjectId(userId, 'user');
  await GroupCallInvitation.updateMany(
    { invitedBy: user },
    { $set: { invitedBy: null } },
    { session }
  );
  const invitations = await GroupCallInvitation.find({ invitee: user })
    .select('_id')
    .session(session)
    .lean();
  const invitationIds = invitations.map(item => item._id);
  await ChatOutboxEvent.deleteMany(
    {
      aggregateType: 'call',
      aggregateId: { $in: invitationIds },
      status: { $in: ['pending', 'failed'] },
    },
    { session }
  );
  return GroupCallInvitation.deleteMany({ invitee: user }, { session });
};

module.exports = {
  createOutboxEvent,
  inviteVoiceChatMembers,
  listMyVoiceChatInvitations,
  removeUserGroupCallInvitationData,
  respondVoiceChatInvitation,
  transitionVoiceChatInvitations,
};
