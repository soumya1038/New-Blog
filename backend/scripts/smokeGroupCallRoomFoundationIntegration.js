#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED = 'true';
process.env.LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || 'phase6-local-key';
process.env.LIVEKIT_API_SECRET =
  process.env.LIVEKIT_API_SECRET || 'phase6_local_secret_at_least_32_characters';
process.env.LIVEKIT_WS_URL = process.env.LIVEKIT_WS_URL || 'wss://phase6.invalid';

const assert = require('assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const GroupCallAccessGrant = require('../models/GroupCallAccessGrant');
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
  endGroupCallRoom,
  getActiveGroupCallRoom,
  issueGroupCallAccessGrant,
  joinGroupCallRoom,
  removeUserGroupCallRoomData,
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
  const adminId = new mongoose.Types.ObjectId();
  const memberId = new mongoose.Types.ObjectId();
  const outsiderId = new mongoose.Types.ObjectId();
  const groupId = new mongoose.Types.ObjectId();
  const roomIds = [];
  let conversationId = null;

  try {
    await runGroupMembershipTransaction(async session => {
      const group = new Group({
        _id: groupId,
        name: 'Phase 6 group-call integration',
        createdBy: ownerId,
        owner: ownerId,
        members: [ownerId, adminId, memberId],
        admins: [ownerId],
        coAdmins: [adminId],
      });
      await group.save({ session });
      await reconcileNormalizedGroupState({ groupId, session });
      const conversation = await Conversation.findOne({ legacyGroup: groupId })
        .session(session);
      conversationId = conversation._id;
    });

    const ownerDeviceHash = 'a'.repeat(64);
    const adminDeviceHash = 'b'.repeat(64);
    const memberDeviceHash = 'c'.repeat(64);
    const outsiderDeviceHash = 'd'.repeat(64);

    await expectCode(
      () => createGroupCallRoom({
        groupId,
        actorId: memberId,
        deviceIdHash: memberDeviceHash,
      }),
      'PERMISSION_DENIED'
    );

    const created = await createGroupCallRoom({
      groupId,
      actorId: ownerId,
      deviceIdHash: ownerDeviceHash,
      callType: 'video',
      title: 'Architecture review',
    });
    roomIds.push(created.room._id);
    assert.equal(created.room.status, 'active');
    assert.equal(created.room.version, 0);
    assert.equal(created.room.providerRoomName, undefined);
    assert.equal(created.participant.role, 'host');
    assert.equal(created.participant.providerIdentity, undefined);
    assert.equal(created.participant.deviceIdHash, undefined);

    await expectCode(
      () => createGroupCallRoom({
        groupId,
        actorId: adminId,
        deviceIdHash: adminDeviceHash,
      }),
      'ACTIVE_GROUP_CALL_EXISTS'
    );
    await expectCode(
      () => joinGroupCallRoom({
        callId: created.room.callId,
        userId: outsiderId,
        deviceIdHash: outsiderDeviceHash,
      }),
      'GROUP_CALL_MEMBERSHIP_REQUIRED'
    );

    const memberJoin = await joinGroupCallRoom({
      callId: created.room.callId,
      userId: memberId,
      deviceIdHash: memberDeviceHash,
    });
    assert.equal(memberJoin.participant.role, 'speaker');
    assert.equal(memberJoin.idempotentReplay, false);
    const memberReplay = await joinGroupCallRoom({
      callId: created.room.callId,
      userId: memberId,
      deviceIdHash: memberDeviceHash,
    });
    assert.equal(memberReplay.idempotentReplay, true);
    assert.equal(
      String(memberReplay.participant._id),
      String(memberJoin.participant._id)
    );

    const memberGrantResult = await issueGroupCallAccessGrant({
      callId: created.room.callId,
      userId: memberId,
      deviceIdHash: memberDeviceHash,
    });
    assert.ok(memberGrantResult.token);
    assert.equal(memberGrantResult.wsUrl, process.env.LIVEKIT_WS_URL);
    const decodedMemberGrant = jwt.decode(memberGrantResult.token);
    assert.match(decodedMemberGrant.sub, /^lkp_[a-f0-9]{32}$/);
    assert.match(decodedMemberGrant.video.room, /^lk_group_[a-f0-9]{32}$/);
    assert.deepEqual(
      new Set(decodedMemberGrant.video.canPublishSources),
      new Set(['microphone', 'camera', 'screen_share', 'screen_share_audio'])
    );
    assert.equal(decodedMemberGrant.video.canPublishData, false);
    assert.equal(decodedMemberGrant.name, undefined);

    const persistedMemberGrant = await GroupCallAccessGrant.findOne({
      grantId: memberGrantResult.grant.grantId,
    }).select('+tokenHash').lean();
    assert.match(persistedMemberGrant.tokenHash, /^[a-f0-9]{64}$/);
    assert.notEqual(persistedMemberGrant.tokenHash, memberGrantResult.token);
    assert.equal(
      Object.prototype.hasOwnProperty.call(persistedMemberGrant, 'token'),
      false
    );

    const adminJoin = await joinGroupCallRoom({
      callId: created.room.callId,
      userId: adminId,
      deviceIdHash: adminDeviceHash,
    });
    assert.equal(adminJoin.participant.role, 'administrator');
    const adminGrant = await issueGroupCallAccessGrant({
      callId: created.room.callId,
      userId: adminId,
      deviceIdHash: adminDeviceHash,
    });
    await ConversationMember.updateOne(
      { conversation: conversationId, user: adminId },
      { $set: { 'permissions.manageCalls': false } }
    );
    const downgradedGrant = await issueGroupCallAccessGrant({
      callId: created.room.callId,
      userId: adminId,
      deviceIdHash: adminDeviceHash,
    });
    assert.equal(downgradedGrant.participant.role, 'speaker');
    const revokedAdminGrant = await GroupCallAccessGrant.findOne({
      grantId: adminGrant.grant.grantId,
    }).lean();
    assert.ok(revokedAdminGrant.revokedAt);
    assert.equal(revokedAdminGrant.revokeReason, 'permissions_changed');
    assert.equal(
      await GroupCallProviderCommand.countDocuments({
        callRoom: created.room._id,
        type: 'update_permissions',
      }),
      1
    );

    await expectCode(
      () => endGroupCallRoom({
        callId: created.room.callId,
        actorId: memberId,
        expectedVersion: 0,
      }),
      'PERMISSION_DENIED'
    );
    await expectCode(
      () => endGroupCallRoom({
        callId: created.room.callId,
        actorId: ownerId,
        expectedVersion: 9,
      }),
      'GROUP_CALL_VERSION_CONFLICT'
    );

    const ended = await endGroupCallRoom({
      callId: created.room.callId,
      actorId: ownerId,
      expectedVersion: 0,
      now: new Date(created.room.startedAt.getTime() + 5000),
    });
    assert.equal(ended.room.status, 'ended');
    assert.equal(ended.room.activeSlot, null);
    assert.equal(ended.room.durationSeconds, 5);
    assert.equal(ended.room.endReason, 'administrator_ended');
    assert.equal(ended.room.version, 1);
    assert.equal(
      await GroupCallProviderCommand.countDocuments({
        callRoom: created.room._id,
        type: 'end_room',
      }),
      1
    );
    assert.equal(
      await GroupCallParticipant.countDocuments({
        callRoom: created.room._id,
        state: { $ne: 'left' },
      }),
      0
    );
    assert.equal(
      await GroupCallAccessGrant.countDocuments({
        callRoom: created.room._id,
        revokedAt: null,
      }),
      0
    );
    await expectCode(
      () => endGroupCallRoom({
        callId: created.room.callId,
        actorId: outsiderId,
        expectedVersion: 1,
      }),
      'GROUP_CALL_MEMBERSHIP_REQUIRED'
    );
    const endReplay = await endGroupCallRoom({
      callId: created.room.callId,
      actorId: ownerId,
      expectedVersion: 1,
    });
    assert.equal(endReplay.idempotentReplay, true);

    await ConversationMember.updateOne(
      { conversation: conversationId, user: adminId },
      { $set: { 'permissions.manageCalls': true } }
    );
    const second = await createGroupCallRoom({
      groupId,
      actorId: adminId,
      deviceIdHash: adminDeviceHash,
      callType: 'audio',
    });
    roomIds.push(second.room._id);
    const active = await getActiveGroupCallRoom({ groupId, userId: memberId });
    assert.equal(active.callId, second.room.callId);
    assert.equal(active.providerRoomName, undefined);

    const secondMemberJoin = await joinGroupCallRoom({
      callId: second.room.callId,
      userId: memberId,
      deviceIdHash: memberDeviceHash,
    });
    const secondMemberGrant = await issueGroupCallAccessGrant({
      callId: second.room.callId,
      userId: memberId,
      deviceIdHash: memberDeviceHash,
    });
    const decodedAudioGrant = jwt.decode(secondMemberGrant.token);
    assert.deepEqual(
      new Set(decodedAudioGrant.video.canPublishSources),
      new Set(['microphone', 'screen_share', 'screen_share_audio'])
    );
    await GroupCallParticipant.updateOne(
      { _id: secondMemberJoin.participant._id },
      { $set: { state: 'active', joinedAt: new Date() } }
    );
    await GroupCallRoom.updateOne(
      { _id: second.room._id },
      { $set: { participantCount: 1, speakerCount: 1 } }
    );
    const activeLegBeforeCleanup = await GroupCallParticipant.findById(
      secondMemberJoin.participant._id
    ).select('+providerIdentity').lean();
    const activeRoomBeforeCleanup = await GroupCallRoom.findById(
      second.room._id
    ).select('+providerRoomName').lean();
    assert.equal(activeLegBeforeCleanup.state, 'active');
    assert.match(activeLegBeforeCleanup.providerIdentity, /^lkp_[a-f0-9]{32}$/);
    assert.match(activeRoomBeforeCleanup.providerRoomName, /^lk_group_[a-f0-9]{32}$/);

    const memberCleanup = await removeUserGroupCallRoomData({ userId: memberId });
    assert.equal(memberCleanup.participants, 2);
    assert.ok(memberCleanup.grants >= 2);
    assert.equal(memberCleanup.providerCommandsQueued, 1);
    const secondAfterMemberCleanup = await GroupCallRoom.findById(second.room._id).lean();
    assert.equal(secondAfterMemberCleanup.participantCount, 0);
    assert.equal(secondAfterMemberCleanup.speakerCount, 0);
    const commandsAfterMemberCleanup = await GroupCallProviderCommand.find({
      callRoom: second.room._id,
    }).lean();
    const memberRemovalCommand = commandsAfterMemberCleanup.find(
      command => command.type === 'remove_participant'
    );
    assert.ok(
      memberRemovalCommand,
      `expected remove command, found ${JSON.stringify(
        commandsAfterMemberCleanup.map(command => ({
          type: command.type,
          participant: command.participant,
          status: command.status,
        }))
      )}`
    );
    assert.equal(memberRemovalCommand.participant, null);

    const creatorCleanup = await removeUserGroupCallRoomData({ userId: adminId });
    assert.equal(creatorCleanup.participants, 2);
    const secondAfterCreatorCleanup = await GroupCallRoom.findById(second.room._id).lean();
    assert.equal(secondAfterCreatorCleanup.status, 'ended');
    assert.equal(secondAfterCreatorCleanup.activeSlot, null);
    assert.equal(secondAfterCreatorCleanup.createdBy, null);
    assert.equal(secondAfterCreatorCleanup.endReason, 'account_deleted');

    console.log('group-call normalized membership, least-privilege token, permission downgrade, lifecycle, count repair and account cleanup integration smoke ok');
  } finally {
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
    console.error(`[group-call-room-foundation-smoke] ${error.stack || error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect().catch(() => {}));
