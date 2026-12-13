#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const Channel = require('../models/Channel');
const ChannelModerationAction = require('../models/ChannelModerationAction');
const ChannelModerationAppeal = require('../models/ChannelModerationAppeal');
const ChannelModerationCase = require('../models/ChannelModerationCase');
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const User = require('../models/User');
const { decrypt, isCurrentEncryption } = require('../utils/encryption');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-channel-moderation-foundation');

const duplicateCount = async (model, match, groupId) => {
  const rows = await model.aggregate([
    { $match: match },
    { $group: { _id: groupId, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};

const inspectEncrypted = (value, report, currentKey, unreadableKey) => {
  if (!value) return;
  if (!isCurrentEncryption(value)) {
    report[currentKey] += 1;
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
    casesScanned: 0,
    actionsScanned: 0,
    appealsScanned: 0,
    duplicateCaseKeys: await duplicateCount(ChannelModerationCase, {}, '$caseKey'),
    duplicateSubmitterDedupeKeys: await duplicateCount(
      ChannelModerationCase,
      { submitter: { $type: 'objectId' } },
      { submitter: '$submitter', dedupeKey: '$dedupeKey' }
    ),
    duplicateActionIds: await duplicateCount(ChannelModerationAction, {}, '$actionId'),
    duplicateAppealKeys: await duplicateCount(
      ChannelModerationAppeal,
      {},
      '$appealKey'
    ),
    duplicateActiveAppeals: await duplicateCount(
      ChannelModerationAppeal,
      { status: { $in: ['open', 'reviewing'] } },
      '$enforcementAction'
    ),
    invalidCaseReferences: 0,
    invalidCaseSubjects: 0,
    missingCaseSubmitters: 0,
    missingCaseRespondentOwners: 0,
    invalidCaseStateProjections: 0,
    invalidCopyrightDeclarations: 0,
    invalidLegalHoldProjections: 0,
    nonCurrentCaseEncryption: 0,
    unreadableCaseEncryption: 0,
    invalidCaseRetentionReviews: 0,
    caseRetentionReviewsDue: await ChannelModerationCase.countDocuments({
      legalHold: false,
      retentionReviewAt: { $lte: now },
    }),
    heldOrCurrentEvidenceMissing: 0,
    invalidActionReferences: 0,
    invalidActionStateProjections: 0,
    nonCurrentActionEncryption: 0,
    unreadableActionEncryption: 0,
    invalidActionRetentionReviews: 0,
    actionRetentionReviewsDue: await ChannelModerationAction.countDocuments({
      retentionReviewAt: { $lte: now },
    }),
    invalidAppealReferences: 0,
    invalidAppealStateProjections: 0,
    nonCurrentAppealEncryption: 0,
    unreadableAppealEncryption: 0,
    invalidAppealRetentionReviews: 0,
    appealRetentionReviewsDue: await ChannelModerationAppeal.countDocuments({
      legalHold: false,
      retentionReviewAt: { $lte: now },
    }),
    migrated: {
      reportsInferredFromSupportRequests: 0,
      copyrightCasesInferredFromMessages: 0,
      enforcementActionsInferredFromTombstones: 0,
      appealsInferredFromSupportRequests: 0,
      legalHoldsInferredFromRetentionDates: 0,
      plaintextEvidenceCopied: 0,
      recordsDeleted: 0,
    },
  };

  const caseCursor = ChannelModerationCase.find({})
    .select(
      '+submitter +respondentOwner +detailsEncrypted +contactEncrypted '
      + '+rightsStatementEncrypted +counterNoticeEncrypted +assignedTo '
      + '+decisionReasonEncrypted +decidedBy +legalHoldSetBy +legalHoldReasonEncrypted'
    )
    .sort({ _id: 1 })
    .cursor();
  for await (const moderationCase of caseCursor) {
    report.casesScanned += 1;
    const [channel, conversation, subjectMessage] = await Promise.all([
      Channel.findById(moderationCase.channel).lean(),
      Conversation.findOne({
        _id: moderationCase.conversation,
        type: 'channel',
      }).lean(),
      moderationCase.subjectMessage
        ? Message.findById(moderationCase.subjectMessage).lean()
        : null,
    ]);
    if (
      !channel
      || String(channel.conversation) !== String(moderationCase.conversation)
      || !conversation
    ) {
      report.invalidCaseReferences += 1;
    }
    const invalidSubject = (
      (
        moderationCase.subjectType === 'channel'
        && (
          moderationCase.subjectMessage
          || moderationCase.subjectPostNumber
        )
      )
      || (
        moderationCase.subjectType === 'post'
        && (
          !moderationCase.subjectMessage
          || !moderationCase.subjectPostNumber
          || (
            subjectMessage
            && (
              String(subjectMessage.channel) !== String(moderationCase.channel)
              || subjectMessage.channelPostNumber !== moderationCase.subjectPostNumber
            )
          )
        )
      )
    );
    if (invalidSubject) report.invalidCaseSubjects += 1;
    if (
      moderationCase.submitter
      && !await User.exists({ _id: moderationCase.submitter })
      && !moderationCase.legalHold
    ) {
      report.missingCaseSubmitters += 1;
    }
    if (!await User.exists({ _id: moderationCase.respondentOwner })) {
      report.missingCaseRespondentOwners += 1;
    }
    const final = [
      'resolved',
      'dismissed',
      'withdrawn',
      'takedown_issued',
      'countered',
    ].includes(moderationCase.status);
    if (
      (final && !moderationCase.decidedAt)
      || (!final && moderationCase.decidedAt)
      || (
        moderationCase.status === 'countered'
        && (
          !moderationCase.counteredAt
          || !moderationCase.counterNoticeEncrypted
        )
      )
    ) {
      report.invalidCaseStateProjections += 1;
    }
    if (
      moderationCase.kind === 'copyright_claim'
      && (
        !['copyright', 'trademark'].includes(moderationCase.rightsType)
        || moderationCase.subjectType !== 'post'
        || moderationCase.goodFaithConfirmed !== true
        || moderationCase.accuracyConfirmed !== true
        || moderationCase.authorityConfirmed !== true
        || !moderationCase.contactEncrypted
        || !moderationCase.rightsStatementEncrypted
      )
    ) {
      report.invalidCopyrightDeclarations += 1;
    }
    if (
      (
        moderationCase.legalHold
        && (
          !moderationCase.legalHoldSetAt
          || !moderationCase.legalHoldReasonEncrypted
        )
      )
      || (
        !moderationCase.legalHold
        && (
          moderationCase.legalHoldSetAt
          || moderationCase.legalHoldSetBy
          || moderationCase.legalHoldReasonEncrypted
        )
      )
    ) {
      report.invalidLegalHoldProjections += 1;
    }
    for (const value of [
      moderationCase.detailsEncrypted,
      moderationCase.contactEncrypted,
      moderationCase.rightsStatementEncrypted,
      moderationCase.counterNoticeEncrypted,
      moderationCase.decisionReasonEncrypted,
      moderationCase.legalHoldReasonEncrypted,
    ]) {
      inspectEncrypted(
        value,
        report,
        'nonCurrentCaseEncryption',
        'unreadableCaseEncryption'
      );
    }
    if (
      !moderationCase.retentionReviewAt
      || moderationCase.retentionReviewAt <= moderationCase.createdAt
    ) {
      report.invalidCaseRetentionReviews += 1;
    }
    if (
      moderationCase.subjectMessage
      && (
        moderationCase.legalHold
        || moderationCase.retentionReviewAt > now
      )
      && !subjectMessage
    ) {
      report.heldOrCurrentEvidenceMissing += 1;
    }
  }

  const actionCursor = ChannelModerationAction.find({})
    .select('+actor +reasonEncrypted')
    .sort({ _id: 1 })
    .cursor();
  for await (const action of actionCursor) {
    report.actionsScanned += 1;
    const [moderationCase, channel, conversation, appeal] = await Promise.all([
      ChannelModerationCase.findById(action.moderationCase).lean(),
      Channel.findById(action.channel).lean(),
      Conversation.findById(action.conversation).lean(),
      action.appeal
        ? ChannelModerationAppeal.findById(action.appeal).lean()
        : null,
    ]);
    if (
      !moderationCase
      || !channel
      || !conversation
      || String(moderationCase.channel) !== String(action.channel)
      || String(channel.conversation) !== String(action.conversation)
      || (action.appeal && !appeal)
    ) {
      report.invalidActionReferences += 1;
    }
    if (
      action.type === 'post_removed'
      && (!action.subjectMessage || !Number.isSafeInteger(action.targetMessageVersion))
    ) {
      report.invalidActionStateProjections += 1;
    }
    inspectEncrypted(
      action.reasonEncrypted,
      report,
      'nonCurrentActionEncryption',
      'unreadableActionEncryption'
    );
    if (
      !action.retentionReviewAt
      || action.retentionReviewAt <= action.occurredAt
    ) {
      report.invalidActionRetentionReviews += 1;
    }
  }

  const appealCursor = ChannelModerationAppeal.find({})
    .select(
      '+submittedBy +groundsEncrypted +assignedTo '
      + '+decisionReasonEncrypted +decidedBy'
    )
    .sort({ _id: 1 })
    .cursor();
  for await (const appeal of appealCursor) {
    report.appealsScanned += 1;
    const [moderationCase, action, channel] = await Promise.all([
      ChannelModerationCase.findById(appeal.moderationCase).lean(),
      ChannelModerationAction.findById(appeal.enforcementAction).lean(),
      Channel.findById(appeal.channel).lean(),
    ]);
    if (
      !moderationCase
      || !action
      || !channel
      || String(action.moderationCase) !== String(appeal.moderationCase)
      || String(action.channel) !== String(appeal.channel)
      || String(channel.conversation) !== String(appeal.conversation)
    ) {
      report.invalidAppealReferences += 1;
    }
    const final = ['upheld', 'reversed', 'dismissed', 'withdrawn']
      .includes(appeal.status);
    if (
      (final && !appeal.decidedAt)
      || (!final && appeal.decidedAt)
    ) {
      report.invalidAppealStateProjections += 1;
    }
    for (const value of [
      appeal.groundsEncrypted,
      appeal.decisionReasonEncrypted,
    ]) {
      inspectEncrypted(
        value,
        report,
        'nonCurrentAppealEncryption',
        'unreadableAppealEncryption'
      );
    }
    if (
      !appeal.retentionReviewAt
      || appeal.retentionReviewAt <= appeal.createdAt
    ) {
      report.invalidAppealRetentionReviews += 1;
    }
  }

  if (!execute) return report;
  if (!confirmed) {
    throw new Error(
      'Execution requires --execute --confirm-channel-moderation-foundation'
    );
  }
  if (process.env.CHAT_PHASE4_CHANNEL_MODERATION_ENABLED === 'true') {
    throw new Error(
      'Disable CHAT_PHASE4_CHANNEL_MODERATION_ENABLED before migration execution'
    );
  }
  const blockers = Object.entries(report)
    .filter(([key, value]) => (
      !['mode', 'migrated'].includes(key)
      && typeof value === 'number'
      && value > 0
      && !key.endsWith('Scanned')
    ))
    .map(([key]) => key);
  if (blockers.length) {
    throw new Error(
      `Channel moderation migration blocked by: ${blockers.join(', ')}`
    );
  }
  return report;
};

const main = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  try {
    console.log(JSON.stringify(await runAudit()));
  } finally {
    await mongoose.disconnect();
  }
};

main().catch(error => {
  console.error('[channel-moderation-migration] Failed:', error.message);
  process.exitCode = 1;
});
