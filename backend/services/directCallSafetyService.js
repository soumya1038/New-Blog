const crypto = require('crypto');
const mongoose = require('mongoose');
const DirectCallDiagnosticSubmission = require('../models/DirectCallDiagnosticSubmission');
const DirectCallReport = require('../models/DirectCallReport');
const DirectCallSession = require('../models/DirectCallSession');
const User = require('../models/User');
const { decrypt, encrypt } = require('../utils/encryption');
const { isChatPhase5FeatureEnabled } = require('../utils/chatFeatureFlags');
const { runTransactionWithRetry } = require('./orderedMessageCommandService');

const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const REPORT_CATEGORIES = new Set([
  'harassment',
  'spam',
  'impersonation',
  'privacy',
  'unsafe_behavior',
  'other',
]);
const DIAGNOSTIC_ENUMS = Object.freeze({
  clientPlatform: new Set(['web', 'android', 'ios', 'desktop', 'unknown']),
  networkType: new Set(['wifi', 'cellular', 'wired', 'other', 'unknown']),
  selectedCandidateType: new Set(['host', 'srflx', 'prflx', 'relay', 'unknown']),
  relayTransport: new Set(['udp', 'tcp', 'tls', 'unknown']),
});
const FORBIDDEN_DIAGNOSTIC_FIELDS = new Set([
  'candidate',
  'candidatePair',
  'localAddress',
  'remoteAddress',
  'localIp',
  'remoteIp',
  'sdp',
  'userAgent',
  'deviceModel',
  'networkName',
  'ssid',
]);

const featureEnabled = () => isChatPhase5FeatureEnabled('directCallSafety');
const safetyError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const requireFeature = () => {
  if (!featureEnabled()) {
    throw safetyError(404, 'Direct call safety features are not enabled', 'FEATURE_DISABLED');
  }
};
const toObjectId = (value, label) => {
  if (!mongoose.isValidObjectId(value)) {
    throw safetyError(400, `Invalid ${label}`, 'INVALID_IDENTIFIER');
  }
  return new mongoose.Types.ObjectId(String(value));
};
const sameId = (left, right) => String(left || '') === String(right || '');
const plusDays = (date, days) => new Date(date.getTime() + (days * 86400000));
const boundedInteger = (value, fallback, min, max) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
};
const reportRetentionDays = () => boundedInteger(
  process.env.CHAT_DIRECT_CALL_REPORT_RETENTION_REVIEW_DAYS,
  365,
  1,
  3650
);
const diagnosticRetentionDays = () => boundedInteger(
  process.env.CHAT_DIRECT_CALL_DIAGNOSTIC_RETENTION_REVIEW_DAYS,
  90,
  1,
  3650
);
const minimumAggregateSamples = () => boundedInteger(
  process.env.CHAT_DIRECT_CALL_DIAGNOSTIC_MIN_AGGREGATE_SAMPLES,
  5,
  2,
  100
);

const normalizeSafeId = (value, label) => {
  const normalized = String(value || '').trim();
  if (!SAFE_ID_PATTERN.test(normalized)) {
    throw safetyError(400, `${label} must be 8-128 safe characters`, 'INVALID_IDEMPOTENCY_ID');
  }
  return normalized;
};
const normalizeText = (value, label, minimum, maximum) => {
  const normalized = String(value || '').trim();
  if (normalized.length < minimum || normalized.length > maximum) {
    throw safetyError(
      400,
      `${label} must be ${minimum}-${maximum} characters`,
      'INVALID_TEXT'
    );
  }
  return normalized;
};
const payloadHash = value => crypto
  .createHash('sha256')
  .update(JSON.stringify(value))
  .digest('hex');
