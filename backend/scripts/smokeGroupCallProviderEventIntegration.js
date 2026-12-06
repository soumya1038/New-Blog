#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED = 'true';
process.env.LIVEKIT_API_KEY = 'phase6-provider-key';
process.env.LIVEKIT_API_SECRET = 'phase6_provider_secret_at_least_32_characters';
process.env.LIVEKIT_WS_URL = 'wss://phase6-provider.invalid';
process.env.CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED = 'true';
process.env.CHAT_OPERATIONAL_LOG_SLOW_MS = '300000';

const assert = require('assert/strict');
const crypto = require('crypto');
const { AccessToken } = require('livekit-server-sdk');
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const GroupCallAccessGrant = require('../models/GroupCallAccessGrant');
const GroupCallParticipant = require('../models/GroupCallParticipant');
const GroupCallProviderEvent = require('../models/GroupCallProviderEvent');
const GroupCallRoom = require('../models/GroupCallRoom');
const ReadCursor = require('../models/ReadCursor');
const {
  reconcileNormalizedGroupState,
  runGroupMembershipTransaction,
} = require('../services/groupMembershipFoundationService');
const {
  processGroupCallProviderEvent,
  verifyLiveKitWebhookPayload,
} = require('../services/groupCallProviderEventService');
const {
  createGroupCallRoom,
  issueGroupCallAccessGrant,
  joinGroupCallRoom,
} = require('../services/groupCallRoomService');
const {
  getChatOperationalSnapshot,
  resetChatOperationalTelemetryForTests,
} = require('../utils/chatOperationalTelemetry');

