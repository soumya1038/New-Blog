const crypto = require('crypto');
const mongoose = require('mongoose');
const GroupAdminAction = require('../models/GroupAdminAction');
const GroupContentReport = require('../models/GroupContentReport');
const GroupModeratorNote = require('../models/GroupModeratorNote');
const GroupServiceEvent = require('../models/GroupServiceEvent');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const {
  getNormalizedGroupActor,
  runGroupMembershipTransaction,
} = require('./groupMembershipFoundationService');
const { requireGroupPermission } = require('./groupModerationService');
const { recordGroupAction } = require('./groupActionRecorder');
const { encrypt, decrypt } = require('../utils/encryption');
const { isChatPhase3FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  GROUP_REPORT_CATEGORIES,
} = require('../utils/groupAuditTypes');

const maxTimeMs = Math.max(500, Number(process.env.MESSAGE_QUERY_MAX_TIME_MS) || 5000);
const reportRetentionDays = Math.max(
  30,
  Math.min(3650, Number(process.env.CHAT_GROUP_REPORT_RETENTION_REVIEW_DAYS) || 365)
);
const noteRetentionDays = Math.max(
  30,
  Math.min(3650, Number(process.env.CHAT_GROUP_NOTE_RETENTION_REVIEW_DAYS) || 180)
);
const maxOpenReportsPerReporter = Math.max(
  1,
  Math.min(100, Number(process.env.CHAT_GROUP_MAX_OPEN_REPORTS_PER_USER) || 20)
);
const maxNotesPerSubject = Math.max(
  1,
  Math.min(500, Number(process.env.CHAT_GROUP_MAX_NOTES_PER_SUBJECT) || 100)
);

const featureEnabled = () => isChatPhase3FeatureEnabled('groupAudit');
const clientError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const requireFeature = () => {
  if (!featureEnabled()) {
    throw clientError(404, 'Group audit and reporting are not enabled', 'FEATURE_DISABLED');
  }
};
const normalizeText = (value, maxLength) => String(value || '').trim().slice(0, maxLength);
const normalizeExpectedVersion = value => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw clientError(400, 'A non-negative expected version is required', 'INVALID_VERSION');
  }
  return parsed;
};
const normalizeLimit = value => {
  const parsed = Number.parseInt(value, 10);
  return Math.min(100, Number.isInteger(parsed) && parsed > 0 ? parsed : 50);
};
const retentionReviewAt = days => new Date(Date.now() + (days * 24 * 60 * 60 * 1000));
const decryptOptional = value => {
  if (!value) return '';
  try {
    return decrypt(value);
  } catch (_) {
    return '[unavailable]';
  }
};

const buildReportSubject = async ({
  actor,
  groupId,
  subjectType,
  subjectId,
  session,
} = {}) => {
  if (!['group', 'member', 'message'].includes(subjectType)) {
    throw clientError(400, 'Report subject must be group, member, or message', 'INVALID_SUBJECT');
  }
  if (subjectType === 'group') {
    return {
      subjectKey: String(groupId),
      subjectUser: null,
      subjectMessage: null,
      evidence: {},
    };
  }
  if (!mongoose.isValidObjectId(subjectId)) {
    throw clientError(400, 'A valid report subject is required', 'INVALID_SUBJECT');
  }
  if (subjectType === 'member') {
    const membership = await ConversationMember.findOne({
      conversation: actor.conversation._id,
      user: subjectId,
    })
      .select('user')
      .session(session)
      .lean()
      .maxTimeMS(maxTimeMs);
    if (!membership) throw clientError(404, 'Report subject not found', 'SUBJECT_NOT_FOUND');
    if (String(membership.user) === String(actor.membership.user)) {
      throw clientError(400, 'You cannot report your own membership', 'SELF_REPORT');
    }
    return {
      subjectKey: String(membership.user),
      subjectUser: membership.user,
      subjectMessage: null,
      evidence: {},
    };
  }

  const historyStart = Math.max(0, Number(actor.membership.historyStartSequence) || 0);
  const message = await Message.findOne({
    _id: subjectId,
    group: groupId,
    deletedForEveryone: { $ne: true },
    ...(historyStart > 0 ? { sequence: { $gte: historyStart } } : {}),
  })
    .select('_id sender type createdAt')
    .session(session)
    .lean()
    .maxTimeMS(maxTimeMs);
  if (!message) throw clientError(404, 'Report subject not found', 'SUBJECT_NOT_FOUND');
  return {
    subjectKey: String(message._id),
    subjectUser: message.sender,
    subjectMessage: message._id,
    evidence: {
      messageType: message.type,
      messageCreatedAt: message.createdAt,
      messageSender: message.sender,
    },
  };
};