const serializeCall = call => {
  const value = call?.toObject ? call.toObject() : { ...(call || {}) };
  delete value.initiatedByDeviceHash;
  delete value.acceptedByDeviceHash;
  delete value.endedBy;
  delete value.endedByDeviceHash;
  delete value.deletedBy;
  delete value.__v;
  return value;
};
const serializeReport = (report, { includeConfidential = false } = {}) => {
  const value = report?.toObject ? report.toObject() : { ...(report || {}) };
  const confidential = includeConfidential
    ? {
      reporter: value.reporter,
      reportedUser: value.reportedUser,
      details: decrypt(value.detailsEncrypted),
      reviewer: value.reviewer,
      resolution: decrypt(value.resolutionEncrypted),
    }
    : {};
  delete value.payloadHash;
  delete value.reporter;
  delete value.reportedUser;
  delete value.detailsEncrypted;
  delete value.reviewer;
  delete value.resolutionEncrypted;
  delete value.__v;
  return { ...value, ...confidential };
};
const serializeDiagnosticReceipt = submission => ({
  submissionId: submission.submissionId,
  callId: submission.callId,
  consentVersion: submission.consentVersion,
  createdAt: submission.createdAt,
  retentionReviewAt: submission.retentionReviewAt,
});

const requireCallParticipant = async ({ callId, userId, session = null }) => {
  const user = toObjectId(userId, 'user');
  const call = await DirectCallSession.findOne({
    callId: String(callId || '').trim().toLowerCase(),
    $or: [{ caller: user }, { receiver: user }],
  })
    .select('+deletedBy')
    .session(session);
  if (!call) throw safetyError(404, 'Call session not found', 'CALL_NOT_FOUND');
  return { call, user };
};

const requirePlatformAdmin = async ({ userId, session = null }) => {
  const user = toObjectId(userId, 'administrator');
  const allowed = await User.exists({
    _id: user,
    role: 'admin',
    isActive: true,
  }).session(session);
  if (!allowed) {
    throw safetyError(403, 'Platform administrator access required', 'PLATFORM_ADMIN_REQUIRED');
  }
  return user;
};

const listDirectCallHistory = async ({
  userId,
  peerId = null,
  cursor = null,
  limit = 30,
}) => {
  requireFeature();
  const user = toObjectId(userId, 'user');
  const peer = peerId ? toObjectId(peerId, 'peer') : null;
  const pageLimit = boundedInteger(limit, 30, 1, 100);
  let beforeId = null;
  if (cursor) {
    try {
      const decoded = JSON.parse(
        Buffer.from(String(cursor), 'base64url').toString('utf8')
      );
      beforeId = toObjectId(decoded.id, 'history cursor');
    } catch {
      throw safetyError(400, 'Invalid call history cursor', 'INVALID_CURSOR');
    }
  }
  const participantFilter = peer
    ? {
      $or: [
        { caller: user, receiver: peer },
        { caller: peer, receiver: user },
      ],
    }
    : { $or: [{ caller: user }, { receiver: user }] };
  const rows = await DirectCallSession.find({
    ...participantFilter,
    deletedBy: { $ne: user },
    ...(beforeId ? { _id: { $lt: beforeId } } : {}),
  })
    .sort({ _id: -1 })
    .limit(pageLimit + 1)
    .lean();
  const hasMore = rows.length > pageLimit;
  const page = rows.slice(0, pageLimit);
  return {
    calls: page.map(call => ({
      ...serializeCall(call),
      direction: sameId(call.caller, user) ? 'outgoing' : 'incoming',
      peerId: sameId(call.caller, user) ? call.receiver : call.caller,
    })),
    pagination: {
      mode: 'cursor',
      limit: pageLimit,
      hasMore,
      nextCursor: hasMore
        ? Buffer.from(JSON.stringify({ id: String(page[page.length - 1]._id) }))
          .toString('base64url')
        : null,
    },
  };
};

const hideDirectCallHistoryEntry = async ({ callId, userId }) => {
  requireFeature();
  const { call, user } = await requireCallParticipant({ callId, userId });
  if (call.deletedBy?.some(item => sameId(item, user))) {
    return { hidden: true, idempotentReplay: true };
  }
  const result = await DirectCallSession.updateOne(
    { _id: call._id, deletedBy: { $ne: user } },
    { $addToSet: { deletedBy: user } }
  );
  return {
    hidden: true,
    idempotentReplay: result.modifiedCount !== 1,
  };
};

