#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const CallLog = require('../models/CallLog');
const Conversation = require('../models/Conversation');
const DirectCallLeg = require('../models/DirectCallLeg');
const DirectCallParticipantLease = require('../models/DirectCallParticipantLease');
const DirectCallSession = require('../models/DirectCallSession');
const DirectCallTransition = require('../models/DirectCallTransition');
const User = require('../models/User');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-direct-call-foundation');
const ACTIVE_STATUSES = ['ringing', 'connecting', 'active', 'reconnecting'];
const TERMINAL_STATUSES = ['completed', 'missed', 'rejected', 'busy', 'cancelled', 'failed'];
const DEVICE_HASH_PATTERN = /^[a-f0-9]{64}$/;

const duplicateCount = async (model, match, groupId) => {
  const rows = await model.aggregate([
    { $match: match },
    { $group: { _id: groupId, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};

const runAudit = async () => {
  const now = new Date();
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    sessionsScanned: 0,
    legsScanned: 0,
    leasesScanned: 0,
    transitionsScanned: 0,
    legacyCallLogsScanned: await CallLog.countDocuments({}),
    duplicateCallIds: await duplicateCount(DirectCallSession, {}, '$callId'),
    duplicateCallerClientCallIds: await duplicateCount(
      DirectCallSession,
      {},
      { caller: '$caller', clientCallId: '$clientCallId' }
    ),
    duplicateLegIds: await duplicateCount(DirectCallLeg, {}, '$legId'),
    duplicateDeviceLegs: await duplicateCount(
      DirectCallLeg,
      {},
      {
        callSession: '$callSession',
        user: '$user',
        deviceIdHash: '$deviceIdHash',
      }
    ),
    duplicateAcceptedReceiverLegs: await duplicateCount(
      DirectCallLeg,
      { role: 'receiver', state: 'accepted' },
      '$callSession'
    ),
    duplicateParticipantLeases: await duplicateCount(
      DirectCallParticipantLease,
      {},
      '$user'
    ),
    duplicateSessionParticipantLeases: await duplicateCount(
      DirectCallParticipantLease,
      {},
      { callSession: '$callSession', user: '$user' }
    ),
    duplicateTransitionIds: await duplicateCount(
      DirectCallTransition,
      {},
      '$transitionId'
    ),
    duplicateTransitionSequences: await duplicateCount(
      DirectCallTransition,
      {},
      { callSession: '$callSession', sequence: '$sequence' }
    ),
    invalidSessionReferences: 0,
    invalidSessionParticipants: 0,
    invalidSessionStateProjection: 0,
    invalidSessionRetentionReview: 0,
    retentionReviewsDue: await DirectCallSession.countDocuments({
      retentionReviewAt: { $lte: now },
    }),
    invalidLegReferences: 0,
    invalidLegDeviceHashes: 0,
    invalidLeaseReferences: 0,
    expiredLeases: 0,
    activeSessionsWithoutTwoLeases: 0,
    terminalSessionsWithLeases: 0,
    ringingSessionsWithoutReceiverLegs: 0,
    invalidTransitionReferences: 0,
    invalidTransitionTimeline: 0,
    migrated: {
      legacyCallLogsInferred: 0,
      clientStatusesTrusted: 0,
      plaintextDeviceIdsCopied: 0,
      recordsDeleted: 0,
    },
  };

  const sessionCursor = DirectCallSession.find({})
    .select('+initiatedByDeviceHash +acceptedByDeviceHash +endedBy +endedByDeviceHash')
    .sort({ _id: 1 })
    .cursor();
  for await (const call of sessionCursor) {
    report.sessionsScanned += 1;
    const [conversation, callerExists, receiverExists, leases, receiverLegs, transitions] =
      await Promise.all([
        Conversation.findOne({ _id: call.conversation, type: 'direct' }).lean(),
        User.exists({ _id: call.caller }),
        User.exists({ _id: call.receiver }),
        DirectCallParticipantLease.find({ callSession: call._id }).lean(),
        DirectCallLeg.find({ callSession: call._id, role: 'receiver' }).lean(),
        DirectCallTransition.find({ callSession: call._id })
          .sort({ sequence: 1 })
          .lean(),
      ]);
    if (!conversation) report.invalidSessionReferences += 1;
    if (!callerExists || !receiverExists || String(call.caller) === String(call.receiver)) {
      report.invalidSessionParticipants += 1;
    }
    if (!(call.retentionReviewAt instanceof Date)) {
      report.invalidSessionRetentionReview += 1;
    }
    const active = ACTIVE_STATUSES.includes(call.status);
    const terminal = TERMINAL_STATUSES.includes(call.status);
    const invalidTimes = (
      (call.status === 'ringing' && (!call.ringExpiresAt || call.endedAt))
      || (call.status === 'connecting' && (!call.acceptedAt || call.endedAt))
      || (call.status === 'active' && (!call.acceptedAt || !call.connectedAt || call.endedAt))
      || (call.status === 'reconnecting' && (!call.connectedAt || !call.reconnectStartedAt || call.endedAt))
      || (terminal && !call.endedAt)
      || (active && call.terminalReason !== 'none')
      || (terminal && call.terminalReason === 'none')
    );
    if (invalidTimes) report.invalidSessionStateProjection += 1;
    if (active && leases.length !== 2) report.activeSessionsWithoutTwoLeases += 1;
    if (terminal && leases.length !== 0) report.terminalSessionsWithLeases += 1;
    if (
      call.status === 'ringing'
      && !receiverLegs.some(leg => leg.state === 'ringing')
    ) {
      report.ringingSessionsWithoutReceiverLegs += 1;
    }
    if (
      transitions.length !== call.version + 1
      || transitions.some((transition, index) => transition.sequence !== index)
      || transitions[transitions.length - 1]?.toStatus !== call.status
    ) {
      report.invalidTransitionTimeline += 1;
    }
  }

  const legCursor = DirectCallLeg.find({}).select('+deviceIdHash').cursor();
  for await (const leg of legCursor) {
    report.legsScanned += 1;
    const call = await DirectCallSession.findById(leg.callSession).lean();
    if (
      !call
      || call.callId !== leg.callId
      || (
        leg.role === 'caller'
          ? String(call.caller) !== String(leg.user)
          : String(call.receiver) !== String(leg.user)
      )
    ) {
      report.invalidLegReferences += 1;
    }
    if (!DEVICE_HASH_PATTERN.test(leg.deviceIdHash || '')) {
      report.invalidLegDeviceHashes += 1;
    }
  }

  const leaseCursor = DirectCallParticipantLease.find({}).cursor();
  for await (const lease of leaseCursor) {
    report.leasesScanned += 1;
    const call = await DirectCallSession.findById(lease.callSession).lean();
    if (
      !call
      || call.callId !== lease.callId
      || !ACTIVE_STATUSES.includes(call.status)
      || (
        lease.role === 'caller'
          ? String(call.caller) !== String(lease.user)
          : String(call.receiver) !== String(lease.user)
      )
    ) {
      report.invalidLeaseReferences += 1;
    }
    if (lease.expiresAt <= now) report.expiredLeases += 1;
  }

  const transitionCursor = DirectCallTransition.find({})
    .select('+actor +actorDeviceIdHash')
    .cursor();
  for await (const transition of transitionCursor) {
    report.transitionsScanned += 1;
    const call = await DirectCallSession.findById(transition.callSession).lean();
    if (!call || call.callId !== transition.callId) {
      report.invalidTransitionReferences += 1;
    }
    if (
      transition.actorDeviceIdHash
      && !DEVICE_HASH_PATTERN.test(transition.actorDeviceIdHash)
    ) {
      report.invalidTransitionTimeline += 1;
    }
  }

  return report;
};

const getBlockerTotal = report => [
  'duplicateCallIds',
  'duplicateCallerClientCallIds',
  'duplicateLegIds',
  'duplicateDeviceLegs',
  'duplicateAcceptedReceiverLegs',
  'duplicateParticipantLeases',
  'duplicateSessionParticipantLeases',
  'duplicateTransitionIds',
  'duplicateTransitionSequences',
  'invalidSessionReferences',
  'invalidSessionParticipants',
  'invalidSessionStateProjection',
  'invalidSessionRetentionReview',
  'invalidLegReferences',
  'invalidLegDeviceHashes',
  'invalidLeaseReferences',
  'expiredLeases',
  'activeSessionsWithoutTwoLeases',
  'terminalSessionsWithLeases',
  'ringingSessionsWithoutReceiverLegs',
  'invalidTransitionReferences',
  'invalidTransitionTimeline',
].reduce((sum, key) => sum + Number(report[key] || 0), 0);

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (execute && !confirmed) {
    throw new Error('Execution requires --confirm-direct-call-foundation');
  }
  if (execute && process.env.CHAT_PHASE5_DIRECT_CALL_FOUNDATION_ENABLED === 'true') {
    throw new Error('Disable CHAT_PHASE5_DIRECT_CALL_FOUNDATION_ENABLED before execution');
  }

  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const report = await runAudit();
  if (execute && getBlockerTotal(report) > 0) {
    throw new Error('Direct call foundation audit contains blockers; no execution was applied');
  }
  console.log(JSON.stringify(report, null, 2));
  if (!execute) {
    console.log(
      'Dry-run only. Legacy CallLog rows are intentionally not inferred into server-owned sessions.'
    );
  }
};

run()
  .catch(error => {
    console.error('[migrate-direct-call-foundation] Failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => {});
  });
