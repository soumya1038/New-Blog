#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE6_VOICE_CHAT_ENABLED = 'true';
process.env.LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || 'phase6-voice-key';
process.env.LIVEKIT_API_SECRET =
  process.env.LIVEKIT_API_SECRET || 'phase6_voice_secret_at_least_32_characters';
process.env.LIVEKIT_WS_URL = process.env.LIVEKIT_WS_URL || 'wss://phase6-voice.invalid';

const assert = require('assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const GroupCallAccessGrant = require('../models/GroupCallAccessGrant');
const GroupCallModerationAction = require('../models/GroupCallModerationAction');
const GroupCallParticipant = require('../models/GroupCallParticipant');
const GroupCallProviderCommand = require('../models/GroupCallProviderCommand');
const GroupCallRoom = require('../models/GroupCallRoom');
const ReadCursor = require('../models/ReadCursor');
const {
  reconcileNormalizedGroupState,
  runGroupMembershipTransaction,
} = require('../services/groupMembershipFoundationService');
const {
  createGroupCallRoom,
  cancelScheduledVoiceChat,
  endGroupCallRoom,
  issueGroupCallAccessGrant,
  joinGroupCallRoom,
  listGroupCallParticipants,
  listScheduledVoiceChats,
  moderateVoiceChatParticipant,
  scheduleVoiceChat,
  setVoiceChatHandRaised,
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
  const memberId = new mongoose.Types.ObjectId();
  const outsiderId = new mongoose.Types.ObjectId();
  const groupId = new mongoose.Types.ObjectId();
  const ownerDeviceHash = '4'.repeat(64);
  const memberDeviceHash = '5'.repeat(64);
  let conversationId = null;
  let roomId = null;
  const scheduledRoomIds = [];

  try {
    await runGroupMembershipTransaction(async session => {
      const group = new Group({
        _id: groupId,
        name: 'Phase 6 voice-chat integration',
        createdBy: ownerId,
        owner: ownerId,
        members: [ownerId, memberId],
        admins: [ownerId],
      });
      await group.save({ session });
      await reconcileNormalizedGroupState({ groupId, session });
      conversationId = (
        await Conversation.findOne({ legacyGroup: groupId }).session(session)
      )._id;
    });

    await expectCode(
      () => createGroupCallRoom({
        groupId,
        actorId: ownerId,
        deviceIdHash: ownerDeviceHash,
        mode: 'voice_chat',
        callType: 'video',
      }),
      'VOICE_CHAT_AUDIO_ONLY'
    );
    const created = await createGroupCallRoom({
      groupId,
      actorId: ownerId,
      deviceIdHash: ownerDeviceHash,
      mode: 'voice_chat',
      callType: 'audio',
      title: 'Town hall',
    });
    roomId = created.room._id;
    assert.equal(created.room.mode, 'voice_chat');
    assert.equal(created.room.callType, 'audio');

    const joined = await joinGroupCallRoom({
      callId: created.room.callId,
      userId: memberId,
      deviceIdHash: memberDeviceHash,
    });
    assert.equal(joined.participant.role, 'listener');
    const listenerGrant = await issueGroupCallAccessGrant({
      callId: created.room.callId,
      userId: memberId,
      deviceIdHash: memberDeviceHash,
    });
    const decodedListenerGrant = jwt.decode(listenerGrant.token);
    assert.equal(decodedListenerGrant.video.canPublish, false);
    assert.deepEqual(decodedListenerGrant.video.canPublishSources, []);

    const raised = await setVoiceChatHandRaised({
      callId: created.room.callId,
      userId: memberId,
      deviceIdHash: memberDeviceHash,
      raised: true,
      expectedVersion: 0,
    });
    assert.ok(raised.participant.handRaisedAt);
    assert.equal(raised.participant.version, 1);
    await expectCode(
      () => setVoiceChatHandRaised({
        callId: created.room.callId,
        userId: memberId,
        deviceIdHash: memberDeviceHash,
        raised: true,
        expectedVersion: 0,
      }),
      'GROUP_CALL_PARTICIPANT_VERSION_CONFLICT'
    );

    const roster = await listGroupCallParticipants({
      callId: created.room.callId,
      userId: ownerId,
      limit: 10,
    });
    assert.equal(roster.items.length, 2);
    assert.equal(roster.items.some(item => Object.hasOwn(item, '_id')), false);
    assert.ok(
      roster.items.find(item => item.participantId === joined.participant.participantId)
        .handRaisedAt
    );
    await expectCode(
      () => listGroupCallParticipants({
        callId: created.room.callId,
        userId: outsiderId,
      }),
      'GROUP_CALL_MEMBERSHIP_REQUIRED'
    );

    await GroupCallParticipant.updateOne(
      { _id: joined.participant._id },
      { $set: { state: 'active', joinedAt: new Date() } }
    );
    await GroupCallRoom.updateOne(
      { _id: roomId },
      {
        $set: {
          participantCount: 1,
          speakerCount: 0,
          listenerCount: 1,
        },
      }
    );

    await expectCode(
      () => moderateVoiceChatParticipant({
        callId: created.room.callId,
        actorId: memberId,
        participantId: joined.participant.participantId,
        action: 'promote_speaker',
        expectedVersion: 1,
      }),
      'PERMISSION_DENIED'
    );

    const promoted = await moderateVoiceChatParticipant({
      callId: created.room.callId,
      actorId: ownerId,
      participantId: joined.participant.participantId,
      action: 'promote_speaker',
      expectedVersion: 1,
    });
    assert.equal(promoted.participant.role, 'speaker');
    assert.equal(promoted.participant.handRaisedAt, null);
    assert.equal(promoted.participant.version, 2);
    let room = await GroupCallRoom.findById(roomId).lean();
    assert.equal(room.speakerCount, 1);
    assert.equal(room.listenerCount, 0);
    assert.ok(
      (await GroupCallAccessGrant.findOne({
        grantId: listenerGrant.grant.grantId,
      }).lean()).revokedAt
    );

    const speakerGrant = await issueGroupCallAccessGrant({
      callId: created.room.callId,
      userId: memberId,
      deviceIdHash: memberDeviceHash,
    });
    const decodedSpeakerGrant = jwt.decode(speakerGrant.token);
    assert.deepEqual(
      new Set(decodedSpeakerGrant.video.canPublishSources),
      new Set(['microphone', 'screen_share', 'screen_share_audio'])
    );

    const muted = await moderateVoiceChatParticipant({
      callId: created.room.callId,
      actorId: ownerId,
      participantId: joined.participant.participantId,
      action: 'mute',
      expectedVersion: 2,
    });
    assert.equal(muted.participant.mutedByAdministrator, true);
    assert.equal(muted.participant.canPublishAudio, false);
    assert.equal(muted.participant.version, 3);

    const unmuted = await moderateVoiceChatParticipant({
      callId: created.room.callId,
      actorId: ownerId,
      participantId: joined.participant.participantId,
      action: 'unmute',
      expectedVersion: 3,
    });
    assert.equal(unmuted.participant.mutedByAdministrator, false);
    assert.equal(unmuted.participant.canPublishAudio, true);
    assert.equal(unmuted.participant.version, 4);

    const listenerAgain = await moderateVoiceChatParticipant({
      callId: created.room.callId,
      actorId: ownerId,
      participantId: joined.participant.participantId,
      action: 'make_listener',
      expectedVersion: 4,
    });
    assert.equal(listenerAgain.participant.role, 'listener');
    assert.equal(listenerAgain.participant.canPublishAudio, false);
    assert.equal(listenerAgain.participant.version, 5);
    room = await GroupCallRoom.findById(roomId).lean();
    assert.equal(room.speakerCount, 0);
    assert.equal(room.listenerCount, 1);

    const removed = await moderateVoiceChatParticipant({
      callId: created.room.callId,
      actorId: ownerId,
      participantId: joined.participant.participantId,
      action: 'remove',
      expectedVersion: 5,
    });
    assert.equal(removed.participant.state, 'removed');
    assert.equal(removed.participant.version, 6);
    room = await GroupCallRoom.findById(roomId).lean();
    assert.equal(room.participantCount, 0);
    assert.equal(room.listenerCount, 0);
    await expectCode(
      () => joinGroupCallRoom({
        callId: created.room.callId,
        userId: memberId,
        deviceIdHash: memberDeviceHash,
      }),
      'GROUP_CALL_LEG_REVOKED'
    );

    assert.equal(
      await GroupCallModerationAction.countDocuments({ callRoom: roomId }),
      5
    );
    assert.equal(
      await GroupCallProviderCommand.countDocuments({
        callRoom: roomId,
        type: 'update_permissions',
      }),
      4
    );
    assert.equal(
      await GroupCallProviderCommand.countDocuments({
        callRoom: roomId,
        type: 'remove_participant',
      }),
      1
    );

    const ended = await endGroupCallRoom({
      callId: created.room.callId,
      actorId: ownerId,
      expectedVersion: 0,
    });
    assert.equal(ended.room.status, 'ended');

    const scheduleTime = new Date(Date.now() + 10 * 60 * 1000);
    await expectCode(
      () => scheduleVoiceChat({
        groupId,
        actorId: memberId,
        scheduledAt: scheduleTime,
        title: 'Unauthorized schedule',
      }),
      'PERMISSION_DENIED'
    );
    await expectCode(
      () => scheduleVoiceChat({
        groupId,
        actorId: ownerId,
        scheduledAt: new Date(Date.now() + 60 * 1000),
        title: 'Too soon',
      }),
      'INVALID_VOICE_CHAT_SCHEDULE'
    );
    const scheduledOne = await scheduleVoiceChat({
      groupId,
      actorId: ownerId,
      scheduledAt: scheduleTime,
      title: 'Scheduled town hall',
      maxParticipants: 50,
    });
    const scheduledTwo = await scheduleVoiceChat({
      groupId,
      actorId: ownerId,
      scheduledAt: new Date(scheduleTime.getTime() + 60 * 60 * 1000),
      title: 'Backup town hall',
    });
    scheduledRoomIds.push(scheduledOne.room._id, scheduledTwo.room._id);
    assert.equal(scheduledOne.room.status, 'scheduled');
    assert.equal(scheduledOne.room.activeSlot, null);
    assert.equal(scheduledOne.room.startedAt, null);
    const schedules = await listScheduledVoiceChats({
      groupId,
      userId: memberId,
      limit: 10,
    });
    assert.equal(schedules.items.length, 2);
    assert.equal(
      schedules.items.some(item => Object.hasOwn(item, 'providerRoomName')),
      false
    );

    const startedSchedule = await startScheduledVoiceChat({
      callId: scheduledOne.room.callId,
      actorId: ownerId,
      deviceIdHash: ownerDeviceHash,
      expectedVersion: 0,
    });
    assert.equal(startedSchedule.room.status, 'active');
    assert.equal(startedSchedule.room.version, 1);
    assert.equal(startedSchedule.participant.role, 'host');
    await expectCode(
      () => startScheduledVoiceChat({
        callId: scheduledTwo.room.callId,
        actorId: ownerId,
        deviceIdHash: ownerDeviceHash,
        expectedVersion: 0,
      }),
      'ACTIVE_GROUP_CALL_EXISTS'
    );
    const cancelledSchedule = await cancelScheduledVoiceChat({
      callId: scheduledTwo.room.callId,
      actorId: ownerId,
      expectedVersion: 0,
    });
    assert.equal(cancelledSchedule.room.status, 'cancelled');
    assert.equal(cancelledSchedule.room.endReason, 'administrator_cancelled');
    const endedSchedule = await endGroupCallRoom({
      callId: scheduledOne.room.callId,
      actorId: ownerId,
      expectedVersion: 1,
    });
    assert.equal(endedSchedule.room.status, 'ended');

    console.log('voice-chat listener grants, hand raise, roster privacy, versioned promotion/mute/demotion/removal, scheduling/start/cancel, audit and provider-command integration smoke ok');
  } finally {
    const cleanupRoomIds = [roomId, ...scheduledRoomIds].filter(Boolean);
    if (cleanupRoomIds.length) {
      await GroupCallModerationAction.deleteMany({ callRoom: { $in: cleanupRoomIds } });
      await GroupCallProviderCommand.deleteMany({ callRoom: { $in: cleanupRoomIds } });
      await GroupCallAccessGrant.deleteMany({ callRoom: { $in: cleanupRoomIds } });
      await GroupCallParticipant.deleteMany({ callRoom: { $in: cleanupRoomIds } });
      await GroupCallRoom.deleteMany({ _id: { $in: cleanupRoomIds } });
    }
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
    console.error(`[group-voice-chat-smoke] ${error.stack || error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect().catch(() => {}));