const submitDirectCallReport = async ({
  callId,
  reporterId,
  clientReportId,
  category,
  details,
  now = new Date(),
}) => {
  requireFeature();
  const safeClientReportId = normalizeSafeId(clientReportId, 'clientReportId');
  const safeCategory = String(category || '').trim();
  if (!REPORT_CATEGORIES.has(safeCategory)) {
    throw safetyError(400, 'Invalid report category', 'INVALID_REPORT_CATEGORY');
  }
  const safeDetails = normalizeText(details, 'Report details', 10, 4000);
  const hash = payloadHash({
    callId: String(callId || '').toLowerCase(),
    category: safeCategory,
    details: safeDetails,
  });

  return runTransactionWithRetry(async session => {
    const reporter = toObjectId(reporterId, 'reporter');
    const existingByClient = await DirectCallReport.findOne({
      reporter,
      clientReportId: safeClientReportId,
    }).select(
      '+payloadHash +reporter +reportedUser +detailsEncrypted +reviewer +resolutionEncrypted'
    ).session(session);
    if (existingByClient) {
      if (existingByClient.payloadHash !== hash) {
        throw safetyError(409, 'clientReportId already has different data', 'REPORT_IDEMPOTENCY_CONFLICT');
      }
      return {
        report: serializeReport(existingByClient),
        idempotentReplay: true,
      };
    }
    const { call } = await requireCallParticipant({
      callId,
      userId: reporter,
      session,
    });
    const existingForCall = await DirectCallReport.findOne({
      reporter,
      callSession: call._id,
    }).session(session);
    if (existingForCall) {
      throw safetyError(409, 'This call was already reported', 'CALL_ALREADY_REPORTED');
    }
    const reportedUser = sameId(call.caller, reporter) ? call.receiver : call.caller;
    const [report] = await DirectCallReport.create([{
      reportId: crypto.randomUUID(),
      clientReportId: safeClientReportId,
      payloadHash: hash,
      callSession: call._id,
      callId: call.callId,
      reporter,
      reportedUser,
      category: safeCategory,
      detailsEncrypted: encrypt(safeDetails),
      status: 'open',
      version: 0,
      retentionReviewAt: plusDays(now, reportRetentionDays()),
    }], { session });
    return { report: serializeReport(report), idempotentReplay: false };
  });
};

const withdrawDirectCallReport = async ({
  reportId,
  reporterId,
  expectedVersion,
  now = new Date(),
}) => {
  requireFeature();
  const reporter = toObjectId(reporterId, 'reporter');
  const version = Number(expectedVersion);
  if (!Number.isInteger(version) || version < 0) {
    throw safetyError(400, 'expectedVersion is required', 'EXPECTED_VERSION_REQUIRED');
  }
  const report = await DirectCallReport.findOneAndUpdate(
    {
      reportId: String(reportId || '').toLowerCase(),
      reporter,
      version,
      status: { $in: ['open', 'reviewing'] },
    },
    {
      $set: { status: 'withdrawn', decidedAt: now },
      $inc: { version: 1 },
    },
    { returnDocument: 'after' }
  ).select('+reporter +reportedUser +detailsEncrypted +reviewer +resolutionEncrypted');
  if (!report) {
    throw safetyError(409, 'Report state changed or is unavailable', 'REPORT_VERSION_CONFLICT');
  }
  return { report: serializeReport(report) };
};