const submitGroupReport = async ({
  groupId,
  reporterUserId,
  subjectType,
  subjectId,
  category,
  details,
} = {}) => {
  requireFeature();
  const normalizedCategory = String(category || '').trim().toLowerCase();
  const normalizedSubjectType = String(subjectType || '').trim().toLowerCase();
  if (!GROUP_REPORT_CATEGORIES.includes(normalizedCategory)) {
    throw clientError(400, 'Unknown report category', 'INVALID_REPORT_CATEGORY');
  }
  try {
    return await runGroupMembershipTransaction(async session => {
      const actor = await getNormalizedGroupActor({
        groupId,
        userId: reporterUserId,
        session,
      });
      if (!actor) {
        throw clientError(409, 'Normalized group state is not ready', 'NORMALIZED_STATE_MISSING');
      }
      const openCount = await GroupContentReport.countDocuments({
        reporter: reporterUserId,
        status: { $in: ['open', 'reviewing'] },
      }).session(session).maxTimeMS(maxTimeMs);
      if (openCount >= maxOpenReportsPerReporter) {
        throw clientError(429, 'Too many open reports; wait for review', 'OPEN_REPORT_LIMIT');
      }
      const subject = await buildReportSubject({
        actor,
        groupId,
        subjectType: normalizedSubjectType,
        subjectId,
        session,
      });
      const dayBucket = new Date().toISOString().slice(0, 10);
      const dedupeKey = crypto.createHash('sha256').update([
        actor.conversation._id,
        reporterUserId,
        normalizedSubjectType,
        subject.subjectKey,
        normalizedCategory,
        dayBucket,
      ].map(String).join(':')).digest('hex');
      const duplicate = await GroupContentReport.exists({
        reporter: reporterUserId,
        dedupeKey,
      }).session(session);
      if (duplicate) {
        throw clientError(
          409,
          'This subject was already reported in the current review window',
          'DUPLICATE_REPORT'
        );
      }
      const [report] = await GroupContentReport.create([{
        conversation: actor.conversation._id,
        legacyGroup: groupId,
        reporter: reporterUserId,
        subjectType: normalizedSubjectType,
        subjectUser: subject.subjectUser,
        subjectMessage: subject.subjectMessage,
        category: normalizedCategory,
        detailsEncrypted: details ? encrypt(normalizeText(details, 1000)) : '',
        evidence: subject.evidence,
        dedupeKey,
        retentionReviewAt: retentionReviewAt(reportRetentionDays),
      }], { session });
      await recordGroupAction({
        conversationId: actor.conversation._id,
        groupId,
        type: 'report_submitted',
        actorUserId: reporterUserId,
        targetUserId: subject.subjectUser,
        subjectMessageId: subject.subjectMessage,
        subjectReportId: report._id,
        data: { reportStatus: 'open' },
        session,
      });
      return report;
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw clientError(
        409,
        'This subject was already reported in the current review window',
        'DUPLICATE_REPORT'
      );
    }
    throw error;
  }
};

const listGroupReports = async ({
  groupId,
  reviewerUserId,
  status = 'open',
  limit,
} = {}) => {
  requireFeature();
  const actor = await requireGroupPermission({
    groupId,
    userId: reviewerUserId,
    permission: 'manageMessages',
  });
  const normalizedStatus = String(status || 'open').trim().toLowerCase();
  if (!['open', 'reviewing', 'resolved', 'dismissed', 'withdrawn'].includes(normalizedStatus)) {
    throw clientError(400, 'Invalid report status', 'INVALID_REPORT_STATUS');
  }
  const reports = await GroupContentReport.find({
    conversation: actor.conversation._id,
    status: normalizedStatus,
  })
    .select('+detailsEncrypted +resolutionReasonEncrypted')
    .populate('reporter', 'username name fullName profileImage')
    .populate('subjectUser', 'username name fullName profileImage')
    .sort({ createdAt: 1, _id: 1 })
    .limit(normalizeLimit(limit))
    .lean()
    .maxTimeMS(maxTimeMs);
  return reports.map(report => ({
    ...report,
    details: decryptOptional(report.detailsEncrypted),
    resolutionReason: decryptOptional(report.resolutionReasonEncrypted),
    detailsEncrypted: undefined,
    resolutionReasonEncrypted: undefined,
    dedupeKey: undefined,
  }));
};

const reviewGroupReport = async ({
  groupId,
  reviewerUserId,
  reportId,
  status,
  reason,
  expectedVersion,
} = {}) => {
  requireFeature();
  const nextStatus = String(status || '').trim().toLowerCase();
  if (!['reviewing', 'resolved', 'dismissed'].includes(nextStatus)) {
    throw clientError(400, 'Invalid report review status', 'INVALID_REPORT_STATUS');
  }
  const version = normalizeExpectedVersion(expectedVersion);
  return runGroupMembershipTransaction(async session => {
    const actor = await requireGroupPermission({
      groupId,
      userId: reviewerUserId,
      permission: 'manageMessages',
      session,
    });
    const current = await GroupContentReport.findOne({
      _id: reportId,
      conversation: actor.conversation._id,
    })
      .session(session)
      .maxTimeMS(maxTimeMs);
    if (!current) throw clientError(404, 'Report not found', 'REPORT_NOT_FOUND');
    if (current.status === nextStatus) return current;
    const allowed = (
      current.status === 'open'
      || (current.status === 'reviewing' && ['resolved', 'dismissed'].includes(nextStatus))
    );
    if (!allowed) throw clientError(409, 'Report can no longer be reviewed', 'REPORT_FINAL');

    const now = new Date();
    const final = ['resolved', 'dismissed'].includes(nextStatus);
    const updated = await GroupContentReport.findOneAndUpdate(
      {
        _id: current._id,
        conversation: actor.conversation._id,
        status: current.status,
        version,
      },
      {
        $set: {
          status: nextStatus,
          assignedTo: reviewerUserId,
          ...(final ? {
            decidedAt: now,
            decidedBy: reviewerUserId,
            resolutionReasonEncrypted: reason
              ? encrypt(normalizeText(reason, 1000))
              : '',
          } : {}),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!updated) {
      throw clientError(409, 'Report changed; refresh and retry', 'VERSION_CONFLICT');
    }
    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'report_reviewed',
      actorUserId: reviewerUserId,
      targetUserId: current.subjectUser,
      subjectMessageId: current.subjectMessage,
      subjectReportId: current._id,
      data: { reportStatus: nextStatus },
      privateReason: reason,
      session,
    });
    return updated;
  });
};

const withdrawGroupReport = async ({
  reportId,
  reporterUserId,
  expectedVersion,
} = {}) => {
  requireFeature();
  const version = normalizeExpectedVersion(expectedVersion);
  return runGroupMembershipTransaction(async session => {
    const current = await GroupContentReport.findOne({
      _id: reportId,
      reporter: reporterUserId,
    })
      .session(session)
      .maxTimeMS(maxTimeMs);
    if (!current) throw clientError(404, 'Report not found', 'REPORT_NOT_FOUND');
    if (current.status === 'withdrawn') return current;
    if (current.status !== 'open') {
      throw clientError(409, 'This report can no longer be withdrawn', 'REPORT_IN_REVIEW');
    }
    const updated = await GroupContentReport.findOneAndUpdate(
      { _id: current._id, reporter: reporterUserId, status: 'open', version },
      {
        $set: {
          status: 'withdrawn',
          decidedAt: new Date(),
          decidedBy: reporterUserId,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session, maxTimeMS: maxTimeMs }
    );
    if (!updated) {
      throw clientError(409, 'Report changed; refresh and retry', 'VERSION_CONFLICT');
    }
    await recordGroupAction({
      conversationId: current.conversation,
      groupId: current.legacyGroup,
      type: 'report_withdrawn',
      actorUserId: reporterUserId,
      targetUserId: current.subjectUser,
      subjectMessageId: current.subjectMessage,
      subjectReportId: current._id,
      data: { reportStatus: 'withdrawn' },
      session,
    });
    return updated;
  });
};

const addModeratorNote = async ({
  groupId,
  authorUserId,
  subjectUserId,
  body,
} = {}) => {
  requireFeature();
  const normalizedBody = normalizeText(body, 1000);
  if (!normalizedBody) {
    throw clientError(400, 'Moderator note cannot be empty', 'INVALID_NOTE');
  }
  return runGroupMembershipTransaction(async session => {
    const actor = await requireGroupPermission({
      groupId,
      userId: authorUserId,
      permission: 'manageMembers',
      session,
    });
    const target = await ConversationMember.findOne({
      conversation: actor.conversation._id,
      user: subjectUserId,
    })
      .select('user')
      .session(session)
      .lean()
      .maxTimeMS(maxTimeMs);
    if (!target) throw clientError(404, 'Group member not found', 'MEMBER_NOT_FOUND');
    const count = await GroupModeratorNote.countDocuments({
      conversation: actor.conversation._id,
      subjectUser: subjectUserId,
      status: 'active',
    }).session(session).maxTimeMS(maxTimeMs);
    if (count >= maxNotesPerSubject) {
      throw clientError(409, 'Moderator note limit reached for this member', 'NOTE_LIMIT');
    }
    const [note] = await GroupModeratorNote.create([{
      conversation: actor.conversation._id,
      legacyGroup: groupId,
      subjectUser: subjectUserId,
      author: authorUserId,
      bodyEncrypted: encrypt(normalizedBody),
      retentionReviewAt: retentionReviewAt(noteRetentionDays),
    }], { session });
    await recordGroupAction({
      conversationId: actor.conversation._id,
      groupId,
      type: 'moderator_note_added',
      actorUserId: authorUserId,
      targetUserId: subjectUserId,
      session,
    });
    return note;
  });
};

const listModeratorNotes = async ({
  groupId,
  reviewerUserId,
  subjectUserId,
  limit,
} = {}) => {
  requireFeature();
  const actor = await requireGroupPermission({
    groupId,
    userId: reviewerUserId,
    permission: 'manageMembers',
  });
  const notes = await GroupModeratorNote.find({
    conversation: actor.conversation._id,
    subjectUser: subjectUserId,
    status: 'active',
  })
    .select('+bodyEncrypted')
    .populate('author', 'username name fullName profileImage')
    .sort({ createdAt: -1, _id: -1 })
    .limit(normalizeLimit(limit))
    .lean()
    .maxTimeMS(maxTimeMs);
  return notes.map(note => ({
    ...note,
    body: decryptOptional(note.bodyEncrypted),
    bodyEncrypted: undefined,
  }));
};

const listAdminActions = async ({ groupId, reviewerUserId, limit } = {}) => {
  requireFeature();
  const actor = await requireGroupPermission({
    groupId,
    userId: reviewerUserId,
    permission: 'manageMembers',
  });
  const actions = await GroupAdminAction.find({
    conversation: actor.conversation._id,
  })
    .select('+privateReasonEncrypted')
    .populate('actor', 'username name fullName profileImage')
    .populate('targetUser', 'username name fullName profileImage')
    .sort({ occurredAt: -1, _id: -1 })
    .limit(normalizeLimit(limit))
    .lean()
    .maxTimeMS(maxTimeMs);
  return actions.map(action => ({
    ...action,
    privateReason: decryptOptional(action.privateReasonEncrypted),
    privateReasonEncrypted: undefined,
  }));
};

const listServiceEvents = async ({ groupId, userId, limit } = {}) => {
  requireFeature();
  const actor = await getNormalizedGroupActor({ groupId, userId });
  if (!actor) {
    throw clientError(409, 'Normalized group state is not ready', 'NORMALIZED_STATE_MISSING');
  }
  const visibility = ['owner', 'admin'].includes(actor.membership.role)
    ? { $in: ['members', 'admins'] }
    : 'members';
  return GroupServiceEvent.find({
    conversation: actor.conversation._id,
    visibility,
  })
    .populate('actor', 'username name fullName profileImage')
    .populate('targetUser', 'username name fullName profileImage')
    .sort({ occurredAt: -1, _id: -1 })
    .limit(normalizeLimit(limit))
    .lean()
    .maxTimeMS(maxTimeMs);
};

module.exports = {
  addModeratorNote,
  featureEnabled,
  listAdminActions,
  listGroupReports,
  listModeratorNotes,
  listServiceEvents,
  normalizeExpectedVersion,
  recordGroupAction,
  reviewGroupReport,
  submitGroupReport,
  withdrawGroupReport,
};
