#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE6_RECORDING_ENABLED = 'true';
process.env.CHAT_GROUP_CALL_RECORDING_CONSENT_VERSION = 'phase6-recording-v1';
process.env.CHAT_GROUP_CALL_RECORDING_CONSENT_WINDOW_SECONDS = '300';
process.env.CHAT_GROUP_CALL_RECORDING_WORKER_MAX_ATTEMPTS = '4';
process.env.CHAT_GROUP_CALL_RECORDING_S3_BUCKET = 'phase6-recordings-test';
process.env.CHAT_GROUP_CALL_RECORDING_S3_REGION = 'ap-south-1';
process.env.CHAT_GROUP_CALL_RECORDING_S3_ENDPOINT =
  'https://recording-storage.invalid';
process.env.CHAT_GROUP_CALL_RECORDING_S3_ACCESS_KEY =
  'phase6-recording-access-key';
process.env.CHAT_GROUP_CALL_RECORDING_S3_SECRET_KEY =
  'phase6-recording-secret-key-at-least-32-characters';
process.env.CHAT_GROUP_CALL_RECORDING_S3_FORCE_PATH_STYLE = 'true';
process.env.CHAT_GROUP_CALL_RECORDING_PRIVATE_BUCKET_CONFIRMED = 'true';
process.env.LIVEKIT_API_KEY =
  process.env.LIVEKIT_API_KEY || 'phase6-recording-livekit-key';
process.env.LIVEKIT_API_SECRET =
  process.env.LIVEKIT_API_SECRET
  || 'phase6_recording_livekit_secret_at_least_32_chars';
process.env.LIVEKIT_WS_URL =
  process.env.LIVEKIT_WS_URL || 'wss://phase6-recording.invalid';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Group = require('../models/Group');
