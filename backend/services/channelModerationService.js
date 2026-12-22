const crypto = require('crypto');
const mongoose = require('mongoose');
const Channel = require('../models/Channel');
const ChannelDiscussionLink = require('../models/ChannelDiscussionLink');
const ChannelModerationAction = require('../models/ChannelModerationAction');
const ChannelModerationAppeal = require('../models/ChannelModerationAppeal');
const ChannelModerationCase = require('../models/ChannelModerationCase');
const ChannelPostDiscussionThread = require('../models/ChannelPostDiscussionThread');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const MessageRevision = require('../models/MessageRevision');
const User = require('../models/User');
const { encrypt, decrypt } = require('../utils/encryption');
const { isChatPhase4FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  CHANNEL_CASE_STATUSES,
  CHANNEL_ENFORCEMENT_OUTCOMES,
  CHANNEL_MODERATION_ACTION_TYPES,
  CHANNEL_REPORT_CATEGORIES,
} = require('../utils/channelModerationTypes');
const {
  normalizeChannelKey,
  runChannelTransaction,
} = require('./channelFoundationService');
const { upsertMessageSearchIndex } = require('./chatSearchIndexService');
const { runGroupCommandGate } = require('./groupCommandGateService');

const moderationError = (statusCode, message, code) => Object.assign(
  new Error(message),
  { statusCode, code }
);
const requireFeature = () => {
  if (!isChatPhase4FeatureEnabled('channelModeration')) {
    throw moderationError(404, 'Channel moderation is not enabled', 'FEATURE_DISABLED');
  }
};
const maxOpenCases = () => Math.max(
  1,
  Math.min(100, Number(process.env.CHAT_CHANNEL_MAX_OPEN_CASES_PER_USER) || 20)
);
const retentionDays = () => Math.max(
  30,
  Math.min(
    3650,
    Number(process.env.CHAT_CHANNEL_MODERATION_RETENTION_REVIEW_DAYS) || 365
  )
);
const actionRetentionDays = () => Math.max(
  retentionDays(),
  Math.min(
    3650,
    Number(process.env.CHAT_CHANNEL_MODERATION_ACTION_RETENTION_REVIEW_DAYS) || 730
  )
);
const retentionReviewAt = days => new Date(
  Date.now() + (days * 24 * 60 * 60 * 1000)
);
const normalizeText = (value, maxLength, { required = false } = {}) => {
  const text = String(value || '').trim();
  if (required && !text) {
    throw moderationError(400, 'Required moderation text is missing', 'INVALID_MODERATION_TEXT');
  }
  if (text.length > maxLength) {
    throw moderationError(400, 'Moderation text is too long', 'INVALID_MODERATION_TEXT');
  }
  return text;
};
const normalizeExpectedVersion = value => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw moderationError(400, 'A non-negative expected version is required', 'INVALID_VERSION');
  }
  return parsed;
};
const normalizeLimit = value => {
  const parsed = Number(value);
  return Math.min(100, Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 50);
};
const normalizeBeforeId = value => {
  if (!value) return null;
  if (!mongoose.isValidObjectId(value)) {
    throw moderationError(400, 'Invalid moderation cursor', 'INVALID_CURSOR');
  }
  return new mongoose.Types.ObjectId(String(value));
};
const decryptOptional = value => {
  if (!value) return '';
  try {
    return decrypt(value);
  } catch {
    return '[unavailable]';
  }
};

const requirePlatformAdmin = async ({ userId, session = null }) => {
  const user = await User.findOne({
    _id: userId,
    role: 'admin',
    isActive: { $ne: false },
  }).select('_id role').session(session).lean();
  if (!user) {
    throw moderationError(403, 'Platform administrator access required', 'PLATFORM_ADMIN_REQUIRED');
  }
  return user;
};

const serializeCase = (record, { includePrivate = false, platform = false } = {}) => ({
  id: record._id,
  key: record.caseKey,
  kind: record.kind,
  channelId: record.channel,
  conversationId: record.conversation,
  subjectType: record.subjectType,
  subjectMessageId: record.subjectMessage,
  subjectPostNumber: record.subjectPostNumber,
  category: record.category,
  rightsType: record.rightsType || null,
  status: record.status,
  outcome: record.outcome,
  evidence: record.evidence,
  goodFaithConfirmed: record.goodFaithConfirmed,
  accuracyConfirmed: record.accuracyConfirmed,
  authorityConfirmed: record.authorityConfirmed,
  counteredAt: record.counteredAt,
  decidedAt: record.decidedAt,
  legalHold: record.legalHold,
  retentionReviewAt: record.retentionReviewAt,
  version: record.version,
  createdAt: record.createdAt,
  updatedAt: record.updatedAt,
  ...(includePrivate ? {
    details: decryptOptional(record.detailsEncrypted),
    contact: decryptOptional(record.contactEncrypted),
    rightsStatement: decryptOptional(record.rightsStatementEncrypted),
    counterNotice: decryptOptional(record.counterNoticeEncrypted),
    decisionReason: decryptOptional(record.decisionReasonEncrypted),
    legalHoldReason: decryptOptional(record.legalHoldReasonEncrypted),
  } : {}),
  ...(platform ? {
    submitterId: record.submitter || null,
    respondentOwnerId: record.respondentOwner,
    assignedTo: record.assignedTo || null,
    decidedBy: record.decidedBy || null,
  } : {}),
});
const serializeAppeal = (record, { includePrivate = false, platform = false } = {}) => ({
  id: record._id,
  key: record.appealKey,
  channelId: record.channel,
  moderationCaseId: record.moderationCase,
  enforcementActionId: record.enforcementAction,
  status: record.status,
  legalHold: record.legalHold,
  retentionReviewAt: record.retentionReviewAt,
  decidedAt: record.decidedAt,
  version: record.version,
  createdAt: record.createdAt,
  updatedAt: record.updatedAt,
  ...(includePrivate ? {
    grounds: decryptOptional(record.groundsEncrypted),
    decisionReason: decryptOptional(record.decisionReasonEncrypted),
  } : {}),
  ...(platform ? {
    submittedBy: record.submittedBy || null,
    assignedTo: record.assignedTo || null,
    decidedBy: record.decidedBy || null,
  } : {}),
});

