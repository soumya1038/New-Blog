#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotReport = require('../models/BotReport');
const BotSandboxGrant = require('../models/BotSandboxGrant');
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const User = require('../models/User');
const {
  decrypt,
  isCurrentEncryption,
} = require('../utils/encryption');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes(
  '--confirm-bot-governance-foundation'
);
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HASH_PATTERN = /^[0-9a-f]{64}$/;

const duplicateCount = async (model, expression, match = {}) => {
  const rows = await model.aggregate([
    { $match: match },
    { $group: { _id: expression, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};

const runAudit = async () => {
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    accountsScanned: 0,
    grantsScanned: 0,
    reportsScanned: 0,
    accountsNeedingReviewDefault: 0,
    accountsNeedingSuspensionSourceDefault: 0,
    invalidAccountReview: 0,
    invalidAccountSuspension: 0,
    duplicateGrantIds: await duplicateCount(
      BotSandboxGrant,
      '$grantId'
    ),
    duplicateUserGrants: await duplicateCount(
      BotSandboxGrant,
      { bot: '$bot', targetUser: '$targetUser' },
      { targetUser: { $type: 'objectId' } }
    ),
    duplicateConversationGrants: await duplicateCount(
      BotSandboxGrant,
      { bot: '$bot', targetConversation: '$targetConversation' },
      { targetConversation: { $type: 'objectId' } }
    ),
    invalidGrantIdentity: 0,
    invalidGrantReference: 0,
    invalidGrantState: 0,
    duplicateReportIds: await duplicateCount(BotReport, '$reportId'),
    duplicateReportKeys: await duplicateCount(
      BotReport,
      { reporter: '$reporter', dedupeKey: '$dedupeKey' }
    ),
    invalidReportIdentity: 0,
    invalidReportReference: 0,
    invalidReportEncryption: 0,
    reportsNeedingBotActionDefault:
      await BotReport.collection.countDocuments({
        botAction: { $exists: false },
        status: { $in: ['open', 'reviewing'] },
      }),
    invalidReportState:
      await BotReport.collection.countDocuments({
        botAction: { $exists: false },
        status: { $in: ['actioned', 'dismissed'] },
      }),
    migrated: {
      accountReviewDefaultsApplied: 0,
      accountSuspensionDefaultsApplied: 0,
      reportBotActionDefaultsApplied: 0,
      recordsDeleted: 0,
    },
  };

  for await (const raw of BotAccount.collection.find({}).sort({ _id: 1 })) {
    report.accountsScanned += 1;
    if (raw.reviewStatus === undefined) {
      report.accountsNeedingReviewDefault += 1;
    }
    if (raw.suspensionSource === undefined) {
      if (raw.status === 'suspended') {
        report.invalidAccountSuspension += 1;
      } else {
        report.accountsNeedingSuspensionSourceDefault += 1;
      }
    } else if (
      !['none', 'owner', 'policy'].includes(raw.suspensionSource)
      || (raw.status === 'active' && raw.suspensionSource !== 'none')
      || (
        raw.status === 'suspended'
        && raw.suspensionSource === 'none'
      )
    ) {
      report.invalidAccountSuspension += 1;
    }
    if (
      raw.reviewStatus !== undefined
      && (
        !['not_submitted', 'pending', 'approved', 'rejected'].includes(
        raw.reviewStatus
        )
        || (
          raw.reviewStatus === 'approved'
          && (
            !(raw.reviewedAt instanceof Date)
            || !raw.reviewedBy
          )
        )
        || (
          raw.environment === 'test'
          && raw.reviewStatus !== 'not_submitted'
        )
      )
    ) {
      report.invalidAccountReview += 1;
    }
  }

  for await (const grant of BotSandboxGrant.find({})
    .select('+targetUser +createdBy +revokedBy')
    .sort({ _id: 1 })
    .cursor()) {
    report.grantsScanned += 1;
    const hasUser = Boolean(grant.targetUser);
    const hasConversation = Boolean(grant.targetConversation);
    if (
      !UUID_PATTERN.test(grant.grantId || '')
      || hasUser === hasConversation
      || (grant.targetType === 'user' && !hasUser)
      || (grant.targetType === 'conversation' && !hasConversation)
    ) {
      report.invalidGrantIdentity += 1;
    }
    const [bot, user, conversation] = await Promise.all([
      BotAccount.findById(grant.bot).lean(),
      hasUser ? User.findById(grant.targetUser).lean() : null,
      hasConversation
        ? Conversation.findById(grant.targetConversation).lean()
        : null,
    ]);
    if (
      !bot
      || bot.environment !== 'test'
      || (hasUser && !user)
      || (
        hasConversation
        && (
          !conversation
          || !['group', 'forum'].includes(conversation.type)
        )
      )
    ) {
      report.invalidGrantReference += 1;
    }
    if (
      !['active', 'revoked'].includes(grant.status)
      || !(grant.expiresAt instanceof Date)
      || !(grant.retentionReviewAt instanceof Date)
      || !Number.isSafeInteger(grant.version)
      || grant.version < 0
      || (grant.status === 'revoked' && !grant.revokedAt)
    ) {
      report.invalidGrantState += 1;
    }
  }

  for await (const botReport of BotReport.find({})
    .select(
      '+reporter +dedupeKey +detailsEncrypted +reviewer +resolutionEncrypted'
    )
    .sort({ _id: 1 })
    .cursor()) {
    report.reportsScanned += 1;
    if (
      !UUID_PATTERN.test(botReport.reportId || '')
      || !HASH_PATTERN.test(botReport.dedupeKey || '')
    ) {
      report.invalidReportIdentity += 1;
    }
    const [bot, reporter, conversation, message] = await Promise.all([
      BotAccount.findById(botReport.bot).lean(),
      User.findById(botReport.reporter).lean(),
      botReport.conversation
        ? Conversation.findById(botReport.conversation).lean()
        : null,
      botReport.message ? Message.findById(botReport.message).lean() : null,
    ]);
    if (
      !bot
      || !reporter
      || (botReport.conversation && !conversation)
      || (
        botReport.message
        && (
          !message
          || !botReport.conversation
          || String(message.conversation) !== String(botReport.conversation)
          || (
            String(message.botSender || '') !== String(botReport.bot)
            && String(message.viaBot || '') !== String(botReport.bot)
          )
        )
      )
    ) {
      report.invalidReportReference += 1;
    }
    try {
      const details = decrypt(botReport.detailsEncrypted);
      const resolution = botReport.resolutionEncrypted
        ? decrypt(botReport.resolutionEncrypted)
        : '';
      if (
        !isCurrentEncryption(botReport.detailsEncrypted)
        || !details
        || details.length > 2000
        || (
          botReport.resolutionEncrypted
          && (
            !isCurrentEncryption(botReport.resolutionEncrypted)
            || !resolution
            || resolution.length > 2000
          )
        )
      ) {
        report.invalidReportEncryption += 1;
      }
    } catch (error) {
      report.invalidReportEncryption += 1;
    }
    if (
      !['open', 'reviewing', 'actioned', 'dismissed'].includes(
        botReport.status
      )
      || !Number.isSafeInteger(botReport.version)
      || botReport.version < 0
      || !(botReport.retentionReviewAt instanceof Date)
      || !['none', 'suspend', 'restore'].includes(botReport.botAction)
      || (
        ['open', 'reviewing'].includes(botReport.status)
        && botReport.botAction !== 'none'
      )
      || (
        ['actioned', 'dismissed'].includes(botReport.status)
        && (
          !botReport.reviewer
          || !botReport.resolutionEncrypted
          || !botReport.decidedAt
        )
      )
    ) {
      report.invalidReportState += 1;
    }
  }

  if (!execute) return report;
  if (!confirmed) {
    throw new Error(
      'Execution requires --execute --confirm-bot-governance-foundation'
    );
  }
  if (
    Object.entries(process.env).some(([key, value]) => (
      key.startsWith('CHAT_PHASE7_BOT_')
      && key.endsWith('_ENABLED')
      && value === 'true'
    ))
  ) {
    throw new Error(
      'Disable all CHAT_PHASE7_BOT_* flags before migration execution'
    );
  }
  const blockers = Object.entries(report)
    .filter(([key, value]) => (
      key !== 'mode'
      && key !== 'migrated'
      && key !== 'accountsNeedingReviewDefault'
      && key !== 'accountsNeedingSuspensionSourceDefault'
      && key !== 'reportsNeedingBotActionDefault'
      && Number(value) > 0
    ))
    .map(([key]) => key);
  if (blockers.length) {
    throw new Error(
      `Bot governance migration blocked by: ${blockers.join(', ')}`
    );
  }
  const result = await BotAccount.collection.updateMany(
    { reviewStatus: { $exists: false } },
    {
      $set: {
        reviewStatus: 'not_submitted',
        reviewReason: '',
        reviewSubmittedAt: null,
        reviewedAt: null,
        reviewedBy: null,
      },
    }
  );
  report.migrated.accountReviewDefaultsApplied =
    result.modifiedCount || 0;
  const suspensionResult = await BotAccount.collection.updateMany(
    {
      suspensionSource: { $exists: false },
      status: { $ne: 'suspended' },
    },
    { $set: { suspensionSource: 'none' } }
  );
  report.migrated.accountSuspensionDefaultsApplied =
    suspensionResult.modifiedCount || 0;
  const reportActionResult = await BotReport.collection.updateMany(
    {
      botAction: { $exists: false },
      status: { $in: ['open', 'reviewing'] },
    },
    { $set: { botAction: 'none' } }
  );
  report.migrated.reportBotActionDefaultsApplied =
    reportActionResult.modifiedCount || 0;
  return report;
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  try {
    console.log(JSON.stringify(await runAudit()));
  } finally {
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[bot-governance-migration] Failed:', error.message);
  process.exitCode = 1;
});
