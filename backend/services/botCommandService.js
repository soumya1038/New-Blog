const crypto = require('crypto');
const mongoose = require('mongoose');
const BotCommandSet = require('../models/BotCommandSet');
const BotInstallation = require('../models/BotInstallation');
const Conversation = require('../models/Conversation');
const ConversationTopic = require('../models/ConversationTopic');
const {
  botError,
  retentionDate,
  runBotTransaction,
  writeAudit,
} = require('./botFoundationService');
const { isChatPhase7FeatureEnabled } = require('../utils/chatFeatureFlags');

const requireFeature = () => {
  if (!isChatPhase7FeatureEnabled('botInteractions')) {
    throw botError(404, 'Bot interactions are not enabled', 'FEATURE_DISABLED');
  }
};
const normalizeCommands = values => {
  if (!Array.isArray(values) || values.length > 100) {
    throw botError(400, 'Commands must be a bounded array', 'BOT_COMMANDS_INVALID');
  }
  const commands = values.map(value => {
    const command = String(value?.command || '').trim().toLowerCase();
    const description = String(value?.description || '').trim();
    if (
      !/^[a-z][a-z0-9_]{0,31}$/.test(command)
      || !description
      || description.length > 120
    ) {
      throw botError(400, 'Invalid bot command', 'BOT_COMMAND_INVALID');
    }
    return { command, description };
  });
  if (new Set(commands.map(item => item.command)).size !== commands.length) {
    throw botError(400, 'Bot commands must be unique', 'BOT_COMMAND_DUPLICATE');
  }
  return commands;
};
const normalizeVersion = value => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw botError(400, 'A non-negative expected version is required', 'INVALID_VERSION');
  }
  return parsed;
};
const resolveScope = async ({ bot, scope, session }) => {
  const type = String(scope?.type || 'global');
  if (type === 'global' || type === 'all_group_chats') {
    return {
      scopeType: type,
      scopeKey: type,
      conversation: null,
      topic: null,
    };
  }
  if (!mongoose.isValidObjectId(scope?.conversationId)) {
    throw botError(400, 'Conversation scope is invalid', 'BOT_COMMAND_SCOPE_INVALID');
  }
  const conversation = await Conversation.findOne({
    _id: scope.conversationId,
    status: 'active',
    type: { $in: ['group', 'forum'] },
  }).session(session);
  if (!conversation) {
    throw botError(404, 'Command conversation not found', 'BOT_COMMAND_SCOPE_INVALID');
  }
  const installation = await BotInstallation.exists({
    bot: bot._id,
    conversation: conversation._id,
    status: 'active',
  }).session(session);
  if (!installation) {
    throw botError(403, 'Bot is not installed in this conversation', 'BOT_NOT_INSTALLED');
  }
  if (type === 'conversation') {
    return {
      scopeType: type,
      scopeKey: `conversation:${conversation._id}`,
      conversation: conversation._id,
      topic: null,
    };
  }
  if (type !== 'topic' || !mongoose.isValidObjectId(scope?.topicId)) {
    throw botError(400, 'Topic scope is invalid', 'BOT_COMMAND_SCOPE_INVALID');
  }
  const topic = await ConversationTopic.findOne({
    _id: scope.topicId,
    conversation: conversation._id,
  }).session(session);
  if (!topic) {
    throw botError(404, 'Command topic not found', 'BOT_COMMAND_SCOPE_INVALID');
  }
  return {
    scopeType: type,
    scopeKey: `topic:${topic._id}`,
    conversation: conversation._id,
    topic: topic._id,
  };
};
const serializeCommandSet = row => ({
  commandSetId: row.commandSetId,
  scope: {
    type: row.scopeType,
    conversationId: row.conversation || null,
    topicId: row.topic || null,
  },
  commands: row.commands.map(item => ({
    command: item.command,
    description: item.description,
  })),
  version: row.version,
  updatedAt: row.updatedAt,
});

const setBotCommands = async ({
  bot,
  credential,
  scope,
  commands,
  expectedVersion = null,
}) => {
  requireFeature();
  const normalizedCommands = normalizeCommands(commands);
  return runBotTransaction(async session => {
    const resolved = await resolveScope({ bot, scope, session });
    const existing = await BotCommandSet.findOne({
      bot: bot._id,
      scopeKey: resolved.scopeKey,
    }).session(session);
    let commandSet;
    if (!existing) {
      if (expectedVersion !== null) {
        throw botError(409, 'Command set does not exist', 'BOT_COMMAND_VERSION_CONFLICT');
      }
      [commandSet] = await BotCommandSet.create([{
        commandSetId: crypto.randomUUID(),
        bot: bot._id,
        ...resolved,
        commands: normalizedCommands,
        updatedByToken: credential._id,
        retentionReviewAt: retentionDate(),
      }], { session });
    } else {
      const version = normalizeVersion(expectedVersion);
      commandSet = await BotCommandSet.findOneAndUpdate(
        { _id: existing._id, version },
        {
          $set: {
            commands: normalizedCommands,
            updatedByToken: credential._id,
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session }
      );
      if (!commandSet) {
        throw botError(409, 'Command set version changed', 'BOT_COMMAND_VERSION_CONFLICT');
      }
    }
    await writeAudit({
      bot: bot._id,
      action: 'commands_changed',
      tokenId: credential.tokenId,
      tokenPrefix: credential.tokenPrefix,
      previousState: existing ? `v${existing.version}` : 'none',
      nextState: `${resolved.scopeKey}:v${commandSet.version}`,
      session,
    });
    return serializeCommandSet(commandSet);
  });
};

const listBotCommandSets = async ({ bot }) => {
  requireFeature();
  const rows = await BotCommandSet.find({ bot: bot._id })
    .sort({ scopeType: 1, scopeKey: 1 })
    .limit(500);
  return rows.map(serializeCommandSet);
};

const resolveBotCommand = async ({
  botId,
  conversationId,
  topicId = null,
  command,
  session,
}) => {
  const scopeKeys = [
    ...(topicId ? [`topic:${topicId}`] : []),
    `conversation:${conversationId}`,
    'all_group_chats',
    'global',
  ];
  const rows = await BotCommandSet.find({
    bot: botId,
    scopeKey: { $in: scopeKeys },
  }).session(session);
  const byKey = new Map(rows.map(row => [row.scopeKey, row]));
  for (const key of scopeKeys) {
    const match = byKey.get(key)?.commands?.find(
      item => item.command === command
    );
    if (match) return { scopeKey: key, command: match };
  }
  return null;
};

module.exports = {
  setBotCommands,
  listBotCommandSets,
  resolveBotCommand,
};
