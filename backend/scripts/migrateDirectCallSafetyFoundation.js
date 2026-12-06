#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const CallLog = require('../models/CallLog');
const DirectCallDiagnosticSubmission = require('../models/DirectCallDiagnosticSubmission');
const DirectCallReport = require('../models/DirectCallReport');
const DirectCallSession = require('../models/DirectCallSession');
const User = require('../models/User');
const { decrypt, isCurrentEncryption } = require('../utils/encryption');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-direct-call-safety-foundation');

const duplicateCount = async (model, match, groupId) => {
  const rows = await model.aggregate([
    { $match: match },
    { $group: { _id: groupId, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};

const inspectEncrypted = (value, report, nonCurrentKey, unreadableKey) => {
  if (!value) return;
  if (!isCurrentEncryption(value)) {
    report[nonCurrentKey] += 1;
    return;
  }
  try {
    decrypt(value);
  } catch {
    report[unreadableKey] += 1;
  }
};

const runAudit = async () => {
  const now = new Date();
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    reportsScanned: 0,
    diagnosticsScanned: 0,
    legacyCallLogsScanned: await CallLog.countDocuments({}),
    duplicateReportIds: await duplicateCount(DirectCallReport, {}, '$reportId'),
    duplicateReporterClientIds: await duplicateCount(
      DirectCallReport,
      {},
      { reporter: '$reporter', clientReportId: '$clientReportId' }
    ),
    duplicateReporterSessions: await duplicateCount(
      DirectCallReport,
      {},
      { reporter: '$reporter', callSession: '$callSession' }
    ),
    invalidReportReferences: 0,
    invalidReportParticipants: 0,
    invalidReportStateProjection: 0,
    nonCurrentReportEncryption: 0,
    unreadableReportEncryption: 0,
    invalidReportRetentionReview: 0,
    reportRetentionReviewsDue: await DirectCallReport.countDocuments({
      retentionReviewAt: { $lte: now },
    }),
    duplicateDiagnosticIds: await duplicateCount(
      DirectCallDiagnosticSubmission,
      {},
      '$submissionId'
    ),
    duplicateSubmitterClientIds: await duplicateCount(
      DirectCallDiagnosticSubmission,
      {},
      { submittedBy: '$submittedBy', clientSubmissionId: '$clientSubmissionId' }
    ),
    duplicateParticipantDiagnostics: await duplicateCount(
      DirectCallDiagnosticSubmission,
      {},
      { callSession: '$callSession', submittedBy: '$submittedBy' }
    ),
    invalidDiagnosticReferences: 0,
    invalidDiagnosticParticipants: 0,
    invalidDiagnosticConsent: 0,
    invalidDiagnosticMetrics: 0,
    nonCurrentDiagnosticEncryption: 0,
    unreadableDiagnosticEncryption: 0,
    invalidDiagnosticRetentionReview: 0,
    diagnosticRetentionReviewsDue: await DirectCallDiagnosticSubmission.countDocuments({
      retentionReviewAt: { $lte: now },
    }),
    migrated: {
      legacyCallLogsInferred: 0,
      legacyDurationsTrusted: 0,
      diagnosticsInferredFromLogs: 0,
      consentInferred: 0,
      plaintextEvidenceCopied: 0,
      recordsDeleted: 0,
    },
  };

  const reportCursor = DirectCallReport.find({})
    .select(
      '+payloadHash +reporter +reportedUser +detailsEncrypted +reviewer +resolutionEncrypted'
    )
    .cursor();
  for await (const item of reportCursor) {
    report.reportsScanned += 1;
    const [call, reporterExists, reportedUserExists, reviewerExists] = await Promise.all([
      DirectCallSession.findById(item.callSession).lean(),
      item.reporter ? User.exists({ _id: item.reporter }) : null,
      item.reportedUser ? User.exists({ _id: item.reportedUser }) : true,
      item.reviewer ? User.exists({ _id: item.reviewer, role: 'admin' }) : true,
    ]);
    if (!call || call.callId !== item.callId) report.invalidReportReferences += 1;
    if (
      !item.reporter
      || !reporterExists
      || (
        call
        && ![call.caller, call.receiver].some(userId => String(userId) === String(item.reporter))
      )
      || (
        item.reportedUser
        && (
          !reportedUserExists
          || !call
          || ![call.caller, call.receiver].some(userId => String(userId) === String(item.reportedUser))
          || String(item.reporter) === String(item.reportedUser)
        )
      )
      || !reviewerExists
    ) {
      report.invalidReportParticipants += 1;
    }
    if (
      (
        ['resolved', 'dismissed', 'withdrawn'].includes(item.status)
        && !item.decidedAt
      )
      || (
        ['open', 'reviewing'].includes(item.status)
        && item.status === 'open'
        && item.decidedAt
      )
    ) {
      report.invalidReportStateProjection += 1;
    }
    inspectEncrypted(
      item.detailsEncrypted,
      report,
      'nonCurrentReportEncryption',
      'unreadableReportEncryption'
    );
    inspectEncrypted(
      item.resolutionEncrypted,
      report,
      'nonCurrentReportEncryption',
      'unreadableReportEncryption'
    );
    if (!(item.retentionReviewAt instanceof Date)) {
      report.invalidReportRetentionReview += 1;
    }
  }

  const diagnosticCursor = DirectCallDiagnosticSubmission.find({})
    .select('+payloadHash +submittedBy +diagnosticNoteEncrypted')
    .cursor();
  for await (const item of diagnosticCursor) {
    report.diagnosticsScanned += 1;
    const [call, submitterExists] = await Promise.all([
      DirectCallSession.findById(item.callSession).lean(),
      User.exists({ _id: item.submittedBy }),
    ]);
    if (!call || call.callId !== item.callId) report.invalidDiagnosticReferences += 1;
    if (
      !submitterExists
      || (
        call
        && ![call.caller, call.receiver].some(userId => String(userId) === String(item.submittedBy))
      )
    ) {
      report.invalidDiagnosticParticipants += 1;
    }
    if (!item.consentVersion || item.consentVersion.length > 64) {
      report.invalidDiagnosticConsent += 1;
    }
    if (
      item.setupDurationMs < 0
      || item.setupDurationMs > 300000
      || item.reconnectCount < 0
      || item.reconnectCount > 100
      || item.roundTripTimeMs < 0
      || item.roundTripTimeMs > 60000
      || item.jitterMs < 0
      || item.jitterMs > 60000
      || item.packetLossPercent < 0
      || item.packetLossPercent > 100
    ) {
      report.invalidDiagnosticMetrics += 1;
    }
    inspectEncrypted(
      item.diagnosticNoteEncrypted,
      report,
      'nonCurrentDiagnosticEncryption',
      'unreadableDiagnosticEncryption'
    );
    if (!(item.retentionReviewAt instanceof Date)) {
      report.invalidDiagnosticRetentionReview += 1;
    }
  }
  return report;
};

const blockerTotal = report => [
  'duplicateReportIds',
  'duplicateReporterClientIds',
  'duplicateReporterSessions',
  'invalidReportReferences',
  'invalidReportParticipants',
  'invalidReportStateProjection',
  'nonCurrentReportEncryption',
  'unreadableReportEncryption',
  'invalidReportRetentionReview',
  'duplicateDiagnosticIds',
  'duplicateSubmitterClientIds',
  'duplicateParticipantDiagnostics',
  'invalidDiagnosticReferences',
  'invalidDiagnosticParticipants',
  'invalidDiagnosticConsent',
  'invalidDiagnosticMetrics',
  'nonCurrentDiagnosticEncryption',
  'unreadableDiagnosticEncryption',
  'invalidDiagnosticRetentionReview',
].reduce((sum, key) => sum + Number(report[key] || 0), 0);

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (execute && !confirmed) {
    throw new Error('Execution requires --confirm-direct-call-safety-foundation');
  }
  if (execute && process.env.CHAT_PHASE5_DIRECT_CALL_SAFETY_ENABLED === 'true') {
    throw new Error('Disable CHAT_PHASE5_DIRECT_CALL_SAFETY_ENABLED before execution');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const report = await runAudit();
  if (execute && blockerTotal(report) > 0) {
    throw new Error('Direct call safety audit contains blockers; no execution was applied');
  }
  console.log(JSON.stringify(report, null, 2));
  if (!execute) {
    console.log(
      'Dry-run only. Reports, consent and diagnostics are never inferred from legacy call logs.'
    );
  }
};

run()
  .catch(error => {
    console.error('[migrate-direct-call-safety-foundation] Failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => {});
  });