const recordModerationAction = async ({
  moderationCase,
  actorUserId,
  type,
  appealId = null,
  subjectMessageId = null,
  targetMessageVersion = null,
  reason = '',
  session,
}) => {
  if (!CHANNEL_MODERATION_ACTION_TYPES.includes(type)) {
    throw moderationError(500, 'Unknown moderation action', 'UNKNOWN_MODERATION_ACTION');
  }
  const [action] = await ChannelModerationAction.create([{
    actionId: crypto.randomUUID(),
    channel: moderationCase.channel,
    conversation: moderationCase.conversation,
    moderationCase: moderationCase._id,
    appeal: appealId,
    actor: actorUserId,
    type,
    subjectMessage: subjectMessageId || moderationCase.subjectMessage,
    targetMessageVersion,
    reasonEncrypted: reason ? encrypt(normalizeText(reason, 2000)) : '',
    legalHoldSnapshot: moderationCase.legalHold === true,
    retentionReviewAt: retentionReviewAt(actionRetentionDays()),
  }], { session });
  return action;
};

const loadReportableSubject = async ({
  channelKey,
  userId,
  subjectType,
  postNumber,
  session,
}) => {
  const safeKey = normalizeChannelKey(channelKey);
  const channel = await Channel.findOne({
    key: safeKey,
    status: 'active',
  }).session(session);
  if (!channel) {
    throw moderationError(404, 'Channel not found', 'CHANNEL_NOT_FOUND');
  }
  const conversation = await Conversation.findOne({
    _id: channel.conversation,
    type: 'channel',
    status: 'active',
  }).session(session);
  if (!conversation) {
    throw moderationError(404, 'Channel not found', 'CHANNEL_NOT_FOUND');
  }
  const user = await User.findOne({
    _id: userId,
    isActive: { $ne: false },
  }).select('_id').session(session).lean();
  if (!user) throw moderationError(404, 'Account not found', 'USER_NOT_FOUND');
  const membership = await ConversationMember.findOne({
    conversation: conversation._id,
    user: userId,
    status: 'active',
  }).session(session).lean();
  if (conversation.visibility !== 'public' && !membership) {
    throw moderationError(404, 'Channel not found', 'CHANNEL_NOT_FOUND');
  }
  const safeSubjectType = String(subjectType || 'channel').trim().toLowerCase();
  if (!['channel', 'post'].includes(safeSubjectType)) {
    throw moderationError(400, 'Report subject must be channel or post', 'INVALID_SUBJECT');
  }
  let message = null;
  let safePostNumber = null;
  if (safeSubjectType === 'post') {
    safePostNumber = Number(postNumber);
    if (!Number.isSafeInteger(safePostNumber) || safePostNumber < 1) {
      throw moderationError(400, 'A valid channel post is required', 'INVALID_SUBJECT');
    }
    const historyStart = Math.max(
      1,
      Number(membership?.historyStartSequence) || 1
    );
    message = await Message.findOne({
      channel: channel._id,
      conversation: conversation._id,
      channelPostNumber: safePostNumber,
      deletedForEveryone: { $ne: true },
      ...(membership ? { sequence: { $gte: historyStart } } : {}),
    }).session(session);
    if (!message) {
      throw moderationError(404, 'Channel post not found', 'CHANNEL_POST_NOT_FOUND');
    }
  }
  return {
    channel,
    conversation,
    membership,
    message,
    subjectType: safeSubjectType,
    postNumber: safePostNumber,
  };
};

const dedupeKey = ({
  conversationId,
  submitterUserId,
  kind,
  subjectType,
  subjectKey,
  category,
}) => crypto.createHash('sha256').update([
  conversationId,
  submitterUserId,
  kind,
  subjectType,
  subjectKey,
  category,
  new Date().toISOString().slice(0, 10),
].map(String).join(':')).digest('hex');

