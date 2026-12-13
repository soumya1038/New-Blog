#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE5_DIRECT_CALL_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE5_DIRECT_CALL_SAFETY_ENABLED = 'true';
process.env.CHAT_DIRECT_CALL_DIAGNOSTIC_MIN_AGGREGATE_SAMPLES = '2';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const DirectCallDiagnosticSubmission = require('../models/DirectCallDiagnosticSubmission');
const DirectCallLeg = require('../models/DirectCallLeg');
const DirectCallParticipantLease = require('../models/DirectCallParticipantLease');
const DirectCallReport = require('../models/DirectCallReport');
const DirectCallSession = require('../models/DirectCallSession');
const DirectCallTransition = require('../models/DirectCallTransition');
const User = require('../models/User');
const { isCurrentEncryption } = require('../utils/encryption');
const {
  acceptDirectCall,
  endDirectCall,
  initiateDirectCall,
  setConnectedDirectCall,
} = require('../services/directCallSessionService');
const {
  decideDirectCallReport,
  getDirectCallQualityAggregate,
  hideDirectCallHistoryEntry,
  listDirectCallHistory,
  listDirectCallReports,
  submitDirectCallDiagnostics,
  submitDirectCallReport,
  withdrawDirectCallReport,
} = require('../services/directCallSafetyService');

const deviceHash = value => crypto.createHash('sha256').update(value).digest('hex');
const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};

