#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE6_PROVIDER_RECONCILIATION_ENABLED = 'true';
process.env.CHAT_GROUP_CALL_RECONCILIATION_MISSING_ROOM_GRACE_SECONDS = '60';
process.env.CHAT_GROUP_CALL_RECONCILIATION_JOINING_GRACE_SECONDS = '60';
process.env.LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || 'phase6-reconcile-key';
process.env.LIVEKIT_API_SECRET =
  process.env.LIVEKIT_API_SECRET || 'phase6_reconcile_secret_at_least_32_chars';
process.env.LIVEKIT_WS_URL =
  process.env.LIVEKIT_WS_URL || 'wss://phase6-reconcile.invalid';

const assert = require('assert/strict');
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const GroupCallAccessGrant = require('../models/GroupCallAccessGrant');
const GroupCallParticipant = require('../models/GroupCallParticipant');
const GroupCallProviderCommand = require('../models/GroupCallProviderCommand');
const GroupCallReconciliationState = require('../models/GroupCallReconciliationState');
const GroupCallRoom = require('../models/GroupCallRoom');
const ReadCursor = require('../models/ReadCursor');
const {
  reconcileNormalizedGroupState,
  runGroupMembershipTransaction,
} = require('../services/groupMembershipFoundationService');
const {
  claimGroupCallReconciliation,
  getGroupCallReconciliationStatus,
  reconcileGroupCallProviderState,
} = require('../services/groupCallReconciliationService');
const {
  createGroupCallRoom,
  issueGroupCallAccessGrant,
  joinGroupCallRoom,
} = require('../services/groupCallRoomService');

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });

  const now = new Date();
  const ownerId = new mongoose.Types.ObjectId();
  const absentMemberId = new mongoose.Types.ObjectId();
  const revokedMemberId = new mongoose.Types.ObjectId();
  const groupIds = [
    new mongoose.Types.ObjectId(),
    new mongoose.Types.ObjectId(),
    new mongoose.Types.ObjectId(),
  ];
  const conversationIds = [];
  const roomIds = [];
  const reconciliationKey = `livekit-test-${process.pid}`;
  const lockKey = `${reconciliationKey}-lock`;

  const createGroup = async ({ groupId, name, memberIds = [] }) => {
    await runGroupMembershipTransaction(async session => {
      const group = new Group({
        _id: groupId,
        name,
        createdBy: ownerId,
        owner: ownerId,
        members: [ownerId, ...memberIds],
        admins: [ownerId],
      });
      await group.save({ session });
      await reconcileNormalizedGroupState({ groupId, session });
      const conversation = await Conversation.findOne({
        legacyGroup: groupId,
      }).session(session);
      conversationIds.push(conversation._id);
    });
  };

  try {
    await createGroup({
      groupId: groupIds[0],
      name: 'Phase 6 reconciliation present room',
      memberIds: [absentMemberId, revokedMemberId],
    });
    await createGroup({
      groupId: groupIds[1],
      name: 'Phase 6 reconciliation missing room',
    });
    await createGroup({
      groupId: groupIds[2],
      name: 'Phase 6 reconciliation grace room',
    });

    const presentRoom = await createGroupCallRoom({
      groupId: groupIds[0],
      actorId: ownerId,
      deviceIdHash: '1'.repeat(64),
      now: new Date(now.getTime() - 120000),
    });
    roomIds.push(presentRoom.room._id);
    await issueGroupCallAccessGrant({
      callId: presentRoom.room.callId,
      userId: ownerId,
      deviceIdHash: '1'.repeat(64),
      now: new Date(now.getTime() - 110000),
    });
    const absentJoin = await joinGroupCallRoom({
      callId: presentRoom.room.callId,
      userId: absentMemberId,
      deviceIdHash: '2'.repeat(64),
    });
    await issueGroupCallAccessGrant({
      callId: presentRoom.room.callId,
      userId: absentMemberId,
      deviceIdHash: '2'.repeat(64),
      now: new Date(now.getTime() - 100000),
    });
    const revokedJoin = await joinGroupCallRoom({
      callId: presentRoom.room.callId,
      userId: revokedMemberId,
      deviceIdHash: '3'.repeat(64),
    });
    await issueGroupCallAccessGrant({
      callId: presentRoom.room.callId,
      userId: revokedMemberId,
      deviceIdHash: '3'.repeat(64),
      now: new Date(now.getTime() - 100000),
    });
    await GroupCallParticipant.updateOne(
      { _id: absentJoin.participant._id },
      {
        $set: {
          state: 'active',
          joinedAt: new Date(now.getTime() - 90000),
        },
      }
    );
    await GroupCallRoom.updateOne(
      { _id: presentRoom.room._id },
      {
        $set: {
          participantCount: 77,
          speakerCount: 77,
          listenerCount: 0,
        },
      }
    );
    await ConversationMember.deleteOne({
      conversation: conversationIds[0],
      user: revokedMemberId,
    });

    const missingRoom = await createGroupCallRoom({
      groupId: groupIds[1],
      actorId: ownerId,
      deviceIdHash: '4'.repeat(64),
      now: new Date(now.getTime() - 120000),
    });
    roomIds.push(missingRoom.room._id);
    const graceRoom = await createGroupCallRoom({
      groupId: groupIds[2],
      actorId: ownerId,
      deviceIdHash: '5'.repeat(64),
      now: new Date(now.getTime() - 5000),
    });
    roomIds.push(graceRoom.room._id);

    const storedPresentRoom = await GroupCallRoom.findById(
      presentRoom.room._id
    ).select('+providerRoomName').lean();
    const ownerParticipant = await GroupCallParticipant.findById(
      presentRoom.participant._id
    ).select('+providerIdentity').lean();
    const revokedParticipant = await GroupCallParticipant.findById(
      revokedJoin.participant._id
    ).select('+providerIdentity').lean();
    const unknownIdentity = 'external participant email must not persist';
    const providerRemovals = [];
    const provider = {
      listRooms: async () => [{ name: storedPresentRoom.providerRoomName }],
      listParticipants: async roomName => {
        assert.equal(roomName, storedPresentRoom.providerRoomName);
        return [
          { identity: ownerParticipant.providerIdentity },
          { identity: revokedParticipant.providerIdentity },
          { identity: unknownIdentity },
        ];
      },
      removeParticipant: async (roomName, identity) => {
        providerRemovals.push({ roomName, identity });
      },
    };

    const reconciled = await reconcileGroupCallProviderState({
      client: provider,
      reconciliationKey,
      now,
    });
    assert.equal(reconciled.skipped, false);
    assert.equal(reconciled.result.providerContacted, true);
    assert.equal(reconciled.result.roomsScanned, 3);
    assert.equal(reconciled.result.providerRoomsObserved, 1);
    assert.equal(reconciled.result.roomsEnded, 1);
    assert.equal(reconciled.result.missingRoomsDeferred, 1);
    assert.equal(reconciled.result.participantsActivated, 1);
    assert.equal(reconciled.result.participantsLeft, 1);
    assert.equal(reconciled.result.participantsRemoved, 1);
    assert.equal(reconciled.result.providerParticipantsRemoved, 1);
    assert.equal(reconciled.result.providerCommandsEnqueued, 1);
    assert.equal(reconciled.result.roomCountsRepaired, 1);
    assert.deepEqual(providerRemovals, [{
      roomName: storedPresentRoom.providerRoomName,
      identity: unknownIdentity,
    }]);

    const projectedPresentRoom = await GroupCallRoom.findById(
      presentRoom.room._id
    ).lean();
    assert.equal(projectedPresentRoom.participantCount, 1);
    assert.equal(projectedPresentRoom.speakerCount, 1);
    assert.equal(
      (await GroupCallParticipant.findById(presentRoom.participant._id).lean()).state,
      'active'
    );
    assert.equal(
      (await GroupCallParticipant.findById(absentJoin.participant._id).lean()).state,
      'left'
    );
    assert.equal(
      (await GroupCallParticipant.findById(revokedJoin.participant._id).lean()).state,
      'removed'
    );
    assert.equal(
      (await GroupCallRoom.findById(missingRoom.room._id).lean()).status,
      'ended'
    );
    assert.equal(
      (await GroupCallRoom.findById(graceRoom.room._id).lean()).status,
      'active'
    );
    const removalCommand = await GroupCallProviderCommand.findOne({
      callRoom: presentRoom.room._id,
      participant: revokedJoin.participant._id,
      type: 'remove_participant',
    }).select('+providerIdentity').lean();
    assert.equal(
      removalCommand.providerIdentity,
      revokedParticipant.providerIdentity
    );
    assert.equal(
      await GroupCallProviderCommand.exists({
        callRoom: presentRoom.room._id,
        providerIdentity: unknownIdentity,
      }),
      null
    );
    const status = await getGroupCallReconciliationStatus({
      reconciliationKey,
      now,
    });
    assert.equal(status.providerStatus, 'healthy');
    assert.equal(status.state.lastResult.providerContacted, true);
    assert.equal(Object.hasOwn(status.state, 'leaseToken'), false);
    assert.equal(
      (await getGroupCallReconciliationStatus({
        reconciliationKey: `${reconciliationKey}-unseen`,
        now,
      })).providerStatus,
      'unverified'
    );

    const firstLease = await claimGroupCallReconciliation({
      reconciliationKey: lockKey,
      now,
    });
    const secondLease = await claimGroupCallReconciliation({
      reconciliationKey: lockKey,
      now,
    });
    assert.ok(firstLease);
    assert.equal(secondLease, null);

    await assert.rejects(
      () => reconcileGroupCallProviderState({
        client: {
          listRooms: async () => {
            throw Object.assign(new Error('provider unavailable'), {
              code: 'LIVEKIT_UNAVAILABLE',
            });
          },
        },
        reconciliationKey,
        now: new Date(now.getTime() + 1000),
      }),
      error => error.code === 'LIVEKIT_UNAVAILABLE'
    );
    assert.equal(
      (await getGroupCallReconciliationStatus({
        reconciliationKey,
        now: new Date(now.getTime() + 1000),
      })).providerStatus,
      'failed'
    );

    console.log('group-call provider room/participant snapshot reconciliation, grace periods, normalized membership repair, unknown identity eviction without persistence, count repair, lease exclusion and honest health status integration smoke ok');
  } finally {
    await GroupCallProviderCommand.deleteMany({ callRoom: { $in: roomIds } });
    await GroupCallAccessGrant.deleteMany({ callRoom: { $in: roomIds } });
    await GroupCallParticipant.deleteMany({ callRoom: { $in: roomIds } });
    await GroupCallRoom.deleteMany({ _id: { $in: roomIds } });
    if (conversationIds.length) {
      await ReadCursor.deleteMany({ conversation: { $in: conversationIds } });
      await ConversationMember.deleteMany({
        conversation: { $in: conversationIds },
      });
      await Conversation.deleteMany({ _id: { $in: conversationIds } });
    }
    await Group.deleteMany({ _id: { $in: groupIds } });
    await GroupCallReconciliationState.deleteMany({
      reconciliationKey: {
        $in: [reconciliationKey, lockKey, `${reconciliationKey}-unseen`],
      },
    });
  }
};

run()
  .catch(error => {
    console.error(`[group-call-reconciliation-smoke] ${error.stack || error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect().catch(() => {}));