const listDirectCallReports = async ({
  administratorId,
  status = 'open',
  beforeId = null,
  limit = 50,
}) => {
  requireFeature();
  await requirePlatformAdmin({ userId: administratorId });
  const pageLimit = boundedInteger(limit, 50, 1, 100);
  const statuses = status === 'all'
    ? ['open', 'reviewing', 'resolved', 'dismissed', 'withdrawn']
    : [String(status || 'open')];
  if (statuses.some(value => !['open', 'reviewing', 'resolved', 'dismissed', 'withdrawn'].includes(value))) {
    throw safetyError(400, 'Invalid report status', 'INVALID_REPORT_STATUS');
  }
  const cursor = beforeId ? toObjectId(beforeId, 'report cursor') : null;
  const rows = await DirectCallReport.find({
    status: { $in: statuses },
    ...(cursor ? { _id: { $lt: cursor } } : {}),
  })
    .select('+reporter +reportedUser +detailsEncrypted +reviewer +resolutionEncrypted')
    .sort({ _id: -1 })
    .limit(pageLimit + 1);
  const hasMore = rows.length > pageLimit;
  const page = rows.slice(0, pageLimit);
  return {
    reports: page.map(report => serializeReport(report, { includeConfidential: true })),
    pagination: {
      limit: pageLimit,
      hasMore,
      nextCursor: hasMore ? page[page.length - 1]._id : null,
    },
  };
};

const decideDirectCallReport = async ({
  reportId,
  administratorId,
  status,
  resolution,
  expectedVersion,
  now = new Date(),
}) => {
  requireFeature();
  const administrator = await requirePlatformAdmin({ userId: administratorId });
  const safeStatus = String(status || '').trim();
  if (!['reviewing', 'resolved', 'dismissed'].includes(safeStatus)) {
    throw safetyError(400, 'Invalid report decision', 'INVALID_REPORT_DECISION');
  }
  const version = Number(expectedVersion);
  if (!Number.isInteger(version) || version < 0) {
    throw safetyError(400, 'expectedVersion is required', 'EXPECTED_VERSION_REQUIRED');
  }
  const safeResolution = safeStatus === 'reviewing'
    ? String(resolution || '').trim().slice(0, 4000)
    : normalizeText(resolution, 'Resolution', 5, 4000);
  const report = await DirectCallReport.findOneAndUpdate(
    {
      reportId: String(reportId || '').toLowerCase(),
      version,
      status: { $in: ['open', 'reviewing'] },
    },
    {
      $set: {
        status: safeStatus,
        reviewer: administrator,
        resolutionEncrypted: encrypt(safeResolution),
        decidedAt: safeStatus === 'reviewing' ? null : now,
      },
      $inc: { version: 1 },
    },
    { returnDocument: 'after' }
  ).select('+reporter +reportedUser +detailsEncrypted +reviewer +resolutionEncrypted');
  if (!report) {
    throw safetyError(409, 'Report state changed or is unavailable', 'REPORT_VERSION_CONFLICT');
  }
  return {
    report: serializeReport(report, { includeConfidential: true }),
  };
};

const normalizeMetricNumber = (value, label, maximum) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > maximum) {
    throw safetyError(400, `Invalid ${label}`, 'INVALID_DIAGNOSTIC_METRIC');
  }
  return Math.round(parsed * 100) / 100;
};
const normalizeMetricInteger = (value, label, maximum) => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > maximum) {
    throw safetyError(400, `Invalid ${label}`, 'INVALID_DIAGNOSTIC_METRIC');
  }
  return parsed;
};
const normalizeDiagnosticEnum = (field, value) => {
  const normalized = String(value || 'unknown').trim().toLowerCase();
  if (!DIAGNOSTIC_ENUMS[field].has(normalized)) {
    throw safetyError(400, `Invalid ${field}`, 'INVALID_DIAGNOSTIC_METRIC');
  }
  return normalized;
};