const createCompletedCall = async ({
  caller,
  receiver,
  callerDevice,
  receiverDevice,
  clientCallId,
}) => {
  const initiated = await initiateDirectCall({
    callerId: caller,
    receiverId: receiver,
    type: 'video',
    clientCallId,
    callerDeviceIdHash: callerDevice,
    receiverDeviceIdHashes: [receiverDevice],
  });
  const accepted = await acceptDirectCall({
    callId: initiated.call.callId,
    actorId: receiver,
    actorDeviceIdHash: receiverDevice,
    expectedVersion: 0,
  });
  const connectedAt = new Date();
  const connected = await setConnectedDirectCall({
    callId: initiated.call.callId,
    actorId: receiver,
    actorDeviceIdHash: receiverDevice,
    expectedVersion: accepted.call.version,
    now: connectedAt,
  });
  const ended = await endDirectCall({
    callId: initiated.call.callId,
    actorId: caller,
    actorDeviceIdHash: callerDevice,
    expectedVersion: connected.call.version,
    now: new Date(connectedAt.getTime() + 12000),
  });
  return ended.call;
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Direct call safety integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const users = Array.from({ length: 4 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    username: `qa_call_safety_${runId}_${index}`,
    fullName: `QA Call Safety ${index}`,
    password: 'integration-only-not-a-login-secret',
    blockedUsers: [],
    role: index === 3 ? 'admin' : 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  const callerDevice = deviceHash(`${runId}:caller`);
  const receiverDevice = deviceHash(`${runId}:receiver`);

  try {
    await User.collection.insertMany(users, { ordered: true });
    const primary = await createCompletedCall({
      caller: users[0]._id,
      receiver: users[1]._id,
      callerDevice,
      receiverDevice,
      clientCallId: `qa-${runId}-safety-primary`,
    });
    const secondary = await createCompletedCall({
      caller: users[0]._id,
      receiver: users[1]._id,
      callerDevice,
      receiverDevice,
      clientCallId: `qa-${runId}-safety-secondary`,
    });

    const firstPage = await listDirectCallHistory({
      userId: users[0]._id,
      peerId: users[1]._id,
      limit: 1,
    });
    assert.equal(firstPage.calls.length, 1);
    assert.equal(firstPage.calls[0].direction, 'outgoing');
    assert.equal(firstPage.pagination.hasMore, true);
    assert.ok(firstPage.pagination.nextCursor);
    const secondPage = await listDirectCallHistory({
      userId: users[0]._id,
      peerId: users[1]._id,
      cursor: firstPage.pagination.nextCursor,
      limit: 1,
    });
    assert.equal(secondPage.calls.length, 1);
    await expectCode(
      () => listDirectCallHistory({
        userId: users[0]._id,
        cursor: 'not-a-cursor',
      }),
      'INVALID_CURSOR'
    );
    const hidden = await hideDirectCallHistoryEntry({
      callId: secondary.callId,
      userId: users[0]._id,
    });
    assert.equal(hidden.hidden, true);
    const callerHistory = await listDirectCallHistory({
      userId: users[0]._id,
      peerId: users[1]._id,
    });
    const receiverHistory = await listDirectCallHistory({
      userId: users[1]._id,
      peerId: users[0]._id,
    });
    assert.equal(callerHistory.calls.some(call => call.callId === secondary.callId), false);
    assert.equal(receiverHistory.calls.some(call => call.callId === secondary.callId), true);

    const reportResult = await submitDirectCallReport({
      callId: primary.callId,
      reporterId: users[1]._id,
      clientReportId: `qa-${runId}-report-primary`,
      category: 'harassment',
      details: 'The caller made repeated unwanted requests during this call.',
    });
    assert.equal(reportResult.idempotentReplay, false);
    assert.equal(reportResult.report.reporter, undefined);
    assert.equal(reportResult.report.details, undefined);
    const storedReport = await DirectCallReport.findOne({
      reportId: reportResult.report.reportId,
    }).select('+detailsEncrypted +reporter +reportedUser +payloadHash').lean();
    assert.ok(isCurrentEncryption(storedReport.detailsEncrypted));
    assert.notEqual(
      storedReport.detailsEncrypted,
      'The caller made repeated unwanted requests during this call.'
    );
    assert.equal(String(storedReport.reportedUser), String(users[0]._id));
    const reportReplay = await submitDirectCallReport({
      callId: primary.callId,
      reporterId: users[1]._id,
      clientReportId: `qa-${runId}-report-primary`,
      category: 'harassment',
      details: 'The caller made repeated unwanted requests during this call.',
    });
    assert.equal(reportReplay.idempotentReplay, true);
    await expectCode(
      () => submitDirectCallReport({
        callId: primary.callId,
        reporterId: users[1]._id,
        clientReportId: `qa-${runId}-report-primary`,
        category: 'spam',
        details: 'This deliberately conflicts with the existing report payload.',
      }),
      'REPORT_IDEMPOTENCY_CONFLICT'
    );
    await expectCode(
      () => listDirectCallReports({ administratorId: users[0]._id }),
      'PLATFORM_ADMIN_REQUIRED'
    );
    const queue = await listDirectCallReports({
      administratorId: users[3]._id,
      status: 'open',
    });
    assert.equal(queue.reports.length, 1);
    assert.equal(
      queue.reports[0].details,
      'The caller made repeated unwanted requests during this call.'
    );
    const reviewing = await decideDirectCallReport({
      reportId: reportResult.report.reportId,
      administratorId: users[3]._id,
      status: 'reviewing',
      resolution: '',
      expectedVersion: 0,
    });
    assert.equal(reviewing.report.status, 'reviewing');
    const resolved = await decideDirectCallReport({
      reportId: reportResult.report.reportId,
      administratorId: users[3]._id,
      status: 'resolved',
      resolution: 'Reviewed and routed to the approved account-safety workflow.',
      expectedVersion: 1,
    });
    assert.equal(resolved.report.status, 'resolved');
    assert.equal(resolved.report.version, 2);
    await expectCode(
      () => decideDirectCallReport({
        reportId: reportResult.report.reportId,
        administratorId: users[3]._id,
        status: 'dismissed',
        resolution: 'stale',
        expectedVersion: 1,
      }),
      'REPORT_VERSION_CONFLICT'
    );

    const withdrawable = await submitDirectCallReport({
      callId: secondary.callId,
      reporterId: users[1]._id,
      clientReportId: `qa-${runId}-report-withdraw`,
      category: 'other',
      details: 'This report exists only to verify participant withdrawal.',
    });
    const withdrawn = await withdrawDirectCallReport({
      reportId: withdrawable.report.reportId,
      reporterId: users[1]._id,
      expectedVersion: 0,
    });
    assert.equal(withdrawn.report.status, 'withdrawn');

    await expectCode(
      () => submitDirectCallDiagnostics({
        callId: primary.callId,
        submittedBy: users[0]._id,
        clientSubmissionId: `qa-${runId}-diag-no-consent`,
        consent: false,
        consentVersion: 'call-diagnostics-v1',
        metrics: {},
      }),
      'DIAGNOSTIC_CONSENT_REQUIRED'
    );
    await expectCode(
      () => submitDirectCallDiagnostics({
        callId: primary.callId,
        submittedBy: users[0]._id,
        clientSubmissionId: `qa-${runId}-diag-forbidden`,
        consent: true,
        consentVersion: 'call-diagnostics-v1',
        metrics: { localIp: '192.0.2.1' },
      }),
      'DIAGNOSTIC_FIELD_FORBIDDEN'
    );
    const metrics = {
      clientPlatform: 'web',
      appVersion: '1.7.31',
      region: 'in-primary',
      networkType: 'wifi',
      selectedCandidateType: 'relay',
      relayTransport: 'udp',
      setupDurationMs: 850,
      reconnectCount: 1,
      roundTripTimeMs: 72.5,
      jitterMs: 8.25,
      packetLossPercent: 0.5,
    };
    const callerDiagnostic = await submitDirectCallDiagnostics({
      callId: primary.callId,
      submittedBy: users[0]._id,
      clientSubmissionId: `qa-${runId}-diag-caller`,
      consent: true,
      consentVersion: 'call-diagnostics-v1',
      metrics,
      note: 'Audio recovered after one network handoff.',
    });
    assert.equal(callerDiagnostic.idempotentReplay, false);
    const diagnosticReplay = await submitDirectCallDiagnostics({
      callId: primary.callId,
      submittedBy: users[0]._id,
      clientSubmissionId: `qa-${runId}-diag-caller`,
      consent: true,
      consentVersion: 'call-diagnostics-v1',
      metrics,
      note: 'Audio recovered after one network handoff.',
    });
    assert.equal(diagnosticReplay.idempotentReplay, true);
    await submitDirectCallDiagnostics({
      callId: primary.callId,
      submittedBy: users[1]._id,
      clientSubmissionId: `qa-${runId}-diag-receiver`,
      consent: true,
      consentVersion: 'call-diagnostics-v1',
      metrics,
    });
    const storedDiagnostic = await DirectCallDiagnosticSubmission.findOne({
      submissionId: callerDiagnostic.submission.submissionId,
    }).select('+diagnosticNoteEncrypted +submittedBy').lean();
    assert.ok(isCurrentEncryption(storedDiagnostic.diagnosticNoteEncrypted));
    assert.equal(String(storedDiagnostic.submittedBy), String(users[0]._id));
    const aggregate = await getDirectCallQualityAggregate({
      administratorId: users[3]._id,
      from: new Date(Date.now() - 60000),
      to: new Date(Date.now() + 60000),
    });
    assert.equal(aggregate.minimumSamples, 2);
    assert.equal(aggregate.groups.length, 1);
    assert.equal(aggregate.groups[0].samples, 2);
    assert.equal(aggregate.privacy.containsAccountIds, false);
    assert.equal(aggregate.privacy.smallGroupsSuppressed, true);

    console.log(JSON.stringify({
      historyCursorPassed: true,
      perParticipantHidePassed: true,
      confidentialReportPassed: true,
      platformReviewPassed: true,
      explicitDiagnosticConsentPassed: true,
      rawNetworkFieldsRejected: true,
      aggregateSamples: aggregate.groups[0].samples,
      minimumAggregateSamples: aggregate.minimumSamples,
    }, null, 2));
    console.log('direct-call history, report and diagnostic safety integration ok');
  } finally {
    const userIds = users.map(user => user._id);
    const sessions = await DirectCallSession.find({
      $or: [{ caller: { $in: userIds } }, { receiver: { $in: userIds } }],
    }).select('_id conversation').lean();
    const sessionIds = sessions.map(item => item._id);
    const conversationIds = sessions.map(item => item.conversation);
    await DirectCallReport.deleteMany({ callSession: { $in: sessionIds } });
    await DirectCallDiagnosticSubmission.deleteMany({ callSession: { $in: sessionIds } });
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
  console.error('[smoke-direct-call-safety-integration] Failed:', error);
  process.exitCode = 1;
});