const providerEvent = ({
  id,
  event,
  roomName,
  createdAt,
  participantIdentity,
}) => ({
  id,
  event,
  room: { name: roomName },
  createdAt: BigInt(createdAt),
  ...(participantIdentity
    ? { participant: { identity: participantIdentity } }
    : {}),
});

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  resetChatOperationalTelemetryForTests();

  const ownerId = new mongoose.Types.ObjectId();
  const memberId = new mongoose.Types.ObjectId();
  const groupId = new mongoose.Types.ObjectId();
  const ownerDeviceHash = 'e'.repeat(64);
  const memberDeviceHash = 'f'.repeat(64);
  let conversationId = null;
  let roomId = null;

  try {
    await runGroupMembershipTransaction(async session => {
      const group = new Group({
        _id: groupId,
        name: 'Phase 6 provider integration',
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

    const created = await createGroupCallRoom({
      groupId,
      actorId: ownerId,
      deviceIdHash: ownerDeviceHash,
    });
    roomId = created.room._id;
    const storedRoom = await GroupCallRoom.findById(roomId)
      .select('+providerRoomName')
      .lean();
    const ownerParticipant = await GroupCallParticipant.findById(
      created.participant._id
    ).select('+providerIdentity').lean();
    await issueGroupCallAccessGrant({
      callId: created.room.callId,
      userId: ownerId,
      deviceIdHash: ownerDeviceHash,
    });
    const memberJoin = await joinGroupCallRoom({
      callId: created.room.callId,
      userId: memberId,
      deviceIdHash: memberDeviceHash,
    });
    const memberParticipant = await GroupCallParticipant.findById(
      memberJoin.participant._id
    ).select('+providerIdentity').lean();
    await issueGroupCallAccessGrant({
      callId: created.room.callId,
      userId: memberId,
      deviceIdHash: memberDeviceHash,
    });

    const signatureTimestamp = Math.floor(Date.now() / 1000);
    const signedBody = JSON.stringify({
      event: 'room_started',
      id: 'evt_signature_0001',
      createdAt: String(signatureTimestamp),
      room: { name: storedRoom.providerRoomName },
    });
    const signingToken = new AccessToken(
      process.env.LIVEKIT_API_KEY,
      process.env.LIVEKIT_API_SECRET
    );
    signingToken.sha256 = crypto
      .createHash('sha256')
      .update(signedBody)
      .digest('base64');
    const authorization = await signingToken.toJwt();
    const verified = await verifyLiveKitWebhookPayload({
      body: Buffer.from(signedBody),
      authorization,
    });
    assert.equal(verified.event, 'room_started');
    assert.equal(verified.id, 'evt_signature_0001');
    await assert.rejects(
      () => verifyLiveKitWebhookPayload({
        body: Buffer.from(signedBody),
        authorization: `${authorization}broken`,
      }),
      error => error.code === 'INVALID_PROVIDER_SIGNATURE'
    );

    const baseSeconds = Math.floor(Date.now() / 1000);
    const ownerJoined = await processGroupCallProviderEvent({
      event: providerEvent({
        id: 'evt_owner_join_0001',
        event: 'participant_joined',
        roomName: storedRoom.providerRoomName,
        createdAt: baseSeconds,
        participantIdentity: ownerParticipant.providerIdentity,
      }),
    });
    assert.equal(ownerJoined.action, 'participant_activated');
    let projectedRoom = await GroupCallRoom.findById(roomId).lean();
    assert.equal(projectedRoom.participantCount, 1);
    assert.equal(projectedRoom.speakerCount, 1);

    const ownerDuplicate = await processGroupCallProviderEvent({
      event: providerEvent({
        id: 'evt_owner_join_0001',
        event: 'participant_joined',
        roomName: storedRoom.providerRoomName,
        createdAt: baseSeconds,
        participantIdentity: ownerParticipant.providerIdentity,
      }),
    });
    assert.equal(ownerDuplicate.duplicate, true);
    projectedRoom = await GroupCallRoom.findById(roomId).lean();
    assert.equal(projectedRoom.participantCount, 1);

    const memberJoined = await processGroupCallProviderEvent({
      event: providerEvent({
        id: 'evt_member_join_001',
        event: 'participant_joined',
        roomName: storedRoom.providerRoomName,
        createdAt: baseSeconds + 2,
        participantIdentity: memberParticipant.providerIdentity,
      }),
    });
    assert.equal(memberJoined.action, 'participant_activated');
    projectedRoom = await GroupCallRoom.findById(roomId).lean();
    assert.equal(projectedRoom.participantCount, 2);

    const staleLeave = await processGroupCallProviderEvent({
      event: providerEvent({
        id: 'evt_member_stale_01',
        event: 'participant_left',
        roomName: storedRoom.providerRoomName,
        createdAt: baseSeconds + 1,
        participantIdentity: memberParticipant.providerIdentity,
      }),
    });
    assert.equal(staleLeave.action, 'stale_event');
    projectedRoom = await GroupCallRoom.findById(roomId).lean();
    assert.equal(projectedRoom.participantCount, 2);

    const memberLeft = await processGroupCallProviderEvent({
      event: providerEvent({
        id: 'evt_member_left_001',
        event: 'participant_left',
        roomName: storedRoom.providerRoomName,
        createdAt: baseSeconds + 3,
        participantIdentity: memberParticipant.providerIdentity,
      }),
    });
    assert.equal(memberLeft.action, 'participant_left');
    projectedRoom = await GroupCallRoom.findById(roomId).lean();
    assert.equal(projectedRoom.participantCount, 1);

    const rejoined = await joinGroupCallRoom({
      callId: created.room.callId,
      userId: memberId,
      deviceIdHash: memberDeviceHash,
    });
    assert.equal(rejoined.rejoined, true);
    await issueGroupCallAccessGrant({
      callId: created.room.callId,
      userId: memberId,
      deviceIdHash: memberDeviceHash,
    });
    const memberReactivated = await processGroupCallProviderEvent({
      event: providerEvent({
        id: 'evt_member_rejoin01',
        event: 'participant_joined',
        roomName: storedRoom.providerRoomName,
        createdAt: baseSeconds + 4,
        participantIdentity: memberParticipant.providerIdentity,
      }),
    });
    assert.equal(memberReactivated.action, 'participant_activated');
    projectedRoom = await GroupCallRoom.findById(roomId).lean();
    assert.equal(projectedRoom.participantCount, 2);

    const unknownParticipant = await processGroupCallProviderEvent({
      event: providerEvent({
        id: 'evt_unknown_part_01',
        event: 'participant_joined',
        roomName: storedRoom.providerRoomName,
        createdAt: baseSeconds + 5,
        participantIdentity: `lkp_${'1'.repeat(32)}`,
      }),
    });
    assert.equal(unknownParticipant.action, 'unknown_participant');
    projectedRoom = await GroupCallRoom.findById(roomId).lean();
    assert.equal(projectedRoom.participantCount, 2);

    const roomFinished = await processGroupCallProviderEvent({
      event: providerEvent({
        id: 'evt_room_finish_001',
        event: 'room_finished',
        roomName: storedRoom.providerRoomName,
        createdAt: baseSeconds + 10,
      }),
    });
    assert.equal(roomFinished.action, 'room_ended');
    projectedRoom = await GroupCallRoom.findById(roomId).lean();
    assert.equal(projectedRoom.status, 'ended');
    assert.equal(projectedRoom.activeSlot, null);
    assert.equal(projectedRoom.endReason, 'provider_empty');
    assert.equal(projectedRoom.participantCount, 0);
    assert.equal(
      await GroupCallAccessGrant.countDocuments({
        callRoom: roomId,
        revokedAt: null,
      }),
      0
    );
    assert.equal(
      await GroupCallProviderEvent.countDocuments({ callRoom: roomId }),
      7
    );
    const joinMetric = getChatOperationalSnapshot().records.find(
      item => item.service === 'calls' && item.operation === 'group_call_join'
    );
    assert.equal(joinMetric.total, 3);
    assert.equal(joinMetric.outcomes.success, 3);

    console.log('signed LiveKit webhook, durable dedupe, provider-authoritative join/leave/rejoin, stale-event defense, room-finished reconciliation and non-duplicated join telemetry integration smoke ok');
  } finally {
    if (roomId) {
      await GroupCallProviderEvent.deleteMany({ callRoom: roomId });
      await GroupCallAccessGrant.deleteMany({ callRoom: roomId });
      await GroupCallParticipant.deleteMany({ callRoom: roomId });
      await GroupCallRoom.deleteOne({ _id: roomId });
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
    console.error(`[group-call-provider-event-smoke] ${error.stack || error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect().catch(() => {}));
