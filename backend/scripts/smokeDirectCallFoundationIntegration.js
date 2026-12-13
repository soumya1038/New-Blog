#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE5_DIRECT_CALL_FOUNDATION_ENABLED = 'true';
process.env.CHAT_DIRECT_CALL_RING_TIMEOUT_SECONDS = '5';
process.env.CHAT_DIRECT_CALL_ACTIVE_LEASE_SECONDS = '300';
process.env.CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED = 'true';
process.env.CHAT_OPERATIONAL_LOG_SLOW_MS = '300000';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const CallLog = require('../models/CallLog');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const DirectCallLeg = require('../models/DirectCallLeg');
const DirectCallParticipantLease = require('../models/DirectCallParticipantLease');
const DirectCallSession = require('../models/DirectCallSession');
const DirectCallTransition = require('../models/DirectCallTransition');
const User = require('../models/User');
const {
  acceptDirectCall,
  authorizeDirectCallSignaling,
  beginDirectCallReconnect,
  cancelDirectCall,
  endDirectCall,
  expireDueDirectCalls,
  getDirectCallForParticipant,
  initiateDirectCall,
  listDirectCallDeviceState,
  rejectDirectCall,
  setConnectedDirectCall,
} = require('../services/directCallSessionService');
const {
  getChatOperationalSnapshot,
  resetChatOperationalTelemetryForTests,
} = require('../utils/chatOperationalTelemetry');