const submitDirectCallDiagnostics = async ({
  callId,
  submittedBy,
  clientSubmissionId,
  consent,
  consentVersion,
  metrics = {},
  note = '',
  now = new Date(),
}) => {
  requireFeature();
  if (consent !== true) {
    throw safetyError(400, 'Explicit diagnostic consent is required', 'DIAGNOSTIC_CONSENT_REQUIRED');
  }
  const safeClientSubmissionId = normalizeSafeId(
    clientSubmissionId,
    'clientSubmissionId'
  );
  const safeConsentVersion = String(consentVersion || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(safeConsentVersion)) {
    throw safetyError(400, 'Invalid diagnostic consent version', 'INVALID_CONSENT_VERSION');
  }
  if (!metrics || typeof metrics !== 'object' || Array.isArray(metrics)) {
    throw safetyError(400, 'Invalid diagnostic metrics', 'INVALID_DIAGNOSTIC_METRIC');
  }
  for (const key of Object.keys(metrics)) {
    if (FORBIDDEN_DIAGNOSTIC_FIELDS.has(key)) {
      throw safetyError(
        400,
        `Diagnostic field ${key} is not accepted`,
        'DIAGNOSTIC_FIELD_FORBIDDEN'
      );
    }
  }
  const normalized = {
    clientPlatform: normalizeDiagnosticEnum('clientPlatform', metrics.clientPlatform),
    appVersion: String(metrics.appVersion || '').trim().slice(0, 40),
    region: String(metrics.region || '').trim().toLowerCase(),
    networkType: normalizeDiagnosticEnum('networkType', metrics.networkType),
    selectedCandidateType: normalizeDiagnosticEnum(
      'selectedCandidateType',
      metrics.selectedCandidateType
    ),
    relayTransport: normalizeDiagnosticEnum('relayTransport', metrics.relayTransport),
    setupDurationMs: normalizeMetricInteger(metrics.setupDurationMs || 0, 'setupDurationMs', 300000),
    reconnectCount: normalizeMetricInteger(metrics.reconnectCount || 0, 'reconnectCount', 100),
    roundTripTimeMs: normalizeMetricNumber(metrics.roundTripTimeMs || 0, 'roundTripTimeMs', 60000),
    jitterMs: normalizeMetricNumber(metrics.jitterMs || 0, 'jitterMs', 60000),
    packetLossPercent: normalizeMetricNumber(metrics.packetLossPercent || 0, 'packetLossPercent', 100),
  };
  if (!/^[a-z0-9-]{0,32}$/.test(normalized.region)) {
    throw safetyError(400, 'Invalid diagnostic region', 'INVALID_DIAGNOSTIC_METRIC');
  }
  const safeNote = String(note || '').trim();
  if (safeNote.length > 1000) {
    throw safetyError(400, 'Diagnostic note is too long', 'INVALID_DIAGNOSTIC_NOTE');
  }
  const hash = payloadHash({
    callId: String(callId || '').toLowerCase(),
    consentVersion: safeConsentVersion,
    metrics: normalized,
    note: safeNote,
  });

  return runTransactionWithRetry(async session => {
    const submitter = toObjectId(submittedBy, 'submitter');
    const existing = await DirectCallDiagnosticSubmission.findOne({
      submittedBy: submitter,
      clientSubmissionId: safeClientSubmissionId,
    }).select('+payloadHash').session(session);
    if (existing) {
      if (existing.payloadHash !== hash) {
        throw safetyError(
          409,
          'clientSubmissionId already has different data',
          'DIAGNOSTIC_IDEMPOTENCY_CONFLICT'
        );
      }
      return {
        submission: serializeDiagnosticReceipt(existing),
        idempotentReplay: true,
      };
    }
    const { call } = await requireCallParticipant({
      callId,
      userId: submitter,
      session,
    });
    if (!['completed', 'failed', 'missed', 'rejected', 'cancelled'].includes(call.status)) {
      throw safetyError(
        409,
        'Diagnostics can be submitted after a call ends',
        'CALL_NOT_TERMINAL'
      );
    }
    const existingForCall = await DirectCallDiagnosticSubmission.findOne({
      callSession: call._id,
      submittedBy: submitter,
    }).session(session);
    if (existingForCall) {
      throw safetyError(
        409,
        'Diagnostics were already submitted for this call',
        'DIAGNOSTIC_ALREADY_SUBMITTED'
      );
    }
    const [submission] = await DirectCallDiagnosticSubmission.create([{
      submissionId: crypto.randomUUID(),
      clientSubmissionId: safeClientSubmissionId,
      payloadHash: hash,
      callSession: call._id,
      callId: call.callId,
      submittedBy: submitter,
      consentVersion: safeConsentVersion,
      ...normalized,
      diagnosticNoteEncrypted: encrypt(safeNote),
      retentionReviewAt: plusDays(now, diagnosticRetentionDays()),
    }], { session });
    return {
      submission: serializeDiagnosticReceipt(submission),
      idempotentReplay: false,
    };
  });
};

