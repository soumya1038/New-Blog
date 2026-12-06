#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotInlineQuery = require('../models/BotInlineQuery');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ConversationTopic = require('../models/ConversationTopic');
const Message = require('../models/Message');
const User = require('../models/User');
const { decrypt } = require('../utils/encryption');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-bot-inline-mode-foundation');
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HASH_PATTERN = /^[0-9a-f]{64}$/;

const duplicateCount = async (expression) => {
  const rows = await BotInlineQuery.aggregate([
    { $group: { _id: expression, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};
const runAudit = async () => {
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    inlineQueriesScanned: 0,
    viaBotMessagesScanned: 0,
    duplicateInlineQueryIds: await duplicateCount('$inlineQueryId'),
    duplicateInlineInteractions: await duplicateCount({
      bot: '$bot',
      actorUser: '$actorUser',
      clientInteractionHash: '$clientInteractionHash',
    }),
    invalidInlineQueryIdentity: 0,
    invalidInlineQueryReference: 0,
    invalidInlineQueryEncryption: 0,
    invalidInlineQueryState: 0,
    invalidInlineQueryRetention: 0,
    invalidViaBotMessageProjection: 0,
    invalidViaBotMessageReference: 0,
    migrated: {
      legacyInlineResultsConverted: 0,
      historicalSelectionsCreated: 0,
      humanMessagesReattributed: 0,
      recordsDeleted: 0,
    },
  };

  for await (const query of BotInlineQuery.find({})
    .select(
      '+actorUser +queryEncrypted +clientInteractionHash +resultsEncrypted +resultSetHash +selectionClientMessageIdHash'
    )
    .sort({ _id: 1 })
    .cursor()) {
    report.inlineQueriesScanned += 1;
    if (
      !UUID_PATTERN.test(query.inlineQueryId || '')
      || !HASH_PATTERN.test(query.clientInteractionHash || '')
      || (
        query.resultSetHash
        && !HASH_PATTERN.test(query.resultSetHash)
      )
      || (
        query.selectionClientMessageIdHash
        && !HASH_PATTERN.test(query.selectionClientMessageIdHash)
      )
    ) {
      report.invalidInlineQueryIdentity += 1;
    }
    const [bot, actor, conversation, membership, topic, selectedMessage] =
      await Promise.all([
        BotAccount.findById(query.bot).lean(),
        User.findById(query.actorUser).lean(),
        Conversation.findById(query.contextConversation).lean(),
        ConversationMember.findOne({
          conversation: query.contextConversation,
          user: query.actorUser,
        }).lean(),
        query.contextTopic
          ? ConversationTopic.findById(query.contextTopic).lean()
          : null,
        query.selectedMessage
          ? Message.findById(query.selectedMessage).lean()
          : null,
      ]);
    if (
      !bot
      || !actor
      || !conversation
      || !['direct', 'group', 'forum', 'saved'].includes(conversation.type)
      || !membership
      || (
        conversation.type === 'forum'
        && (
          !topic
          || String(topic.conversation) !== String(conversation._id)
        )
      )
      || (
        conversation.type !== 'forum'
        && topic
      )
      || (
        query.status === 'selected'
        && (
          !selectedMessage
          || String(selectedMessage.viaBot) !== String(query.bot)
          || String(selectedMessage.sender) !== String(query.actorUser)
          || String(selectedMessage.conversation) !==
            String(query.contextConversation)
          || selectedMessage.inlineResultId !== query.selectedResultId
        )
      )
    ) {
      report.invalidInlineQueryReference += 1;
    }
    try {
      const queryText = decrypt(query.queryEncrypted);
      const results = query.resultsEncrypted
        ? JSON.parse(decrypt(query.resultsEncrypted))
        : [];
      if (
        queryText.length > 256
        || !Array.isArray(results)
        || results.length > 50
        || results.some(result => (
          !/^[A-Za-z0-9_-]{1,64}$/.test(result.id || '')
          || !result.title
          || typeof result.message_text !== 'string'
        ))
      ) {
        report.invalidInlineQueryEncryption += 1;
      }
    } catch {
      report.invalidInlineQueryEncryption += 1;
    }
    if (
      !['pending', 'answered', 'selected', 'expired'].includes(query.status)
      || !(query.expiresAt instanceof Date)
      || query.isPersonal !== true
      || (
        ['answered', 'selected'].includes(query.status)
        && (!query.resultsEncrypted || !(query.answeredAt instanceof Date))
      )
      || (
        query.status === 'selected'
        && (
          !query.selectedResultId
          || !query.selectedMessage
          || !(query.selectedAt instanceof Date)
        )
      )
    ) {
      report.invalidInlineQueryState += 1;
    }
    if (!(query.retentionReviewAt instanceof Date)) {
      report.invalidInlineQueryRetention += 1;
    }
  }

  for await (const message of Message.find({
    viaBot: { $type: 'objectId' },
  }).sort({ _id: 1 }).cursor()) {
    report.viaBotMessagesScanned += 1;
    const bot = await BotAccount.findById(message.viaBot).lean();
    if (
      message.senderType !== 'user'
      || !message.sender
      || !message.viaBotAuthor?.botId
      || !message.viaBotAuthor?.username
      || !message.viaBotAuthor?.displayName
      || message.viaBotAuthor?.automated !== true
      || !message.inlineResultId
    ) {
      report.invalidViaBotMessageProjection += 1;
    }
    if (!bot || bot.botId !== message.viaBotAuthor?.botId) {
      report.invalidViaBotMessageReference += 1;
    }
  }

  if (!execute) return report;
  if (!confirmed) {
    throw new Error(
      'Execution requires --execute --confirm-bot-inline-mode-foundation'
    );
  }
  if (
    process.env.CHAT_PHASE7_BOT_FOUNDATION_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_UPDATES_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_INTERACTIONS_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_ACTIONS_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_CALLBACKS_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_INLINE_MODE_ENABLED === 'true'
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
      `Bot inline-mode migration blocked by: ${blockers.join(', ')}`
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
  console.error('[bot-inline-mode-migration] Failed:', error.message);
  process.exitCode = 1;
});