const createCase = async ({
  channelKey,
  submitterUserId,
  kind,
  subjectType,
  postNumber,
  category,
  details,
  contact = '',
  rightsType = '',
  rightsStatement = '',
  goodFaithConfirmed = false,
  accuracyConfirmed = false,
  authorityConfirmed = false,
}) => {
  requireFeature();
  const safeCategory = String(category || '').trim().toLowerCase();
  if (!CHANNEL_REPORT_CATEGORIES.includes(safeCategory)) {
    throw moderationError(400, 'Unknown report category', 'INVALID_REPORT_CATEGORY');
  }
  if (kind === 'copyright_claim') {
    if (!['copyright', 'trademark'].includes(rightsType)) {
      throw moderationError(400, 'A valid rights type is required', 'INVALID_RIGHTS_TYPE');
    }
    if (
      goodFaithConfirmed !== true
      || accuracyConfirmed !== true
      || authorityConfirmed !== true
    ) {
      throw moderationError(
        400,
        'All copyright declarations must be confirmed',
        'COPYRIGHT_DECLARATION_REQUIRED'
      );
    }
  }
  try {
    return await runChannelTransaction(async session => {
      const subject = await loadReportableSubject({
        channelKey,
        userId: submitterUserId,
        subjectType: kind === 'copyright_claim' ? 'post' : subjectType,
        postNumber,
        session,
      });
      const openCount = await ChannelModerationCase.countDocuments({
        submitter: submitterUserId,
        status: { $in: ['open', 'reviewing', 'takedown_issued', 'countered'] },
      }).session(session);
      if (openCount >= maxOpenCases()) {
        throw moderationError(429, 'Too many open moderation cases', 'OPEN_CASE_LIMIT');
      }
      const safeDetails = normalizeText(details, 2000, {
        required: kind === 'copyright_claim' || safeCategory === 'other',
      });
      const safeContact = normalizeText(contact, 1000, {
        required: kind === 'copyright_claim',
      });
      const safeRightsStatement = normalizeText(rightsStatement, 3000, {
        required: kind === 'copyright_claim',
      });
      const key = dedupeKey({
        conversationId: subject.conversation._id,
        submitterUserId,
        kind,
        subjectType: subject.subjectType,
        subjectKey: subject.message?._id || subject.channel._id,
        category: safeCategory,
      });
      if (await ChannelModerationCase.exists({
        submitter: submitterUserId,
        dedupeKey: key,
      }).session(session)) {
        throw moderationError(409, 'This subject was already reported today', 'DUPLICATE_CASE');
      }
      const [record] = await ChannelModerationCase.create([{
        caseKey: crypto.randomUUID(),
        kind,
        channel: subject.channel._id,
        conversation: subject.conversation._id,
        submitter: submitterUserId,
        respondentOwner: subject.channel.owner,
        subjectType: subject.subjectType,
        subjectMessage: subject.message?._id || null,
        subjectPostNumber: subject.postNumber,
        category: safeCategory,
        rightsType: kind === 'copyright_claim' ? rightsType : '',
        detailsEncrypted: encrypt(safeDetails),
        contactEncrypted: safeContact ? encrypt(safeContact) : '',
        rightsStatementEncrypted: safeRightsStatement
          ? encrypt(safeRightsStatement)
          : '',
        goodFaithConfirmed: kind === 'copyright_claim' && goodFaithConfirmed === true,
        accuracyConfirmed: kind === 'copyright_claim' && accuracyConfirmed === true,
        authorityConfirmed: kind === 'copyright_claim' && authorityConfirmed === true,
        evidence: subject.message ? {
          messageType: subject.message.type,
          messageCreatedAt: subject.message.createdAt,
          identityMode: subject.message.channelIdentityMode || 'channel',
        } : {},
        dedupeKey: key,
        retentionReviewAt: retentionReviewAt(retentionDays()),
      }], { session });
      await recordModerationAction({
        moderationCase: record,
        actorUserId: submitterUserId,
        type: kind === 'copyright_claim'
          ? 'copyright_claim_submitted'
          : 'report_submitted',
        session,
      });
      return serializeCase(record, { includePrivate: true });
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw moderationError(409, 'This subject was already reported today', 'DUPLICATE_CASE');
    }
    throw error;
  }
};

const submitChannelReport = input => createCase({
  ...input,
  kind: 'user_report',
});
const submitChannelCopyrightClaim = input => createCase({
  ...input,
  kind: 'copyright_claim',
  subjectType: 'post',
  category: 'copyright',
});

const listOwnChannelCases = async ({
  userId,
  kind = null,
  beforeId = null,
  limit = 50,
}) => {
  requireFeature();
  const safeKind = kind ? String(kind).trim().toLowerCase() : null;
  if (safeKind && !['user_report', 'copyright_claim'].includes(safeKind)) {
    throw moderationError(400, 'Invalid moderation case kind', 'INVALID_CASE_KIND');
  }
  const cursor = normalizeBeforeId(beforeId);
  const rows = await ChannelModerationCase.find({
    submitter: userId,
    ...(safeKind ? { kind: safeKind } : {}),
    ...(cursor ? { _id: { $lt: cursor } } : {}),
  })
    .select(
      '+detailsEncrypted +contactEncrypted +rightsStatementEncrypted '
      + '+counterNoticeEncrypted +decisionReasonEncrypted +legalHoldReasonEncrypted'
    )
    .sort({ _id: -1 })
    .limit(normalizeLimit(limit) + 1)
    .lean();
  const pageLimit = normalizeLimit(limit);
  const hasMore = rows.length > pageLimit;
  const page = rows.slice(0, pageLimit);
  return {
    cases: page.map(row => serializeCase(row, { includePrivate: true })),
    pagination: {
      limit: pageLimit,
      hasMore,
      nextCursor: hasMore ? page[page.length - 1]._id : null,
    },
  };
};

const withdrawChannelCase = async ({
  caseId,
  userId,
  expectedVersion,
}) => {
  requireFeature();
  if (!mongoose.isValidObjectId(caseId)) {
    throw moderationError(400, 'Invalid moderation case', 'INVALID_CASE');
  }
  const version = normalizeExpectedVersion(expectedVersion);
  return runChannelTransaction(async session => {
    const current = await ChannelModerationCase.findOne({
      _id: caseId,
      submitter: userId,
    }).select('+detailsEncrypted').session(session);
    if (!current) throw moderationError(404, 'Moderation case not found', 'CASE_NOT_FOUND');
    if (current.legalHold) {
      throw moderationError(409, 'This case is under legal hold', 'LEGAL_HOLD_ACTIVE');
    }
    if (current.status === 'withdrawn') return serializeCase(current);
    if (current.status !== 'open') {
      throw moderationError(409, 'This case can no longer be withdrawn', 'CASE_IN_REVIEW');
    }
    const updated = await ChannelModerationCase.findOneAndUpdate(
      {
        _id: current._id,
        submitter: userId,
        status: 'open',
        legalHold: false,
        version,
      },
      {
        $set: {
          status: 'withdrawn',
          decidedAt: new Date(),
          decidedBy: userId,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    );
    if (!updated) {
      throw moderationError(409, 'Moderation case changed', 'VERSION_CONFLICT');
    }
    await recordModerationAction({
      moderationCase: updated,
      actorUserId: userId,
      type: 'case_withdrawn',
      session,
    });
    return serializeCase(updated);
  });
};

const createModerationOutbox = async ({
  message,
  channel,
  eventType,
  session,
}) => ChatOutboxEvent.create([{
  eventId: crypto.randomUUID(),
  aggregateType: 'message',
  aggregateId: message._id,
  conversation: message.conversation,
  conversationSequence: message.sequence,
  audienceType: 'active_conversation_members',
  eventType,
  payload: {
    messageId: message._id,
    conversationId: message.conversation,
    sequence: message.sequence,
    channelId: channel._id,
    channelKey: channel.key,
    postNumber: message.channelPostNumber,
    version: message.version,
    moderated: true,
  },
}], { session });

const removePostForModeration = async ({
  moderationCase,
  platformAdminId,
  reason,
  session,
}) => {
  const existing = await Message.findOne({
    _id: moderationCase.subjectMessage,
    channel: moderationCase.channel,
    conversation: moderationCase.conversation,
    deletedForEveryone: { $ne: true },
  }).session(session);
  if (!existing) {
    throw moderationError(409, 'The reported post is no longer enforceable', 'POST_NOT_ENFORCEABLE');
  }
  const updated = await Message.findOneAndUpdate(
    {
      _id: existing._id,
      version: existing.version,
      deletedForEveryone: { $ne: true },
    },
    {
      $set: {
        content: encrypt(''),
        encrypted: true,
        deletedForEveryone: true,
        editedAt: new Date(),
      },
      $inc: { version: 1 },
    },
    { returnDocument: 'after', session, runValidators: true }
  );
  if (!updated) throw moderationError(409, 'Post changed during enforcement', 'POST_VERSION_CONFLICT');
  await MessageRevision.create([{
    conversation: updated.conversation,
    message: updated._id,
    version: updated.version,
    editedBy: platformAdminId,
    previousContent: existing.content,
    previousEncrypted: existing.encrypted !== false,
    reason: 'moderation',
  }], { session });
  await ChannelPostDiscussionThread.updateMany(
    { sourceMessage: updated._id, status: 'open' },
    { $set: { status: 'closed' }, $inc: { version: 1 } },
    { session }
  );
  await upsertMessageSearchIndex({ message: updated, content: '', session });
  const channel = await Channel.findById(moderationCase.channel).session(session);
  await createModerationOutbox({
    message: updated,
    channel,
    eventType: 'message.moderated',
    session,
  });
  return { message: updated, reason };
};

const restrictChannelForModeration = async ({
  moderationCase,
  session,
}) => {
  const channel = await Channel.findOneAndUpdate(
    {
      _id: moderationCase.channel,
      conversation: moderationCase.conversation,
      status: 'active',
    },
    {
      $set: { status: 'archived' },
      $inc: { version: 1 },
    },
    { returnDocument: 'after', session }
  );
  if (!channel) {
    throw moderationError(409, 'Channel is no longer restrictable', 'CHANNEL_NOT_ENFORCEABLE');
  }
  const conversation = await Conversation.findOneAndUpdate(
    {
      _id: moderationCase.conversation,
      type: 'channel',
      status: 'active',
    },
    { $set: { status: 'archived' } },
    { returnDocument: 'after', session }
  );
  if (!conversation) {
    throw moderationError(409, 'Channel state changed during enforcement', 'CHANNEL_STATE_MISMATCH');
  }
  await ChatOutboxEvent.create([{
    eventId: crypto.randomUUID(),
    aggregateType: 'conversation',
    aggregateId: conversation._id,
    conversation: conversation._id,
    audienceType: 'active_conversation_members',
    eventType: 'channel.restricted',
    payload: {
      channelId: channel._id,
      channelKey: channel.key,
      status: 'archived',
      version: channel.version,
    },
  }], { session });
  return channel;
};

const listChannelModerationQueue = async ({
  platformAdminId,
  kind = null,
  status = 'open',
  beforeId = null,
  limit = 50,
}) => {
  requireFeature();
  await requirePlatformAdmin({ userId: platformAdminId });
  const safeKind = kind ? String(kind).trim().toLowerCase() : null;
  const safeStatus = String(status || 'open').trim().toLowerCase();
  if (safeKind && !['user_report', 'copyright_claim'].includes(safeKind)) {
    throw moderationError(400, 'Invalid moderation case kind', 'INVALID_CASE_KIND');
  }
  if (!CHANNEL_CASE_STATUSES.includes(safeStatus)) {
    throw moderationError(400, 'Invalid moderation case status', 'INVALID_CASE_STATUS');
  }
  const cursor = normalizeBeforeId(beforeId);
  const pageLimit = normalizeLimit(limit);
  const rows = await ChannelModerationCase.find({
    ...(safeKind ? { kind: safeKind } : {}),
    status: safeStatus,
    ...(cursor ? { _id: { $lt: cursor } } : {}),
  })
    .select(
      '+submitter +respondentOwner +detailsEncrypted +contactEncrypted '
      + '+rightsStatementEncrypted +counterNoticeEncrypted +assignedTo '
      + '+decisionReasonEncrypted +decidedBy +legalHoldSetBy +legalHoldReasonEncrypted'
    )
    .sort({ _id: -1 })
    .limit(pageLimit + 1)
    .lean();
  const hasMore = rows.length > pageLimit;
  const page = rows.slice(0, pageLimit);
  return {
    cases: page.map(row => serializeCase(row, {
      includePrivate: true,
      platform: true,
    })),
    pagination: {
      limit: pageLimit,
      hasMore,
      nextCursor: hasMore ? page[page.length - 1]._id : null,
    },
  };
};

const reviewChannelModerationCase = async ({
  platformAdminId,
  caseId,
  status,
  outcome = null,
  reason = '',
  expectedVersion,
}) => {
  requireFeature();
  if (!mongoose.isValidObjectId(caseId)) {
    throw moderationError(400, 'Invalid moderation case', 'INVALID_CASE');
  }
  const nextStatus = String(status || '').trim().toLowerCase();
  const requestedOutcome = outcome === null || outcome === undefined
    ? null
    : String(outcome).trim().toLowerCase();
  if (!['reviewing', 'resolved', 'dismissed', 'takedown_issued'].includes(nextStatus)) {
    throw moderationError(400, 'Invalid moderation review status', 'INVALID_CASE_STATUS');
  }
  if (
    requestedOutcome !== null
    && !CHANNEL_ENFORCEMENT_OUTCOMES.includes(requestedOutcome)
  ) {
    throw moderationError(400, 'Invalid enforcement outcome', 'INVALID_ENFORCEMENT_OUTCOME');
  }
  if (
    ['post_removed', 'channel_restricted'].includes(requestedOutcome)
    && !['resolved', 'takedown_issued'].includes(nextStatus)
  ) {
    throw moderationError(400, 'Enforcement requires a final case status', 'INVALID_ENFORCEMENT_OUTCOME');
  }
  const version = normalizeExpectedVersion(expectedVersion);
  await requirePlatformAdmin({ userId: platformAdminId });
  const preview = await ChannelModerationCase.findById(caseId).select('channel').lean();
  if (!preview) throw moderationError(404, 'Moderation case not found', 'CASE_NOT_FOUND');
  const previewChannel = await Channel.findById(preview.channel).select('key').lean();
  if (!previewChannel) throw moderationError(409, 'Case channel is unavailable', 'CHANNEL_NOT_FOUND');
  return runGroupCommandGate({
    groupId: `channel:${previewChannel.key}`,
    work: () => runChannelTransaction(async session => {
      await requirePlatformAdmin({ userId: platformAdminId, session });
      const current = await ChannelModerationCase.findOne({
        _id: caseId,
        version,
      }).session(session);
      if (!current) throw moderationError(409, 'Moderation case changed', 'VERSION_CONFLICT');
      if (
        !['open', 'reviewing', 'takedown_issued', 'countered'].includes(current.status)
        || (current.status === 'open' && !['reviewing', 'resolved', 'dismissed', 'takedown_issued'].includes(nextStatus))
      ) {
        throw moderationError(409, 'Moderation case is final', 'CASE_FINAL');
      }
      const nextOutcome = requestedOutcome || current.outcome || 'none';
      const newEnforcement = (
        requestedOutcome
        && requestedOutcome !== 'none'
        && requestedOutcome !== current.outcome
      );
      if (nextOutcome === 'post_removed' && !current.subjectMessage) {
        throw moderationError(400, 'This case has no enforceable post', 'INVALID_ENFORCEMENT_OUTCOME');
      }
      let enforcement = null;
      if (newEnforcement && requestedOutcome === 'post_removed') {
        enforcement = await removePostForModeration({
          moderationCase: current,
          platformAdminId,
          reason,
          session,
        });
      } else if (newEnforcement && requestedOutcome === 'channel_restricted') {
        enforcement = await restrictChannelForModeration({
          moderationCase: current,
          session,
        });
      }
      const final = nextStatus !== 'reviewing';
      const autoHold = (
        current.kind === 'copyright_claim'
        && (nextStatus === 'takedown_issued' || nextOutcome !== 'none')
      );
      const updated = await ChannelModerationCase.findOneAndUpdate(
        {
          _id: current._id,
          version,
          status: current.status,
        },
        {
          $set: {
            status: nextStatus,
            outcome: nextOutcome,
            assignedTo: platformAdminId,
            ...(final ? {
              decidedAt: new Date(),
              decidedBy: platformAdminId,
              decisionReasonEncrypted: reason
                ? encrypt(normalizeText(reason, 2000))
                : '',
            } : {}),
            ...(autoHold ? {
              legalHold: true,
              legalHoldSetAt: new Date(),
              legalHoldSetBy: platformAdminId,
              legalHoldReasonEncrypted: encrypt('Copyright enforcement evidence'),
            } : {}),
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session }
      );
      if (!updated) throw moderationError(409, 'Moderation case changed', 'VERSION_CONFLICT');
      await recordModerationAction({
        moderationCase: updated,
        actorUserId: platformAdminId,
        type: 'case_reviewed',
        reason,
        session,
      });
      let enforcementAction = null;
      if (newEnforcement && requestedOutcome === 'post_removed') {
        enforcementAction = await recordModerationAction({
          moderationCase: updated,
          actorUserId: platformAdminId,
          type: 'post_removed',
          subjectMessageId: enforcement.message._id,
          targetMessageVersion: enforcement.message.version,
          reason,
          session,
        });
      } else if (newEnforcement && requestedOutcome === 'channel_restricted') {
        enforcementAction = await recordModerationAction({
          moderationCase: updated,
          actorUserId: platformAdminId,
          type: 'channel_restricted',
          reason,
          session,
        });
      }
      return {
        moderationCase: serializeCase(updated, {
          includePrivate: true,
          platform: true,
        }),
        enforcementActionId: enforcementAction?._id || null,
      };
    }),
  });
};

const submitCopyrightCounterNotice = async ({
  channelKey,
  caseId,
  ownerUserId,
  statement,
  expectedVersion,
}) => {
  requireFeature();
  if (!mongoose.isValidObjectId(caseId)) {
    throw moderationError(400, 'Invalid copyright case', 'INVALID_CASE');
  }
  const safeKey = normalizeChannelKey(channelKey);
  const safeStatement = normalizeText(statement, 4000, { required: true });
  const version = normalizeExpectedVersion(expectedVersion);
  return runChannelTransaction(async session => {
    const channel = await Channel.findOne({
      key: safeKey,
      owner: ownerUserId,
      status: { $in: ['active', 'archived'] },
    }).session(session);
    if (!channel) {
      throw moderationError(403, 'Only the channel owner can counter this claim', 'CHANNEL_OWNER_REQUIRED');
    }
    const current = await ChannelModerationCase.findOne({
      _id: caseId,
      channel: channel._id,
      kind: 'copyright_claim',
      status: 'takedown_issued',
      version,
    }).session(session);
    if (!current) {
      throw moderationError(409, 'Copyright case cannot accept a counter-notice', 'COUNTER_NOTICE_UNAVAILABLE');
    }
    const updated = await ChannelModerationCase.findOneAndUpdate(
      {
        _id: current._id,
        status: 'takedown_issued',
        version,
      },
      {
        $set: {
          status: 'countered',
          counterNoticeEncrypted: encrypt(safeStatement),
          counteredAt: new Date(),
          counteredBy: ownerUserId,
          legalHold: true,
          legalHoldSetAt: current.legalHoldSetAt || new Date(),
          legalHoldSetBy: current.legalHoldSetBy || ownerUserId,
          legalHoldReasonEncrypted: current.legalHoldReasonEncrypted
            || encrypt('Copyright counter-notice evidence'),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    );
    if (!updated) throw moderationError(409, 'Copyright case changed', 'VERSION_CONFLICT');
    await recordModerationAction({
      moderationCase: updated,
      actorUserId: ownerUserId,
      type: 'counter_notice_submitted',
      session,
    });
    return serializeCase(updated);
  });
};

const submitChannelModerationAppeal = async ({
  channelKey,
  ownerUserId,
  enforcementActionId,
  grounds,
}) => {
  requireFeature();
  if (!mongoose.isValidObjectId(enforcementActionId)) {
    throw moderationError(400, 'Invalid enforcement action', 'INVALID_ENFORCEMENT_ACTION');
  }
  const safeKey = normalizeChannelKey(channelKey);
  const safeGrounds = normalizeText(grounds, 4000, { required: true });
  try {
    return await runChannelTransaction(async session => {
      const channel = await Channel.findOne({
        key: safeKey,
        owner: ownerUserId,
        status: { $in: ['active', 'archived'] },
      }).session(session);
      if (!channel) {
        throw moderationError(403, 'Only the channel owner can appeal', 'CHANNEL_OWNER_REQUIRED');
      }
      const action = await ChannelModerationAction.findOne({
        _id: enforcementActionId,
        channel: channel._id,
        type: { $in: ['post_removed', 'channel_restricted'] },
      }).session(session);
      if (!action) {
        throw moderationError(404, 'Enforcement action not found', 'ENFORCEMENT_ACTION_NOT_FOUND');
      }
      const moderationCase = await ChannelModerationCase.findById(
        action.moderationCase
      ).session(session);
      if (!moderationCase) {
        throw moderationError(409, 'Enforcement case is unavailable', 'CASE_NOT_FOUND');
      }
      if (await ChannelModerationAppeal.exists({
        enforcementAction: action._id,
        status: { $in: ['open', 'reviewing'] },
      }).session(session)) {
        throw moderationError(409, 'An active appeal already exists', 'ACTIVE_APPEAL_EXISTS');
      }
      const [appeal] = await ChannelModerationAppeal.create([{
        appealKey: crypto.randomUUID(),
        channel: channel._id,
        conversation: channel.conversation,
        moderationCase: moderationCase._id,
        enforcementAction: action._id,
        submittedBy: ownerUserId,
        groundsEncrypted: encrypt(safeGrounds),
        legalHold: moderationCase.legalHold,
        retentionReviewAt: retentionReviewAt(retentionDays()),
      }], { session });
      await recordModerationAction({
        moderationCase,
        actorUserId: ownerUserId,
        type: 'appeal_submitted',
        appealId: appeal._id,
        session,
      });
      return serializeAppeal(appeal, { includePrivate: true });
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw moderationError(409, 'An active appeal already exists', 'ACTIVE_APPEAL_EXISTS');
    }
    throw error;
  }
};

const restorePostForAppeal = async ({
  action,
  platformAdminId,
  session,
}) => {
  const message = await Message.findOne({
    _id: action.subjectMessage,
    channel: action.channel,
    deletedForEveryone: true,
    version: action.targetMessageVersion,
  }).session(session);
  if (!message) {
    throw moderationError(409, 'Post cannot be safely restored', 'POST_RESTORE_CONFLICT');
  }
  const removalRevision = await MessageRevision.findOne({
    message: message._id,
    version: action.targetMessageVersion,
    reason: 'moderation',
  }).select('+previousContent +previousEncrypted').session(session);
  if (!removalRevision) {
    throw moderationError(409, 'Post restoration evidence is missing', 'POST_RESTORE_EVIDENCE_MISSING');
  }
  const restored = await Message.findOneAndUpdate(
    {
      _id: message._id,
      deletedForEveryone: true,
      version: action.targetMessageVersion,
    },
    {
      $set: {
        content: removalRevision.previousContent,
        encrypted: removalRevision.previousEncrypted !== false,
        deletedForEveryone: false,
        editedAt: new Date(),
      },
      $inc: { version: 1 },
    },
    { returnDocument: 'after', session }
  );
  if (!restored) {
    throw moderationError(409, 'Post changed during restoration', 'POST_RESTORE_CONFLICT');
  }
  await MessageRevision.create([{
    conversation: restored.conversation,
    message: restored._id,
    version: restored.version,
    editedBy: platformAdminId,
    previousContent: message.content || encrypt('[moderation tombstone]'),
    previousEncrypted: message.encrypted !== false,
    reason: 'system',
  }], { session });
  const activeLink = await ChannelDiscussionLink.findOne({
    channel: action.channel,
    status: 'active',
  }).select('_id').session(session).lean();
  if (activeLink) {
    await ChannelPostDiscussionThread.updateMany(
      {
        sourceMessage: restored._id,
        discussionLink: activeLink._id,
        status: 'closed',
      },
      { $set: { status: 'open' }, $inc: { version: 1 } },
      { session }
    );
  }
  const content = restored.encrypted === false
    ? restored.content
    : decrypt(restored.content);
  await upsertMessageSearchIndex({ message: restored, content, session });
  const channel = await Channel.findById(action.channel).session(session);
  await createModerationOutbox({
    message: restored,
    channel,
    eventType: 'message.moderation_reversed',
    session,
  });
  return restored;
};

const restoreChannelForAppeal = async ({ action, session }) => {
  const channel = await Channel.findOneAndUpdate(
    {
      _id: action.channel,
      conversation: action.conversation,
      status: 'archived',
    },
    {
      $set: { status: 'active' },
      $inc: { version: 1 },
    },
    { returnDocument: 'after', session }
  );
  if (!channel) {
    throw moderationError(409, 'Channel cannot be safely restored', 'CHANNEL_RESTORE_CONFLICT');
  }
  const conversation = await Conversation.findOneAndUpdate(
    {
      _id: action.conversation,
      type: 'channel',
      status: 'archived',
    },
    { $set: { status: 'active' } },
    { returnDocument: 'after', session }
  );
  if (!conversation) {
    throw moderationError(409, 'Channel state changed during restoration', 'CHANNEL_RESTORE_CONFLICT');
  }
  await ChatOutboxEvent.create([{
    eventId: crypto.randomUUID(),
    aggregateType: 'conversation',
    aggregateId: conversation._id,
    conversation: conversation._id,
    audienceType: 'active_conversation_members',
    eventType: 'channel.restriction_reversed',
    payload: {
      channelId: channel._id,
      channelKey: channel.key,
      status: 'active',
      version: channel.version,
    },
  }], { session });
  return channel;
};

const listChannelModerationAppeals = async ({
  platformAdminId,
  status = 'open',
  beforeId = null,
  limit = 50,
}) => {
  requireFeature();
  await requirePlatformAdmin({ userId: platformAdminId });
  const safeStatus = String(status || 'open').trim().toLowerCase();
  if (!['open', 'reviewing', 'upheld', 'reversed', 'dismissed', 'withdrawn'].includes(safeStatus)) {
    throw moderationError(400, 'Invalid appeal status', 'INVALID_APPEAL_STATUS');
  }
  const cursor = normalizeBeforeId(beforeId);
  const pageLimit = normalizeLimit(limit);
  const rows = await ChannelModerationAppeal.find({
    status: safeStatus,
    ...(cursor ? { _id: { $lt: cursor } } : {}),
  })
    .select('+submittedBy +groundsEncrypted +assignedTo +decisionReasonEncrypted +decidedBy')
    .sort({ _id: -1 })
    .limit(pageLimit + 1)
    .lean();
  const hasMore = rows.length > pageLimit;
  const page = rows.slice(0, pageLimit);
  return {
    appeals: page.map(row => serializeAppeal(row, {
      includePrivate: true,
      platform: true,
    })),
    pagination: {
      limit: pageLimit,
      hasMore,
      nextCursor: hasMore ? page[page.length - 1]._id : null,
    },
  };
};

const listOwnChannelAppeals = async ({
  userId,
  beforeId = null,
  limit = 50,
}) => {
  requireFeature();
  const cursor = normalizeBeforeId(beforeId);
  const pageLimit = normalizeLimit(limit);
  const rows = await ChannelModerationAppeal.find({
    submittedBy: userId,
    ...(cursor ? { _id: { $lt: cursor } } : {}),
  })
    .select('+groundsEncrypted +decisionReasonEncrypted')
    .sort({ _id: -1 })
    .limit(pageLimit + 1)
    .lean();
  const hasMore = rows.length > pageLimit;
  const page = rows.slice(0, pageLimit);
  return {
    appeals: page.map(row => serializeAppeal(row, { includePrivate: true })),
    pagination: {
      limit: pageLimit,
      hasMore,
      nextCursor: hasMore ? page[page.length - 1]._id : null,
    },
  };
};

const reviewChannelModerationAppeal = async ({
  platformAdminId,
  appealId,
  status,
  reason = '',
  expectedVersion,
}) => {
  requireFeature();
  if (!mongoose.isValidObjectId(appealId)) {
    throw moderationError(400, 'Invalid moderation appeal', 'INVALID_APPEAL');
  }
  const nextStatus = String(status || '').trim().toLowerCase();
  if (!['reviewing', 'upheld', 'reversed', 'dismissed'].includes(nextStatus)) {
    throw moderationError(400, 'Invalid appeal status', 'INVALID_APPEAL_STATUS');
  }
  const version = normalizeExpectedVersion(expectedVersion);
  await requirePlatformAdmin({ userId: platformAdminId });
  const preview = await ChannelModerationAppeal.findById(appealId)
    .select('channel')
    .lean();
  if (!preview) throw moderationError(404, 'Moderation appeal not found', 'APPEAL_NOT_FOUND');
  const previewChannel = await Channel.findById(preview.channel).select('key').lean();
  if (!previewChannel) throw moderationError(409, 'Appeal channel is unavailable', 'CHANNEL_NOT_FOUND');
  return runGroupCommandGate({
    groupId: `channel:${previewChannel.key}`,
    work: () => runChannelTransaction(async session => {
      await requirePlatformAdmin({ userId: platformAdminId, session });
      const appeal = await ChannelModerationAppeal.findOne({
        _id: appealId,
        version,
        status: { $in: ['open', 'reviewing'] },
      }).session(session);
      if (!appeal) throw moderationError(409, 'Moderation appeal changed', 'VERSION_CONFLICT');
      const moderationCase = await ChannelModerationCase.findById(appeal.moderationCase).session(session);
      const action = await ChannelModerationAction.findById(appeal.enforcementAction).session(session);
      if (!moderationCase || !action) {
        throw moderationError(409, 'Appeal evidence is incomplete', 'APPEAL_EVIDENCE_MISSING');
      }
      let reversalType = null;
      if (nextStatus === 'reversed') {
        if (action.type === 'post_removed') {
          await restorePostForAppeal({ action, platformAdminId, session });
          reversalType = 'post_restored';
        } else if (action.type === 'channel_restricted') {
          await restoreChannelForAppeal({ action, session });
          reversalType = 'channel_restored';
        } else {
          throw moderationError(409, 'This enforcement cannot be reversed', 'ENFORCEMENT_NOT_REVERSIBLE');
        }
      }
      const final = nextStatus !== 'reviewing';
      const updated = await ChannelModerationAppeal.findOneAndUpdate(
        {
          _id: appeal._id,
          version,
          status: appeal.status,
        },
        {
          $set: {
            status: nextStatus,
            assignedTo: platformAdminId,
            ...(final ? {
              decidedAt: new Date(),
              decidedBy: platformAdminId,
              decisionReasonEncrypted: reason
                ? encrypt(normalizeText(reason, 2000))
                : '',
            } : {}),
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session }
      );
      if (!updated) throw moderationError(409, 'Moderation appeal changed', 'VERSION_CONFLICT');
      await recordModerationAction({
        moderationCase,
        actorUserId: platformAdminId,
        type: 'appeal_reviewed',
        appealId: updated._id,
        reason,
        session,
      });
      if (reversalType) {
        await recordModerationAction({
          moderationCase,
          actorUserId: platformAdminId,
          type: reversalType,
          appealId: updated._id,
          subjectMessageId: action.subjectMessage,
          reason,
          session,
        });
      }
      return serializeAppeal(updated, {
        includePrivate: true,
        platform: true,
      });
    }),
  });
};

const setChannelModerationLegalHold = async ({
  platformAdminId,
  targetType,
  targetId,
  enabled,
  reason = '',
  expectedVersion,
}) => {
  requireFeature();
  const safeType = String(targetType || '').trim().toLowerCase();
  if (!['case', 'appeal'].includes(safeType) || !mongoose.isValidObjectId(targetId)) {
    throw moderationError(400, 'Invalid legal-hold target', 'INVALID_LEGAL_HOLD_TARGET');
  }
  if (typeof enabled !== 'boolean') {
    throw moderationError(400, 'Legal-hold state must be boolean', 'INVALID_LEGAL_HOLD_STATE');
  }
  const safeReason = normalizeText(reason, 2000, { required: enabled });
  const version = normalizeExpectedVersion(expectedVersion);
  return runChannelTransaction(async session => {
    await requirePlatformAdmin({ userId: platformAdminId, session });
    let moderationCase;
    let appeal = null;
    if (safeType === 'case') {
      moderationCase = await ChannelModerationCase.findOne({
        _id: targetId,
        version,
      }).session(session);
      if (!moderationCase) {
        throw moderationError(409, 'Moderation case changed', 'VERSION_CONFLICT');
      }
      const updated = await ChannelModerationCase.findOneAndUpdate(
        {
          _id: moderationCase._id,
          version,
        },
        {
          $set: enabled ? {
            legalHold: true,
            legalHoldSetAt: new Date(),
            legalHoldSetBy: platformAdminId,
            legalHoldReasonEncrypted: encrypt(safeReason),
          } : {
            legalHold: false,
            legalHoldSetAt: null,
            legalHoldSetBy: null,
            legalHoldReasonEncrypted: '',
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session }
      );
      moderationCase = updated;
    } else {
      appeal = await ChannelModerationAppeal.findOne({
        _id: targetId,
        version,
      }).session(session);
      if (!appeal) {
        throw moderationError(409, 'Moderation appeal changed', 'VERSION_CONFLICT');
      }
      moderationCase = await ChannelModerationCase.findById(
        appeal.moderationCase
      ).session(session);
      if (!moderationCase) {
        throw moderationError(409, 'Appeal case is unavailable', 'CASE_NOT_FOUND');
      }
      appeal = await ChannelModerationAppeal.findOneAndUpdate(
        { _id: appeal._id, version },
        {
          $set: { legalHold: enabled },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session }
      );
    }
    await recordModerationAction({
      moderationCase,
      actorUserId: platformAdminId,
      type: enabled ? 'legal_hold_set' : 'legal_hold_released',
      appealId: appeal?._id || null,
      reason: safeReason,
      session,
    });
    return safeType === 'case'
      ? { moderationCase: serializeCase(moderationCase, { platform: true }) }
      : { appeal: serializeAppeal(appeal, { platform: true }) };
  });
};

const getChannelModerationEvidenceHoldUntil = async ({ messageId }) => {
  const now = new Date();
  const cases = await ChannelModerationCase.find({
    subjectMessage: messageId,
    $or: [
      { legalHold: true },
      { retentionReviewAt: { $gt: now } },
    ],
  }).select('legalHold retentionReviewAt').lean();
  if (!cases.length) return null;
  const reviewTimes = cases
    .filter(record => !record.legalHold && record.retentionReviewAt)
    .map(record => new Date(record.retentionReviewAt).getTime());
  if (cases.some(record => record.legalHold)) {
    reviewTimes.push(now.getTime() + (30 * 24 * 60 * 60 * 1000));
  }
  return new Date(Math.max(...reviewTimes));
};

const removeUserChannelModerationData = async ({ userId }) => {
  const redacted = encrypt('[redacted account]');
  const [cases, appeals, actions] = await Promise.all([
    ChannelModerationCase.updateMany(
      {
        legalHold: false,
        $or: [
          { submitter: userId },
          { counteredBy: userId },
          { assignedTo: userId },
          { decidedBy: userId },
          { legalHoldSetBy: userId },
        ],
      },
      {
        $set: {
          detailsEncrypted: redacted,
          contactEncrypted: redacted,
          rightsStatementEncrypted: redacted,
          counterNoticeEncrypted: redacted,
        },
        $unset: {
          submitter: '',
          counteredBy: '',
          assignedTo: '',
          decidedBy: '',
          legalHoldSetBy: '',
        },
      }
    ),
    ChannelModerationAppeal.updateMany(
      {
        legalHold: false,
        $or: [
          { submittedBy: userId },
          { assignedTo: userId },
          { decidedBy: userId },
        ],
      },
      {
        $set: { groundsEncrypted: redacted },
        $unset: {
          submittedBy: '',
          assignedTo: '',
          decidedBy: '',
        },
      }
    ),
    ChannelModerationAction.updateMany(
      {
        actor: userId,
        legalHoldSnapshot: false,
      },
      { $unset: { actor: '' } }
    ),
  ]);
  return {
    casesRedacted: cases.modifiedCount,
    appealsRedacted: appeals.modifiedCount,
    actionActorsRedacted: actions.modifiedCount,
  };
};

module.exports = {
  getChannelModerationEvidenceHoldUntil,
  listChannelModerationAppeals,
  listChannelModerationQueue,
  listOwnChannelCases,
  listOwnChannelAppeals,
  removeUserChannelModerationData,
  reviewChannelModerationAppeal,
  reviewChannelModerationCase,
  setChannelModerationLegalHold,
  submitChannelCopyrightClaim,
  submitChannelModerationAppeal,
  submitChannelReport,
  submitCopyrightCounterNotice,
  withdrawChannelCase,
};