const GroupCallAccessGrant = require('../models/GroupCallAccessGrant');
const GroupCallParticipant = require('../models/GroupCallParticipant');
const GroupCallProviderCommand = require('../models/GroupCallProviderCommand');
const GroupCallProviderEvent = require('../models/GroupCallProviderEvent');
const GroupCallRecording = require('../models/GroupCallRecording');
const GroupCallRecordingConsent = require('../models/GroupCallRecordingConsent');
const GroupCallRoom = require('../models/GroupCallRoom');
const ReadCursor = require('../models/ReadCursor');
const {
  EgressStatus,
} = require('@livekit/protocol');
const {
  processGroupCallProviderEvent,
} = require('../services/groupCallProviderEventService');
const {
  reconcileNormalizedGroupState,
  runGroupMembershipTransaction,
} = require('../services/groupMembershipFoundationService');
const {
  expirePendingRecordingConsents,
  getGroupCallRecordingDownload,
  requestGroupCallRecording,
  requestGroupCallRecordingDeletion,
  respondToGroupCallRecordingConsent,
  startGroupCallRecording,
  stopGroupCallRecording,
} = require('../services/groupCallRecordingService');
const {
  createGroupCallRoom,
  issueGroupCallAccessGrant,
  joinGroupCallRoom,
  removeUserGroupCallRoomData,
} = require('../services/groupCallRoomService');
const {
  processGroupCallRecordingBatch,
} = require('../jobs/groupCallRecordingWorker');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error.code, code);
    return true;
  });
};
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

  const ownerId = new mongoose.Types.ObjectId();
  const memberId = new mongoose.Types.ObjectId();
  const outsiderId = new mongoose.Types.ObjectId();
  const groupId = new mongoose.Types.ObjectId();
  const ownerDeviceHash = '6'.repeat(64);
  const memberDeviceHash = '7'.repeat(64);
  const outsiderDeviceHash = '8'.repeat(64);
  let conversationId = null;
  let roomId = null;
  const recordingIds = [];

  try {
    await runGroupMembershipTransaction(async session => {
      const group = new Group({
        _id: groupId,
        name: 'Phase 6 recording integration',
        createdBy: ownerId,
        owner: ownerId,
        members: [ownerId, memberId, outsiderId],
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
      callType: 'video',
    });
    roomId = created.room._id;
    const memberJoin = await joinGroupCallRoom({
      callId: created.room.callId,
      userId: memberId,
      deviceIdHash: memberDeviceHash,
    });
    await issueGroupCallAccessGrant({
      callId: created.room.callId,
      userId: ownerId,
      deviceIdHash: ownerDeviceHash,
    });
    await issueGroupCallAccessGrant({
      callId: created.room.callId,
      userId: memberId,
      deviceIdHash: memberDeviceHash,
    });
    const storedRoom = await GroupCallRoom.findById(roomId)
      .select('+providerRoomName')
      .lean();
    const ownerParticipant = await GroupCallParticipant.findById(
      created.participant._id
    ).select('+providerIdentity').lean();
    const memberParticipant = await GroupCallParticipant.findById(
      memberJoin.participant._id
    ).select('+providerIdentity').lean();
    const baseSeconds = Math.floor(Date.now() / 1000);
    await processGroupCallProviderEvent({
      event: providerEvent({
        id: 'evt_record_owner_join_01',
        event: 'participant_joined',
        roomName: storedRoom.providerRoomName,
        createdAt: baseSeconds,
        participantIdentity: ownerParticipant.providerIdentity,
      }),
    });
    await processGroupCallProviderEvent({
      event: providerEvent({
        id: 'evt_record_member_join1',
        event: 'participant_joined',
        roomName: storedRoom.providerRoomName,
        createdAt: baseSeconds + 1,
        participantIdentity: memberParticipant.providerIdentity,
      }),
    });

    let room = await GroupCallRoom.findById(roomId).lean();
    await expectCode(
      () => requestGroupCallRecording({
        callId: room.callId,
        actorId: memberId,
        expectedRoomVersion: room.version,
      }),
      'PERMISSION_DENIED'
    );

    const declinedRequest = await requestGroupCallRecording({
      callId: room.callId,
      actorId: ownerId,
      expectedRoomVersion: room.version,
    });
    recordingIds.push(declinedRequest.recording.recordingId);
    assert.equal(declinedRequest.recording.status, 'consent_pending');
    assert.equal(declinedRequest.recording.requiredConsentCount, 2);
    assert.equal(declinedRequest.recording.storageObjectKey, undefined);
    assert.equal(declinedRequest.recording.requestedBy, undefined);
    assert.equal(declinedRequest.ownConsent.status, 'pending');

    await expectCode(
      () => joinGroupCallRoom({
        callId: room.callId,
        userId: outsiderId,
        deviceIdHash: '9'.repeat(64),
      }),
      'GROUP_CALL_RECORDING_JOIN_BLOCKED'
    );
    const bypassParticipantId = crypto.randomUUID();
    const [bypassParticipant] = await GroupCallParticipant.create([{
      participantId: bypassParticipantId,
      callRoom: roomId,
      callId: room.callId,
      user: outsiderId,
      deviceIdHash: outsiderDeviceHash,
      providerIdentity: `lkp_${bypassParticipantId.replace(/-/g, '')}`,
      role: 'speaker',
      state: 'joining',
      canPublishAudio: true,
      canPublishVideo: true,
      canPublishScreen: true,
      version: 0,
    }]);
    await GroupCallAccessGrant.create({
      grantId: crypto.randomUUID(),
      callRoom: roomId,
      participant: bypassParticipant._id,
      user: outsiderId,
      tokenHash: crypto.randomBytes(32).toString('hex'),
      role: 'speaker',
      canPublishAudio: true,
      canPublishVideo: true,
      canPublishScreen: true,
      issuedAt: new Date(),
      expiresAt: new Date(Date.now() + 600000),
    });
    const bypassJoin = await processGroupCallProviderEvent({
      event: providerEvent({
        id: 'evt_record_bypass_join1',
        event: 'participant_joined',
        roomName: storedRoom.providerRoomName,
        createdAt: baseSeconds + 2,
        participantIdentity: bypassParticipant.providerIdentity,
      }),
    });
    assert.equal(bypassJoin.action, 'recording_consent_required');
    assert.equal(
      (await GroupCallParticipant.findById(bypassParticipant._id).lean()).state,
      'removed'
    );
    assert.equal(
      await GroupCallProviderCommand.countDocuments({
        participant: bypassParticipant._id,
        type: 'remove_participant',
      }),
      1
    );

    const ownerConsent = await respondToGroupCallRecordingConsent({
      recordingId: declinedRequest.recording.recordingId,
      userId: ownerId,
      decision: 'approved',
      expectedVersion: 0,
    });
    assert.equal(ownerConsent.ownConsent.status, 'approved');
    assert.equal(ownerConsent.recording.approvedConsentCount, 1);
    await expectCode(
      () => respondToGroupCallRecordingConsent({
        recordingId: declinedRequest.recording.recordingId,
        userId: memberId,
        decision: 'declined',
        expectedVersion: 9,
      }),
      'GROUP_CALL_RECORDING_CONSENT_VERSION_CONFLICT'
    );
    const declined = await respondToGroupCallRecordingConsent({
      recordingId: declinedRequest.recording.recordingId,
      userId: memberId,
      decision: 'declined',
      expectedVersion: 0,
    });
    assert.equal(declined.recording.status, 'cancelled');
    assert.equal(declined.recording.declinedConsentCount, 1);
    assert.equal(
      (await GroupCallRoom.findById(roomId).lean()).recordingStatus,
      'disabled'
    );

    room = await GroupCallRoom.findById(roomId).lean();
    const approvedRequest = await requestGroupCallRecording({
      callId: room.callId,
      actorId: ownerId,
      expectedRoomVersion: room.version,
    });
    recordingIds.push(approvedRequest.recording.recordingId);
    const ownerApproved = await respondToGroupCallRecordingConsent({
      recordingId: approvedRequest.recording.recordingId,
      userId: ownerId,
      decision: 'approved',
      expectedVersion: 0,
    });
    const memberApproved = await respondToGroupCallRecordingConsent({
      recordingId: approvedRequest.recording.recordingId,
      userId: memberId,
      decision: 'approved',
      expectedVersion: 0,
    });
    assert.equal(ownerApproved.recording.status, 'consent_pending');
    assert.equal(memberApproved.recording.status, 'ready');
    assert.equal(
      (await GroupCallRoom.findById(roomId).lean()).recordingStatus,
      'consent_approved'
    );

    await expectCode(
      () => startGroupCallRecording({
        recordingId: approvedRequest.recording.recordingId,
        actorId: memberId,
        expectedVersion: memberApproved.recording.version,
      }),
      'PERMISSION_DENIED'
    );
    const queuedStart = await startGroupCallRecording({
      recordingId: approvedRequest.recording.recordingId,
      actorId: ownerId,
      expectedVersion: memberApproved.recording.version,
    });
    assert.equal(queuedStart.recording.status, 'start_pending');

    let egressObjectKey = '';
    const egressId = 'EG_phase6_recording_001';
    const provider = {
      listEgress: async options => {
        if (options?.egressId) {
          return [{
            egressId,
            roomName: storedRoom.providerRoomName,
            status: EgressStatus.EGRESS_COMPLETE,
            fileResults: [{ filename: egressObjectKey }],
          }];
        }
        return [];
      },
      startRoomCompositeEgress: async (roomName, output, options) => {
        assert.equal(roomName, storedRoom.providerRoomName);
        assert.equal(options.videoOnly, false);
        egressObjectKey = output.file.filepath;
        assert.match(
          egressObjectKey,
          /^group-call-recordings\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.mp4$/
        );
        assert.equal(
          output.file.output.value.secret,
          process.env.CHAT_GROUP_CALL_RECORDING_S3_SECRET_KEY
        );
        return {
          egressId,
          roomName,
          status: EgressStatus.EGRESS_ACTIVE,
        };
      },
      stopEgress: async id => {
        assert.equal(id, egressId);
        return {
          egressId,
          roomName: storedRoom.providerRoomName,
          status: EgressStatus.EGRESS_ENDING,
        };
      },
    };
    const startedBatch = await processGroupCallRecordingBatch({
      client: provider,
      limit: 1,
    });
    assert.equal(startedBatch.completed, 1);
    let recording = await GroupCallRecording.findOne({
      recordingId: approvedRequest.recording.recordingId,
    }).select('+providerEgressId +storageObjectKey').lean();
    assert.equal(recording.status, 'recording');
    assert.equal(recording.providerEgressId, egressId);
    assert.equal(recording.storageObjectKey, egressObjectKey);
    assert.equal(
      (await GroupCallRoom.findById(roomId).lean()).recordingStatus,
      'recording'
    );
    await expectCode(
      () => joinGroupCallRoom({
        callId: room.callId,
        userId: outsiderId,
        deviceIdHash: '9'.repeat(64),
      }),
      'GROUP_CALL_RECORDING_JOIN_BLOCKED'
    );
    await expectCode(
      () => getGroupCallRecordingDownload({
        recordingId: recording.recordingId,
        userId: ownerId,
      }),
      'GROUP_CALL_RECORDING_NOT_AVAILABLE'
    );

    const stopQueued = await stopGroupCallRecording({
      recordingId: recording.recordingId,
      actorId: ownerId,
      expectedVersion: recording.version,
    });
    assert.equal(stopQueued.recording.status, 'stop_pending');
    await processGroupCallRecordingBatch({ client: provider, limit: 1 });
    recording = await GroupCallRecording.findById(recording._id)
      .select('+storageObjectKey')
      .lean();
    assert.equal(recording.status, 'finalizing');
    await GroupCallRecording.updateOne(
      { _id: recording._id },
      { $set: { operationNextAttemptAt: new Date(0) } }
    );
    await processGroupCallRecordingBatch({ client: provider, limit: 1 });
    recording = await GroupCallRecording.findById(recording._id)
      .select('+storageObjectKey')
      .lean();
    assert.equal(recording.status, 'stopped');
    assert.equal(recording.storageStatus, 'available');
    assert.equal(recording.activeSlot, null);

    await expectCode(
      () => getGroupCallRecordingDownload({
        recordingId: recording.recordingId,
        userId: memberId,
      }),
      'PERMISSION_DENIED'
    );
    const download = await getGroupCallRecordingDownload({
      recordingId: recording.recordingId,
      userId: ownerId,
      now: new Date('2026-07-28T00:00:00.000Z'),
    });
    assert.match(download.url, /^https:\/\/recording-storage\.invalid\//);
    assert.match(download.url, /X-Amz-Algorithm=AWS4-HMAC-SHA256/);
    assert.doesNotMatch(
      download.url,
      new RegExp(process.env.CHAT_GROUP_CALL_RECORDING_S3_SECRET_KEY)
    );

    const deletionQueued = await requestGroupCallRecordingDeletion({
      recordingId: recording.recordingId,
      actorId: ownerId,
      expectedVersion: recording.version,
    });
    assert.equal(deletionQueued.recording.status, 'delete_pending');
    let deleteRequest = null;
    await processGroupCallRecordingBatch({
      client: provider,
      fetchImpl: async (url, options) => {
        deleteRequest = { url, options };
        return { status: 204, ok: true };
      },
      limit: 1,
    });
    assert.equal(deleteRequest.options.method, 'DELETE');
    assert.doesNotMatch(
      deleteRequest.url,
      new RegExp(process.env.CHAT_GROUP_CALL_RECORDING_S3_SECRET_KEY)
    );
    assert.equal(
      (await GroupCallRecording.findById(recording._id).lean()).status,
      'deleted'
    );

    room = await GroupCallRoom.findById(roomId).lean();
    assert.equal(room.recordingStatus, 'disabled');
    const deletionConsentRequest = await requestGroupCallRecording({
      callId: room.callId,
      actorId: ownerId,
      expectedRoomVersion: room.version,
    });
    recordingIds.push(deletionConsentRequest.recording.recordingId);
    await removeUserGroupCallRoomData({ userId: memberId });
    const accountDeletionRecording = await GroupCallRecording.findOne({
      recordingId: deletionConsentRequest.recording.recordingId,
    }).lean();
    assert.equal(accountDeletionRecording.status, 'cancelled');
    assert.equal(
      await GroupCallRecordingConsent.countDocuments({
        recording: accountDeletionRecording._id,
        user: memberId,
      }),
      0
    );

    room = await GroupCallRoom.findById(roomId).lean();
    const expiryRequest = await requestGroupCallRecording({
      callId: room.callId,
      actorId: ownerId,
      expectedRoomVersion: room.version,
      now: new Date('2026-07-28T01:00:00.000Z'),
    });
    recordingIds.push(expiryRequest.recording.recordingId);
    const expired = await expirePendingRecordingConsents({
      now: new Date('2026-07-28T01:10:00.000Z'),
      limit: 10,
    });
    assert.equal(expired.expired, 1);
    assert.equal(
      (await GroupCallRecording.findOne({
        recordingId: expiryRequest.recording.recordingId,
      }).lean()).status,
      'cancelled'
    );

    room = await GroupCallRoom.findById(roomId).lean();
    const recoveryRequest = await requestGroupCallRecording({
      callId: room.callId,
      actorId: ownerId,
      expectedRoomVersion: room.version,
    });
    recordingIds.push(recoveryRequest.recording.recordingId);
    const recoveryApproval = await respondToGroupCallRecordingConsent({
      recordingId: recoveryRequest.recording.recordingId,
      userId: ownerId,
      decision: 'approved',
      expectedVersion: 0,
    });
    await startGroupCallRecording({
      recordingId: recoveryRequest.recording.recordingId,
      actorId: ownerId,
      expectedVersion: recoveryApproval.recording.version,
    });
    let temporaryCalls = 0;
    const temporaryProvider = {
      listEgress: async () => {
        temporaryCalls += 1;
        await new Promise(resolve => setTimeout(resolve, 25));
        throw Object.assign(new Error('temporary egress outage'), {
          code: 'LIVEKIT_EGRESS_TEMPORARY',
        });
      },
    };
    await Promise.all([
      processGroupCallRecordingBatch({
        client: temporaryProvider,
        limit: 1,
      }),
      processGroupCallRecordingBatch({
        client: temporaryProvider,
        limit: 1,
      }),
    ]);
    assert.equal(temporaryCalls, 1);
    let recoveryRecording = await GroupCallRecording.findOne({
      recordingId: recoveryRequest.recording.recordingId,
    }).select('+storageObjectKey').lean();
    assert.equal(recoveryRecording.status, 'start_pending');
    assert.equal(recoveryRecording.operationAttempts, 1);
    assert.equal(
      recoveryRecording.lastErrorCode,
      'LIVEKIT_EGRESS_TEMPORARY'
    );
    await GroupCallRecording.updateOne(
      { _id: recoveryRecording._id },
      { $set: { operationNextAttemptAt: new Date(0) } }
    );
    let duplicateStartCalls = 0;
    const recoveredEgressId = 'EG_phase6_recovered_001';
    await processGroupCallRecordingBatch({
      client: {
        listEgress: async () => [{
          egressId: recoveredEgressId,
          roomName: storedRoom.providerRoomName,
          status: EgressStatus.EGRESS_ACTIVE,
          request: {
            value: {
              fileOutputs: [{
                filepath: recoveryRecording.storageObjectKey,
              }],
            },
          },
        }],
        startRoomCompositeEgress: async () => {
          duplicateStartCalls += 1;
          throw new Error('duplicate start must not run');
        },
      },
      limit: 1,
    });
    recoveryRecording = await GroupCallRecording.findById(
      recoveryRecording._id
    ).select('+providerEgressId').lean();
    assert.equal(recoveryRecording.status, 'recording');
    assert.equal(recoveryRecording.providerEgressId, recoveredEgressId);
    assert.equal(duplicateStartCalls, 0);

    const recordingObjectIds = await GroupCallRecording.find({
      callRoom: roomId,
    }).distinct('_id');
    const recordingOutboxTypes = await ChatOutboxEvent.find({
      aggregateId: { $in: recordingObjectIds },
    }).distinct('eventType');
    for (const eventType of [
      'call.recording.consent_requested',
      'call.recording.consent_declined',
      'call.recording.consent_approved',
      'call.recording.starting',
      'call.recording.started',
      'call.recording.stopping',
      'call.recording.stopped',
      'call.recording.deletion_requested',
      'call.recording.deleted',
      'call.recording.consent_expired',
    ]) {
      assert.ok(recordingOutboxTypes.includes(eventType), eventType);
    }

    console.log('group-call unanimous consent, roster/join exclusion, durable egress start/stop/finalize, private presigned access, deletion, expiry, outbox indicators and account cleanup integration smoke ok');
  } finally {
    const recordings = await GroupCallRecording.find({
      callRoom: roomId,
    }).select('_id').lean();
    const recordingObjectIds = recordings.map(item => item._id);
    if (recordingObjectIds.length) {
      await ChatOutboxEvent.deleteMany({
        aggregateId: { $in: recordingObjectIds },
      });
      await GroupCallRecordingConsent.deleteMany({
        recording: { $in: recordingObjectIds },
      });
    }
    await GroupCallRecording.deleteMany({ callRoom: roomId });
    await GroupCallProviderCommand.deleteMany({ callRoom: roomId });
    await GroupCallProviderEvent.deleteMany({ callRoom: roomId });
    await GroupCallAccessGrant.deleteMany({ callRoom: roomId });
    await GroupCallParticipant.deleteMany({ callRoom: roomId });
    await GroupCallRoom.deleteOne({ _id: roomId });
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
    console.error(`[group-call-recording-smoke] ${error.stack || error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect().catch(() => {}));