const getDirectCallQualityAggregate = async ({
  administratorId,
  from,
  to,
}) => {
  requireFeature();
  await requirePlatformAdmin({ userId: administratorId });
  const end = to ? new Date(to) : new Date();
  const start = from ? new Date(from) : new Date(end.getTime() - (7 * 86400000));
  if (
    Number.isNaN(start.getTime())
    || Number.isNaN(end.getTime())
    || start > end
    || end.getTime() - start.getTime() > 31 * 86400000
  ) {
    throw safetyError(400, 'Invalid diagnostic date range', 'INVALID_DATE_RANGE');
  }
  const minimumSamples = minimumAggregateSamples();
  const rows = await DirectCallDiagnosticSubmission.aggregate([
    { $match: { createdAt: { $gte: start, $lte: end } } },
    {
      $group: {
        _id: {
          region: '$region',
          candidateType: '$selectedCandidateType',
          transport: '$relayTransport',
          networkType: '$networkType',
        },
        samples: { $sum: 1 },
        averageSetupDurationMs: { $avg: '$setupDurationMs' },
        averageRoundTripTimeMs: { $avg: '$roundTripTimeMs' },
        averageJitterMs: { $avg: '$jitterMs' },
        averagePacketLossPercent: { $avg: '$packetLossPercent' },
        averageReconnectCount: { $avg: '$reconnectCount' },
      },
    },
    { $match: { samples: { $gte: minimumSamples } } },
    { $sort: { samples: -1, '_id.region': 1 } },
    { $limit: 200 },
  ]);
  return {
    from: start,
    to: end,
    minimumSamples,
    groups: rows.map(row => ({
      ...row._id,
      samples: row.samples,
      averageSetupDurationMs: Math.round(row.averageSetupDurationMs * 100) / 100,
      averageRoundTripTimeMs: Math.round(row.averageRoundTripTimeMs * 100) / 100,
      averageJitterMs: Math.round(row.averageJitterMs * 100) / 100,
      averagePacketLossPercent: Math.round(row.averagePacketLossPercent * 100) / 100,
      averageReconnectCount: Math.round(row.averageReconnectCount * 100) / 100,
    })),
    privacy: {
      containsAccountIds: false,
      smallGroupsSuppressed: true,
      rawDiagnosticsReturned: false,
    },
  };
};

const removeUserDirectCallSafetyData = async ({ userId }) => {
  const user = toObjectId(userId, 'user');
  const [submittedReports, reportedAgainstUser, diagnostics] = await Promise.all([
    DirectCallReport.deleteMany({ reporter: user }),
    DirectCallReport.updateMany(
      { reportedUser: user },
      { $set: { reportedUser: null } }
    ),
    DirectCallDiagnosticSubmission.deleteMany({ submittedBy: user }),
  ]);
  return {
    submittedReports: submittedReports.deletedCount || 0,
    reportsRedacted: reportedAgainstUser.modifiedCount || 0,
    diagnostics: diagnostics.deletedCount || 0,
  };
};

module.exports = {
  decideDirectCallReport,
  featureEnabled,
  getDirectCallQualityAggregate,
  hideDirectCallHistoryEntry,
  listDirectCallHistory,
  listDirectCallReports,
  removeUserDirectCallSafetyData,
  submitDirectCallDiagnostics,
  submitDirectCallReport,
  withdrawDirectCallReport,
};
