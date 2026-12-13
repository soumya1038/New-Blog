#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotCommandSet = require('../models/BotCommandSet');
const BotInstallation = require('../models/BotInstallation');
const Conversation = require('../models/Conversation');
const ConversationTopic = require('../models/ConversationTopic');
const {
  BOT_INSTALLATION_PERMISSION_KEYS,
} = require('../utils/botPlatformTypes');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-bot-interaction-foundation');
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const duplicateCount = async (Model, match, expression) => {
  const rows = await Model.aggregate([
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
    installationsScanned: 0,
    commandSetsScanned: 0,
    duplicateInstallationIds: await duplicateCount(
      BotInstallation,
      {},
      '$installationId'
    ),
    duplicateBotConversations: await duplicateCount(
      BotInstallation,
      {},
      { bot: '$bot', conversation: '$conversation' }
    ),
    duplicateCommandSetIds: await duplicateCount(
      BotCommandSet,
      {},
      '$commandSetId'
    ),
    duplicateCommandScopes: await duplicateCount(
      BotCommandSet,
      {},
      { bot: '$bot', scopeKey: '$scopeKey' }
    ),
    invalidInstallationReference: 0,
    invalidInstallationIdentity: 0,
    invalidInstallationState: 0,
    invalidInstallationPermissions: 0,
    invalidInstallationScopes: 0,
    invalidInstallationRetention: 0,
    invalidCommandReference: 0,
    invalidCommandScope: 0,
    invalidCommandProjection: 0,
    invalidCommandRetention: 0,
    migrated: {
      conversationMembersConvertedToBots: 0,
      legacyChatbotCommandsCopied: 0,
      historicalMessagesExposed: 0,
      recordsDeleted: 0,
    },
  };

  const botById = new Map();
  for await (const bot of BotAccount.find({}).sort({ _id: 1 }).cursor()) {
    botById.set(String(bot._id), bot);
  }
  const conversationById = new Map();
  const installationCursor = BotInstallation.find({})
    .select('+installedBy +updatedBy')
    .sort({ _id: 1 })
    .cursor();
  for await (const installation of installationCursor) {
    report.installationsScanned += 1;
    const bot = botById.get(String(installation.bot));
    let conversation = conversationById.get(String(installation.conversation));
    if (!conversation) {
      conversation = await Conversation.findById(installation.conversation);
      if (conversation) {
        conversationById.set(String(conversation._id), conversation);
      }
    }
    if (
      !bot
      || !conversation
      || !['group', 'forum'].includes(conversation.type)
      || String(conversation.legacyGroup) !== String(installation.legacyGroup)
    ) {
      report.invalidInstallationReference += 1;
    }
    if (!UUID_PATTERN.test(installation.installationId || '')) {
      report.invalidInstallationIdentity += 1;
    }
    if (
      (installation.status === 'removed'
        && !(installation.removedAt instanceof Date))
      || (installation.status === 'active' && installation.removedAt)
      || !Number.isSafeInteger(installation.version)
      || installation.version < 0
    ) {
      report.invalidInstallationState += 1;
    }
    const permissionValues = BOT_INSTALLATION_PERMISSION_KEYS.map(
      key => installation.permissions?.[key]
    );
    const effectivePrivacy = installation.privacyMode === 'inherit'
      ? bot?.privacyMode
      : installation.privacyMode;
    if (
      permissionValues.some(value => typeof value !== 'boolean')
      || (
        installation.permissions?.readAllMessages
        && effectivePrivacy !== 'disabled'
      )
    ) {
      report.invalidInstallationPermissions += 1;
    }
    const needsWrite = [
      'sendMessages',
      'sendMedia',
      'createPolls',
      'manageMessages',
      'manageMembers',
    ].some(key => installation.permissions?.[key]);
    if (
      !bot?.allowedScopes?.includes('groups:read')
      || (needsWrite && !bot.allowedScopes.includes('groups:write'))
    ) {
      report.invalidInstallationScopes += 1;
    }
    if (!(installation.retentionReviewAt instanceof Date)) {
      report.invalidInstallationRetention += 1;
    }
  }

  const commandCursor = BotCommandSet.find({})
    .select('+updatedByToken')
    .sort({ _id: 1 })
    .cursor();
  for await (const commandSet of commandCursor) {
    report.commandSetsScanned += 1;
    const bot = botById.get(String(commandSet.bot));
    if (!bot || !UUID_PATTERN.test(commandSet.commandSetId || '')) {
      report.invalidCommandReference += 1;
    }
    let expectedScopeKey = commandSet.scopeType;
    if (commandSet.scopeType === 'conversation') {
      const conversation = await Conversation.findById(commandSet.conversation);
      expectedScopeKey = `conversation:${commandSet.conversation}`;
      if (
        !conversation
        || commandSet.topic
        || !await BotInstallation.exists({
          bot: commandSet.bot,
          conversation: commandSet.conversation,
        })
      ) {
        report.invalidCommandReference += 1;
      }
    } else if (commandSet.scopeType === 'topic') {
      const topic = await ConversationTopic.findOne({
        _id: commandSet.topic,
        conversation: commandSet.conversation,
      });
      expectedScopeKey = `topic:${commandSet.topic}`;
      if (
        !topic
        || !await BotInstallation.exists({
          bot: commandSet.bot,
          conversation: commandSet.conversation,
        })
      ) {
        report.invalidCommandReference += 1;
      }
    } else if (
      commandSet.conversation
      || commandSet.topic
      || !['global', 'all_group_chats'].includes(commandSet.scopeType)
    ) {
      report.invalidCommandReference += 1;
    }
    if (commandSet.scopeKey !== expectedScopeKey) {
      report.invalidCommandScope += 1;
    }
    const commands = commandSet.commands || [];
    if (
      commands.length > 100
      || new Set(commands.map(item => item.command)).size !== commands.length
      || commands.some(item => (
        !/^[a-z][a-z0-9_]{0,31}$/.test(item.command || '')
        || !item.description
        || item.description.length > 120
      ))
      || !Number.isSafeInteger(commandSet.version)
      || commandSet.version < 0
    ) {
      report.invalidCommandProjection += 1;
    }
    if (!(commandSet.retentionReviewAt instanceof Date)) {
      report.invalidCommandRetention += 1;
    }
  }

  if (!execute) return report;
  if (!confirmed) {
    throw new Error(
      'Execution requires --execute --confirm-bot-interaction-foundation'
    );
  }
  if (
    process.env.CHAT_PHASE7_BOT_FOUNDATION_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_UPDATES_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_INTERACTIONS_ENABLED === 'true'
  ) {
    throw new Error(
      'Disable all CHAT_PHASE7_BOT_* flags before migration execution'
    );
  }
  const blockers = Object.entries(report)
    .filter(([key, value]) => (
      key !== 'mode'
      && key !== 'migrated'
      && Number(value) > 0
    ))
    .map(([key]) => key);
  if (blockers.length) {
    throw new Error(
      `Bot interaction migration blocked by: ${blockers.join(', ')}`
    );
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
  console.error('[bot-interaction-migration] Failed:', error.message);
  process.exitCode = 1;
});
