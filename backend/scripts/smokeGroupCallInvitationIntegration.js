#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE6_VOICE_CHAT_ENABLED = 'true';
process.env.LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || 'phase6-invite-key';
process.env.LIVEKIT_API_SECRET =
  process.env.LIVEKIT_API_SECRET || 'phase6_invite_secret_at_least_32_characters';
process.env.LIVEKIT_WS_URL = process.env.LIVEKIT_WS_URL || 'wss://phase6-invite.invalid';

const assert = require('assert/strict');
const mongoose = require('mongoose');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const GroupCallAccessGrant = require('../models/GroupCallAccessGrant');
const GroupCallInvitation = require('../models/GroupCallInvitation');
const GroupCallModerationAction = require('../models/GroupCallModerationAction');
const GroupCallParticipant = require('../models/GroupCallParticipant');
const GroupCallProviderCommand = require('../models/GroupCallProviderCommand');
const GroupCallRoom = require('../models/GroupCallRoom');
const ReadCursor = require('../models/ReadCursor');
const {
  processVoiceChatReminderBatch,
} = require('../jobs/groupCallReminderWorker');
const {
  reconcileNormalizedGroupState,
  runGroupMembershipTransaction,
} = require('../services/groupMembershipFoundationService');
const {
  inviteVoiceChatMembers,
  listMyVoiceChatInvitations,
  removeUserGroupCallInvitationData,
  respondVoiceChatInvitation,
} = require('../services/groupCallInvitationService');
const {
  cancelScheduledVoiceChat,
  endGroupCallRoom,
  scheduleVoiceChat,
  startScheduledVoiceChat,
} = require('../services/groupCallRoomService');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error.code, code);
    return true;
  });
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });

  const ownerId = new mongoose.Types.ObjectId();
  const memberA = new mongoose.Types.ObjectId();
  const memberB = new mongoose.Types.ObjectId();
  const outsiderId = new mongoose.Types.ObjectId();
  const groupId = new mongoose.Types.ObjectId();
  const ownerDeviceHash = '6'.repeat(64);
  let conversationId = null;
  const roomIds = [];
  const invitationIds = [];

  try {
    await runGroupMembershipTransaction(async session => {
      const group = new Group({
        _id: groupId,
        name: 'Phase 6 invitation integration',
        createdBy: ownerId,
        owner: ownerId,
        members: [ownerId, memberA, memberB],
        admins: [ownerId],
      });
      await group.save({ session });
      await reconcileNormalizedGroupState({ groupId, session });
      conversationId = (
        await Conversation.findOne({ legacyGroup: groupId }).session(session)
      )._id;
    });

    const firstSchedule = await scheduleVoiceChat({
      groupId,
      actorId: ownerId,
      scheduledAt: new Date(Date.now() + 20 * 60 * 1000),
      title: 'Invitation proof',
    });
    roomIds.push(firstSchedule.room._id);

    await expectCode(
      () => inviteVoiceChatMembers({
        callId: firstSchedule.room.callId,
        actorId: memberA,
        inviteeIds: [memberB],
      }),
      'PERMISSION_DENIED'
    );
    await expectCode(
      () => inviteVoiceChatMembers({
        callId: firstSchedule.room.callId,
        actorId: ownerId,
        inviteeIds: [outsiderId],
      }),
      'INVITEE_MEMBERSHIP_REQUIRED'
    );

    const invited = await inviteVoiceChatMembers({
      callId: firstSchedule.room.callId,
      actorId: ownerId,
      inviteeIds: [memberA, memberB],
    });
    assert.equal(invited.invitations.length, 2);
    assert.equal(
      invited.invitations.some(item => Object.hasOwn(item, 'invitedBy')),
      false
    );
    invitationIds.push(...invited.invitations.map(item => item._id));
    assert.equal(
      await ChatOutboxEvent.countDocuments({
        aggregateId: { $in: invitationIds },
        eventType: 'call.voice_chat.invited',
      }),
      2
    );
    const replay = await inviteVoiceChatMembers({
      callId: firstSchedule.room.callId,
      actorId: ownerId,
      inviteeIds: [memberA],
    });
    assert.equal(
      String(replay.invitations[0]._id),
      String(invited.invitations.find(item => String(item.invitee) === String(memberA))._id)
    );
    assert.equal(
      await ChatOutboxEvent.countDocuments({
        aggregateId: { $in: invitationIds },
        eventType: 'call.voice_chat.invited',
      }),
      2
    );

    const invitationA = invited.invitations.find(
      item => String(item.invitee) === String(memberA)
    );
    const invitationB = invited.invitations.find(
      item => String(item.invitee) === String(memberB)
    );
    const myInvitations = await listMyVoiceChatInvitations({
      userId: memberA,
    });
    assert.equal(myInvitations.items.length, 1);
    assert.equal(myInvitations.items[0].room.title, 'Invitation proof');
    assert.equal(
      (await listMyVoiceChatInvitations({ userId: outsiderId })).items.length,
      0
    );

    const accepted = await respondVoiceChatInvitation({
      invitationId: invitationA.invitationId,
      userId: memberA,
      response: 'accepted',
      expectedVersion: 0,
    });
    assert.equal(accepted.invitation.status, 'accepted');
    assert.equal(accepted.invitation.version, 1);
    await expectCode(
      () => respondVoiceChatInvitation({
        invitationId: invitationA.invitationId,
        userId: memberA,
        response: 'declined',
        expectedVersion: 0,
      }),
      'INVITATION_VERSION_CONFLICT'
    );
    const declined = await respondVoiceChatInvitation({
      invitationId: invitationB.invitationId,
      userId: memberB,
      response: 'declined',
      expectedVersion: 0,
    });
    assert.equal(declined.invitation.reminderStatus, 'skipped');
    const reinvited = await inviteVoiceChatMembers({
      callId: firstSchedule.room.callId,
      actorId: ownerId,
      inviteeIds: [memberB],
    });
    assert.equal(reinvited.invitations[0].status, 'invited');
    assert.equal(reinvited.invitations[0].version, 2);
    assert.equal(
      await ChatOutboxEvent.countDocuments({
        aggregateId: invitationB._id,
        eventType: 'call.voice_chat.invited',
      }),
      2
    );

    await GroupCallInvitation.updateMany(
      { callRoom: firstSchedule.room._id },
      {
        $set: {
          reminderAt: new Date(0),
          reminderNextAttemptAt: new Date(0),
        },
      }
    );
    const reminderBatch = await processVoiceChatReminderBatch({ limit: 10 });
    assert.equal(reminderBatch.sent, 2);
    assert.equal(
      await ChatOutboxEvent.countDocuments({
        aggregateId: { $in: invitationIds },
        eventType: 'call.voice_chat.reminder',
      }),
      2
    );

    const started = await startScheduledVoiceChat({
      callId: firstSchedule.room.callId,
      actorId: ownerId,
      deviceIdHash: ownerDeviceHash,
      expectedVersion: 0,
    });
    assert.equal(started.room.status, 'active');
    assert.equal(
      await ChatOutboxEvent.countDocuments({
        aggregateId: { $in: invitationIds },
        eventType: 'call.voice_chat.started',
      }),
      2
    );
    await endGroupCallRoom({
      callId: firstSchedule.room.callId,
      actorId: ownerId,
      expectedVersion: 1,
    });
    assert.equal(
      await GroupCallInvitation.countDocuments({
        callRoom: firstSchedule.room._id,
        status: 'expired',
      }),
      2
    );

    const cancelSchedule = await scheduleVoiceChat({
      groupId,
      actorId: ownerId,
      scheduledAt: new Date(Date.now() + 30 * 60 * 1000),
      title: 'Cancellation proof',
    });
    roomIds.push(cancelSchedule.room._id);
    const cancelInvite = await inviteVoiceChatMembers({
      callId: cancelSchedule.room.callId,
      actorId: ownerId,
      inviteeIds: [memberA],
    });
    invitationIds.push(cancelInvite.invitations[0]._id);
    await cancelScheduledVoiceChat({
      callId: cancelSchedule.room.callId,
      actorId: ownerId,
      expectedVersion: 0,
    });
    const cancelled = await GroupCallInvitation.findById(
      cancelInvite.invitations[0]._id
    ).lean();
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.reminderStatus, 'skipped');
    assert.equal(
      await ChatOutboxEvent.countDocuments({
        aggregateId: cancelled._id,
        eventType: 'call.voice_chat.cancelled',
      }),
      1
    );

    const revokedSchedule = await scheduleVoiceChat({
      groupId,
      actorId: ownerId,
      scheduledAt: new Date(Date.now() + 40 * 60 * 1000),
      title: 'Membership revocation proof',
    });
    roomIds.push(revokedSchedule.room._id);
    const revokedInvite = await inviteVoiceChatMembers({
      callId: revokedSchedule.room.callId,
      actorId: ownerId,
      inviteeIds: [memberB],
    });
    invitationIds.push(revokedInvite.invitations[0]._id);
    await ConversationMember.updateOne(
      { conversation: conversationId, user: memberB },
      { $set: { status: 'removed', leftAt: new Date() } }
    );
    await GroupCallInvitation.updateOne(
      { _id: revokedInvite.invitations[0]._id },
      { $set: { reminderNextAttemptAt: new Date(0) } }
    );
    const revokedReminder = await processVoiceChatReminderBatch({ limit: 10 });
    assert.equal(revokedReminder.ignored, 1);
    assert.equal(
      (await GroupCallInvitation.findById(revokedInvite.invitations[0]._id).lean())
        .reminderStatus,
      'skipped'
    );

    const deletion = await removeUserGroupCallInvitationData({ userId: memberA });
    assert.ok(deletion.deletedCount >= 2);
    assert.equal(
      await GroupCallInvitation.countDocuments({ invitee: memberA }),
      0
    );

    console.log('voice-chat invitation membership authorization, idempotent/reinvite state, response versions, durable outbox notices, reminder dispatch, cancellation, revoked-member suppression and account deletion integration smoke ok');
  } finally {
    await ChatOutboxEvent.deleteMany({
      aggregateType: 'call',
      aggregateId: { $in: invitationIds },
    });
    await GroupCallInvitation.deleteMany({ callRoom: { $in: roomIds } });
    await GroupCallModerationAction.deleteMany({ callRoom: { $in: roomIds } });
    await GroupCallProviderCommand.deleteMany({ callRoom: { $in: roomIds } });
    await GroupCallAccessGrant.deleteMany({ callRoom: { $in: roomIds } });
    await GroupCallParticipant.deleteMany({ callRoom: { $in: roomIds } });
    await GroupCallRoom.deleteMany({ _id: { $in: roomIds } });
    if (conversationId) {
      await ReadCursor.deleteMany({ conversation: conversationId });
      await ConversationMember.deleteMany({ conversation: conversationId });
      await Conversation.deleteOne({ _id: conversationId });
    }
    await Group.deleteOne({ _id: groupId });
  }
};

run()
  .catch(error => {
    console.error(`[group-call-invitation-smoke] ${error.stack || error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect().catch(() => {}));
