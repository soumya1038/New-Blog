#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotAuditEvent = require('../models/BotAuditEvent');
const BotTeamMember = require('../models/BotTeamMember');
const BotTokenCredential = require('../models/BotTokenCredential');
const User = require('../models/User');
const {
  BOT_AUDIT_ACTIONS,
  BOT_SCOPE_KEYS,
  BOT_TEAM_ROLES,
} = require('../utils/botPlatformTypes');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-bot-foundation');
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HASH_PATTERN = /^[a-f0-9]{64}$/;

const duplicateCount = async (Model, match, expression) => {
  const rows = await Model.aggregate([
    { $match: match },
    { $group: { _id: expression, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};
const uniqueKnown = (values, known, { allowEmpty = false } = {}) => (
  Array.isArray(values)
  && (allowEmpty || values.length > 0)
  && values.length <= known.length
  && new Set(values).size === values.length
  && values.every(value => known.includes(value))
);

const runAudit = async () => {
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    botsScanned: 0,
    teamMembersScanned: 0,
    tokensScanned: 0,
    auditEventsScanned: 0,
    duplicateBotIds: await duplicateCount(BotAccount, {}, '$botId'),
    duplicateBotUsernames: await duplicateCount(BotAccount, {}, '$username'),
    duplicateMembershipIds: await duplicateCount(
      BotTeamMember,
      {},
      '$membershipId'
    ),
    duplicateBotTeamUsers: await duplicateCount(
      BotTeamMember,
      {},
      { bot: '$bot', user: '$user' }
    ),
    duplicateActiveOwners: await duplicateCount(
      BotTeamMember,
      { role: 'owner', status: 'active' },
      '$bot'
    ),
    duplicateTokenIds: await duplicateCount(
      BotTokenCredential,
      {},
      '$tokenId'
    ),
    duplicateTokenHashes: await duplicateCount(
      BotTokenCredential,
      {},
      '$tokenHash'
    ),
    duplicateAuditEventIds: await duplicateCount(
      BotAuditEvent,
      {},
      '$eventId'
    ),
    invalidBotIdentity: 0,
    invalidBotOwner: 0,
    invalidBotScopes: 0,
    invalidBotState: 0,
    invalidBotRetention: 0,
    invalidOwnerProjection: 0,
    invalidTeamReference: 0,
    invalidTeamState: 0,
    invalidTokenReference: 0,
    invalidTokenHash: 0,
    invalidTokenScopes: 0,
    invalidTokenState: 0,
    invalidAuditReference: 0,
    invalidAuditProjection: 0,
    plaintextTokenFields: await BotTokenCredential.collection.countDocuments({
      $or: [
        { token: { $exists: true } },
        { secret: { $exists: true } },
        { apiKey: { $exists: true } },
      ],
    }),
    expiredActiveTokens: await BotTokenCredential.countDocuments({
      status: 'active',
      expiresAt: { $lte: new Date() },
    }),
    migrated: {
      legacyChatbotsInferred: 0,
      userAccountsConvertedToBots: 0,
      plaintextTokensCopied: 0,
      recordsDeleted: 0,
    },
  };

  const botById = new Map();
  const botCursor = BotAccount.find({})
    .select('+verifiedBy +verificationReason +suspensionReason')
    .sort({ _id: 1 })
    .cursor();
  for await (const bot of botCursor) {
    report.botsScanned += 1;
    botById.set(String(bot._id), bot);
    if (
      !UUID_PATTERN.test(bot.botId || '')
      || !/^[a-z][a-z0-9_]{1,26}bot$/.test(bot.username || '')
    ) {
      report.invalidBotIdentity += 1;
    }
    if (!await User.exists({ _id: bot.owner })) {
      report.invalidBotOwner += 1;
    }
    if (!uniqueKnown(bot.allowedScopes, BOT_SCOPE_KEYS)) {
      report.invalidBotScopes += 1;
    }
    if (
      (bot.status === 'suspended' && !(bot.suspendedAt instanceof Date))
      || (bot.status === 'active' && bot.suspendedAt)
      || (bot.status === 'deleted' && !(bot.deletedAt instanceof Date))
      || (bot.verificationStatus === 'verified' && !(bot.verifiedAt instanceof Date))
      || (bot.verificationStatus !== 'verified' && bot.verifiedAt)
      || !Number.isSafeInteger(bot.version)
      || bot.version < 0
    ) {
      report.invalidBotState += 1;
    }
    if (!(bot.retentionReviewAt instanceof Date)) {
      report.invalidBotRetention += 1;
    }
  }

  const teamById = new Map();
  const activeOwnerByBot = new Map();
  const teamCursor = BotTeamMember.find({})
    .select('+addedBy +removedBy')
    .sort({ _id: 1 })
    .cursor();
  for await (const member of teamCursor) {
    report.teamMembersScanned += 1;
    teamById.set(String(member._id), member);
    const bot = botById.get(String(member.bot));
    if (
      !bot
      || (
        member.status === 'active'
        && !await User.exists({ _id: member.user })
      )
      || !UUID_PATTERN.test(member.membershipId || '')
    ) {
      report.invalidTeamReference += 1;
    }
    if (
      !BOT_TEAM_ROLES.includes(member.role)
      || (member.status === 'removed' && !(member.removedAt instanceof Date))
      || (member.status === 'active' && member.removedAt)
      || !(member.retentionReviewAt instanceof Date)
    ) {
      report.invalidTeamState += 1;
    }
    if (member.status === 'active' && member.role === 'owner') {
      activeOwnerByBot.set(String(member.bot), member);
    }
  }
  for (const bot of botById.values()) {
    const owner = activeOwnerByBot.get(String(bot._id));
    if (
      bot.status !== 'deleted'
      && (!owner || String(owner.user) !== String(bot.owner))
    ) {
      report.invalidOwnerProjection += 1;
    }
  }

  const tokenCursor = BotTokenCredential.find({})
    .select(
      '+tokenHash +issuedBy +revokedBy +revokeReason '
      + '+rotatedFrom +rotatedTo'
    )
    .sort({ _id: 1 })
    .cursor();
  for await (const token of tokenCursor) {
    report.tokensScanned += 1;
    const bot = botById.get(String(token.bot));
    if (!bot || !UUID_PATTERN.test(token.tokenId || '')) {
      report.invalidTokenReference += 1;
    }
    if (
      !HASH_PATTERN.test(token.tokenHash || '')
      || !String(token.tokenPrefix || '').startsWith('lkn_bot_v1_')
    ) {
      report.invalidTokenHash += 1;
    }
    if (
      !uniqueKnown(token.scopes, BOT_SCOPE_KEYS)
      || token.scopes.some(scope => !bot?.allowedScopes?.includes(scope))
    ) {
      report.invalidTokenScopes += 1;
    }
    if (
      !(token.expiresAt instanceof Date)
      || token.expiresAt <= token.createdAt
      || (
        ['revoked', 'rotated'].includes(token.status)
        && (!(token.revokedAt instanceof Date) || !token.revokeReason)
      )
      || (token.status === 'active' && token.revokedAt)
      || (
        token.status === 'rotated'
        && !token.rotatedTo
      )
      || !(token.retentionReviewAt instanceof Date)
    ) {
      report.invalidTokenState += 1;
    }
  }

  const auditCursor = BotAuditEvent.find({})
    .select('+actorUser +targetUser +reason')
    .sort({ _id: 1 })
    .cursor();
  for await (const event of auditCursor) {
    report.auditEventsScanned += 1;
    if (
      !botById.has(String(event.bot))
      || !UUID_PATTERN.test(event.eventId || '')
    ) {
      report.invalidAuditReference += 1;
    }
    if (
      !BOT_AUDIT_ACTIONS.includes(event.action)
      || !(event.retentionReviewAt instanceof Date)
      || (event.tokenId && !UUID_PATTERN.test(event.tokenId))
      || (event.membershipId && !UUID_PATTERN.test(event.membershipId))
    ) {
      report.invalidAuditProjection += 1;
    }
  }

  if (!execute) return report;
  if (!confirmed) {
    throw new Error('Execution requires --execute --confirm-bot-foundation');
  }
  if (process.env.CHAT_PHASE7_BOT_FOUNDATION_ENABLED === 'true') {
    throw new Error(
      'Disable CHAT_PHASE7_BOT_FOUNDATION_ENABLED before migration execution'
    );
  }
  const blockers = Object.entries(report)
    .filter(([key, value]) => (
      key !== 'mode'
      && key !== 'migrated'
      && key !== 'expiredActiveTokens'
      && Number(value) > 0
    ))
    .map(([key]) => key);
  if (blockers.length) {
    throw new Error(`Bot foundation migration blocked by: ${blockers.join(', ')}`);
  }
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
  console.error('[bot-foundation-migration] Failed:', error.message);
  process.exitCode = 1;
});