const deviceHash = value => crypto.createHash('sha256').update(value).digest('hex');
const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Direct call integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  resetChatOperationalTelemetryForTests();
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 4 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_direct_call_${runId}_${index}`,
    fullName: `QA Direct Call ${index}`,
    password: 'integration-only-not-a-login-secret',
    blockedUsers: [],
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  const callerDevice = deviceHash(`${runId}:caller`);
  const receiverDeviceA = deviceHash(`${runId}:receiver:a`);
  const receiverDeviceB = deviceHash(`${runId}:receiver:b`);
  const thirdDevice = deviceHash(`${runId}:third`);
  const createdCallIds = [];

  try {
    await User.collection.insertMany(users, { ordered: true });
    const baselineLegacyLogs = await CallLog.countDocuments({
      $or: [
        { caller: { $in: users.map(user => user._id) } },
        { receiver: { $in: users.map(user => user._id) } },
      ],
    });

    const initiated = await initiateDirectCall({
      callerId: users[0]._id,
      receiverId: users[1]._id,
      type: 'video',
      clientCallId: `qa-${runId}-primary`,
      callerDeviceIdHash: callerDevice,
      receiverDeviceIdHashes: [receiverDeviceA, receiverDeviceB, receiverDeviceA],
    });
    createdCallIds.push(initiated.call.callId);
    assert.equal(initiated.idempotentReplay, false);
    assert.equal(initiated.call.status, 'ringing');
    assert.equal(initiated.call.version, 0);
    assert.equal(initiated.call.acceptedByDeviceHash, undefined);
    assert.equal(
      await DirectCallParticipantLease.countDocuments({
        callId: initiated.call.callId,
      }),
      2
    );
    assert.equal(
      await DirectCallLeg.countDocuments({ callId: initiated.call.callId }),
      3
    );
    const initialReceiverState = await listDirectCallDeviceState({
      userId: users[1]._id,
      deviceIdHash: receiverDeviceA,
    });
    assert.equal(initialReceiverState.calls.length, 1);
    assert.equal(initialReceiverState.calls[0].deviceLegState, 'ringing');

    const replay = await initiateDirectCall({
      callerId: users[0]._id,
      receiverId: users[1]._id,
      type: 'video',
      clientCallId: `qa-${runId}-primary`,
      callerDeviceIdHash: callerDevice,
      receiverDeviceIdHashes: [receiverDeviceA, receiverDeviceB],
    });
    assert.equal(replay.idempotentReplay, true);
    assert.equal(replay.call.callId, initiated.call.callId);
    await expectCode(
      () => initiateDirectCall({
        callerId: users[0]._id,
        receiverId: users[1]._id,
        type: 'audio',
        clientCallId: `qa-${runId}-primary`,
        callerDeviceIdHash: callerDevice,
        receiverDeviceIdHashes: [receiverDeviceA],
      }),
      'CALL_IDEMPOTENCY_CONFLICT'
    );

    const acceptResults = await Promise.allSettled([
      acceptDirectCall({
        callId: initiated.call.callId,
        actorId: users[1]._id,
        actorDeviceIdHash: receiverDeviceA,
        expectedVersion: 0,
      }),
      acceptDirectCall({
        callId: initiated.call.callId,
        actorId: users[1]._id,
        actorDeviceIdHash: receiverDeviceB,
        expectedVersion: 0,
      }),
    ]);
    assert.equal(acceptResults.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(acceptResults.filter(result => result.status === 'rejected').length, 1);
    const accepted = acceptResults.find(result => result.status === 'fulfilled').value;
    assert.equal(accepted.call.status, 'connecting');
    assert.equal(accepted.call.version, 1);
    const acceptedLeg = await DirectCallLeg.findOne({
      callId: initiated.call.callId,
      role: 'receiver',
      state: 'accepted',
    }).select('+deviceIdHash').lean();
    assert.ok(acceptedLeg);
    const losingDevice = acceptedLeg.deviceIdHash === receiverDeviceA
      ? receiverDeviceB
      : receiverDeviceA;
    assert.equal(
      await DirectCallLeg.countDocuments({
        callId: initiated.call.callId,
        role: 'receiver',
        state: 'accepted',
      }),
      1
    );
    const losingDeviceState = await listDirectCallDeviceState({
      userId: users[1]._id,
      deviceIdHash: losingDevice,
    });
    assert.equal(losingDeviceState.calls.length, 0);
    const acceptedDeviceState = await listDirectCallDeviceState({
      userId: users[1]._id,
      deviceIdHash: acceptedLeg.deviceIdHash,
    });
    assert.equal(acceptedDeviceState.calls.length, 1);
    assert.equal(acceptedDeviceState.calls[0].deviceLegState, 'accepted');
    assert.equal(
      await DirectCallLeg.countDocuments({
        callId: initiated.call.callId,
        role: 'receiver',
        state: 'cancelled',
      }),
      1
    );
    await expectCode(
      () => authorizeDirectCallSignaling({
        callId: initiated.call.callId,
        userId: users[1]._id,
        deviceIdHash: losingDevice,
        requiredRole: 'receiver',
      }),
      'CALL_SIGNAL_DEVICE_REQUIRED'
    );
    const authorized = await authorizeDirectCallSignaling({
      callId: initiated.call.callId,
      userId: users[1]._id,
      deviceIdHash: acceptedLeg.deviceIdHash,
      requiredRole: 'receiver',
    });
    assert.equal(authorized.callId, initiated.call.callId);

    const connectedAt = new Date();
    const connected = await setConnectedDirectCall({
      callId: initiated.call.callId,
      actorId: users[1]._id,
      actorDeviceIdHash: acceptedLeg.deviceIdHash,
      expectedVersion: 1,
      now: connectedAt,
    });
    assert.equal(connected.call.status, 'active');
    assert.equal(connected.call.version, 2);
    const reconnecting = await beginDirectCallReconnect({
      callId: initiated.call.callId,
      actorId: users[0]._id,
      actorDeviceIdHash: callerDevice,
      expectedVersion: 2,
      now: new Date(connectedAt.getTime() + 1000),
    });
    assert.equal(reconnecting.call.status, 'reconnecting');
    assert.equal(reconnecting.call.version, 3);
    const resumed = await setConnectedDirectCall({
      callId: initiated.call.callId,
      actorId: users[1]._id,
      actorDeviceIdHash: acceptedLeg.deviceIdHash,
      expectedVersion: 3,
      now: new Date(connectedAt.getTime() + 2000),
    });
    assert.equal(resumed.call.status, 'active');
    assert.equal(resumed.call.version, 4);
    const callSetupMetric = getChatOperationalSnapshot().records.find(
      item => item.service === 'calls' && item.operation === 'call_setup'
    );
    assert.equal(callSetupMetric.total, 1);
    assert.equal(callSetupMetric.outcomes.success, 1);
    const ended = await endDirectCall({
      callId: initiated.call.callId,
      actorId: users[1]._id,
      actorDeviceIdHash: acceptedLeg.deviceIdHash,
      expectedVersion: 4,
      now: new Date(connectedAt.getTime() + 5500),
    });
    assert.equal(ended.call.status, 'completed');
    assert.equal(ended.call.terminalReason, 'hangup');
    assert.equal(ended.call.durationSeconds, 5);
    assert.equal(ended.call.version, 5);
    assert.equal(
      await DirectCallParticipantLease.countDocuments({
        callId: initiated.call.callId,
      }),
      0
    );
    assert.equal(
      (await listDirectCallDeviceState({
        userId: users[1]._id,
        deviceIdHash: acceptedLeg.deviceIdHash,
      })).calls.length,
      0
    );
    assert.deepEqual(
      (await DirectCallTransition.find({ callId: initiated.call.callId })
        .sort({ sequence: 1 })
        .lean())
        .map(item => [item.sequence, item.toStatus]),
      [
        [0, 'ringing'],
        [1, 'connecting'],
        [2, 'active'],
        [3, 'reconnecting'],
        [4, 'active'],
        [5, 'completed'],
      ]
    );
    const endReplay = await endDirectCall({
      callId: initiated.call.callId,
      actorId: users[1]._id,
      actorDeviceIdHash: acceptedLeg.deviceIdHash,
      expectedVersion: 4,
    });
    assert.equal(endReplay.idempotentReplay, true);

    const setupFailure = await initiateDirectCall({
      callerId: users[0]._id,
      receiverId: users[1]._id,
      type: 'video',
      clientCallId: `qa-${runId}-setup-failure`,
      callerDeviceIdHash: callerDevice,
      receiverDeviceIdHashes: [receiverDeviceA],
    });
    createdCallIds.push(setupFailure.call.callId);
    const acceptedFailure = await acceptDirectCall({
      callId: setupFailure.call.callId,
      actorId: users[1]._id,
      actorDeviceIdHash: receiverDeviceA,
      expectedVersion: 0,
    });
    const failedSetup = await endDirectCall({
      callId: setupFailure.call.callId,
      actorId: users[1]._id,
      actorDeviceIdHash: receiverDeviceA,
      expectedVersion: 1,
      reason: 'network_failure',
      now: new Date(
        new Date(acceptedFailure.call.acceptedAt).getTime() + 750
      ),
    });
    assert.equal(failedSetup.call.status, 'failed');
    assert.equal(failedSetup.call.terminalReason, 'network_failure');
    const setupMetricWithFailure = getChatOperationalSnapshot().records.find(
      item => item.service === 'calls' && item.operation === 'call_setup'
    );
    assert.equal(setupMetricWithFailure.total, 2);
    assert.equal(setupMetricWithFailure.outcomes.success, 1);
    assert.equal(setupMetricWithFailure.outcomes.unavailable, 1);
    const failedSetupReplay = await endDirectCall({
      callId: setupFailure.call.callId,
      actorId: users[1]._id,
      actorDeviceIdHash: receiverDeviceA,
      expectedVersion: 1,
      reason: 'network_failure',
    });
    assert.equal(failedSetupReplay.idempotentReplay, true);
    assert.equal(
      getChatOperationalSnapshot().records.find(
        item => item.service === 'calls' && item.operation === 'call_setup'
      ).total,
      2
    );

    const busyBase = await initiateDirectCall({
      callerId: users[0]._id,
      receiverId: users[1]._id,
      type: 'audio',
      clientCallId: `qa-${runId}-busy-base`,
      callerDeviceIdHash: callerDevice,
      receiverDeviceIdHashes: [receiverDeviceA],
    });
    createdCallIds.push(busyBase.call.callId);
    const busy = await initiateDirectCall({
      callerId: users[2]._id,
      receiverId: users[0]._id,
      type: 'audio',
      clientCallId: `qa-${runId}-busy`,
      callerDeviceIdHash: thirdDevice,
      receiverDeviceIdHashes: [callerDevice],
    });
    createdCallIds.push(busy.call.callId);
    assert.equal(busy.call.status, 'busy');
    assert.equal(busy.call.terminalReason, 'participant_busy');
    await cancelDirectCall({
      callId: busyBase.call.callId,
      actorId: users[0]._id,
      actorDeviceIdHash: callerDevice,
      expectedVersion: 0,
    });

    const rejectable = await initiateDirectCall({
      callerId: users[0]._id,
      receiverId: users[1]._id,
      type: 'audio',
      clientCallId: `qa-${runId}-reject`,
      callerDeviceIdHash: callerDevice,
      receiverDeviceIdHashes: [receiverDeviceA],
    });
    createdCallIds.push(rejectable.call.callId);
    const rejected = await rejectDirectCall({
      callId: rejectable.call.callId,
      actorId: users[1]._id,
      actorDeviceIdHash: receiverDeviceA,
      expectedVersion: 0,
    });
    assert.equal(rejected.call.status, 'rejected');
    assert.equal(rejected.call.terminalReason, 'declined');

    const offline = await initiateDirectCall({
      callerId: users[2]._id,
      receiverId: users[1]._id,
      type: 'audio',
      clientCallId: `qa-${runId}-offline`,
      callerDeviceIdHash: thirdDevice,
      receiverDeviceIdHashes: [],
    });
    createdCallIds.push(offline.call.callId);
    assert.equal(offline.call.status, 'missed');
    assert.equal(offline.call.terminalReason, 'receiver_offline');
    assert.equal(
      await DirectCallParticipantLease.countDocuments({ callId: offline.call.callId }),
      0
    );

    const timeoutStartedAt = new Date(Date.now() - 10000);
    const timeout = await initiateDirectCall({
      callerId: users[2]._id,
      receiverId: users[3]._id,
      type: 'video',
      clientCallId: `qa-${runId}-timeout`,
      callerDeviceIdHash: thirdDevice,
      receiverDeviceIdHashes: [deviceHash(`${runId}:fourth`)],
      now: timeoutStartedAt,
    });
    createdCallIds.push(timeout.call.callId);
    const expiry = await expireDueDirectCalls({
      now: new Date(timeoutStartedAt.getTime() + 6000),
    });
    assert.ok(expiry.expiredCalls.some(call => call.callId === timeout.call.callId));
    const timedOut = await DirectCallSession.findOne({
      callId: timeout.call.callId,
    }).lean();
    assert.equal(timedOut.status, 'missed');
    assert.equal(timedOut.terminalReason, 'ring_timeout');
    assert.equal(
      await DirectCallLeg.countDocuments({
        callId: timeout.call.callId,
        role: 'receiver',
        state: 'timed_out',
      }),
      1
    );

    await User.updateOne(
      { _id: users[3]._id },
      { $addToSet: { blockedUsers: users[2]._id } }
    );
    await expectCode(
      () => initiateDirectCall({
        callerId: users[2]._id,
        receiverId: users[3]._id,
        type: 'audio',
        clientCallId: `qa-${runId}-blocked`,
        callerDeviceIdHash: thirdDevice,
        receiverDeviceIdHashes: [deviceHash(`${runId}:fourth`)],
      }),
      'CALL_BLOCKED'
    );

    const visible = await getDirectCallForParticipant({
      callId: initiated.call.callId,
      userId: users[0]._id,
    });
    assert.equal(visible.callId, initiated.call.callId);
    assert.equal(visible.initiatedByDeviceHash, undefined);
    await expectCode(
      () => getDirectCallForParticipant({
        callId: initiated.call.callId,
        userId: users[3]._id,
      }),
      'CALL_NOT_FOUND'
    );
    assert.equal(
      await CallLog.countDocuments({
        $or: [
          { caller: { $in: users.map(user => user._id) } },
          { receiver: { $in: users.map(user => user._id) } },
        ],
      }),
      baselineLegacyLogs
    );

    console.log(JSON.stringify({
      callId: initiated.call.callId,
      acceptedDeviceWonRace: true,
      transitions: 6,
      serverDerivedDurationSeconds: ended.call.durationSeconds,
      busyStatus: busy.call.status,
      rejectedStatus: rejected.call.status,
      offlineStatus: offline.call.status,
      timeoutStatus: timedOut.status,
      legacyLogsCreated: 0,
    }, null, 2));
    console.log('direct-call durable state machine integration ok');
  } finally {
    const userIds = users.map(user => user._id);
    const sessions = await DirectCallSession.find({
      $or: [{ caller: { $in: userIds } }, { receiver: { $in: userIds } }],
    }).select('_id conversation').lean();
    const sessionIds = sessions.map(item => item._id);
    const conversationIds = sessions.map(item => item.conversation);
    await DirectCallTransition.deleteMany({ callSession: { $in: sessionIds } });
    await DirectCallLeg.deleteMany({ callSession: { $in: sessionIds } });
    await DirectCallParticipantLease.deleteMany({ callSession: { $in: sessionIds } });
    await DirectCallSession.deleteMany({ _id: { $in: sessionIds } });
    await ConversationMember.deleteMany({ conversation: { $in: conversationIds } });
    await Conversation.deleteMany({
      _id: { $in: conversationIds },
      type: 'direct',
      createdBy: { $in: userIds },
    });
    await User.deleteMany({ _id: { $in: userIds } });
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[smoke-direct-call-foundation-integration] Failed:', error);
  process.exitCode = 1;
});
