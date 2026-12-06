#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotCallbackQuery = require('../models/BotCallbackQuery');
const BotDirectChat = require('../models/BotDirectChat');
const BotInstallation = require('../models/BotInstallation');
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const User = require('../models/User');
const { decrypt } = require('../utils/encryption');
const {
  decryptBotReplyMarkup,
} = require('../utils/botReplyMarkup');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-bot-callback-foundation');
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HASH_PATTERN = /^[0-9a-f]{64}$/;

const duplicateCount = async (match, expression) => {
  const rows = await BotCallbackQuery.aggregate([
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
    markupMessagesScanned: 0,
    callbacksScanned: 0,
    duplicateCallbackIds: await duplicateCount({}, '$callbackQueryId'),
    duplicateInteractions: await duplicateCount(
      {},
      {
        actorUser: '$actorUser',
        message: '$message',
        clientInteractionHash: '$clientInteractionHash',
      }
    ),
    invalidMarkupProjection: 0,
    invalidMarkupEncryption: 0,
    invalidCallbackIdentity: 0,
    invalidCallbackReference: 0,
    invalidCallbackEncryption: 0,
    invalidCallbackState: 0,
    invalidCallbackRetention: 0,
    migrated: {
      legacyButtonsConverted: 0,
      callbackDataInferred: 0,
      historicalCallbacksCreated: 0,
      recordsDeleted: 0,
    },
  };

  for await (const message of Message.find({
    botReplyMarkupVersion: { $type: 'number' },
  })
    .select('+botReplyMarkupEncrypted')
    .sort({ _id: 1 })
    .cursor()) {
    report.markupMessagesScanned += 1;
    let markup;
    try {
      markup = decryptBotReplyMarkup(message.botReplyMarkupEncrypted);
    } catch {
      report.invalidMarkupEncryption += 1;
      continue;
    }
    const buttons = Array.isArray(markup?.rows)
      ? markup.rows.flat()
      : [];
    if (
      message.senderType !== 'bot'
      || !message.botSender
      || message.botReplyMarkupVersion !== 1
      || !['inline_keyboard', 'reply_keyboard', 'remove_keyboard', 'force_reply']
        .includes(markup?.type)
      || buttons.length > 64
      || buttons.some(button => (
        !UUID_PATTERN.test(button.button_id || '')
        || !button.text
        || (
          button.action === 'callback'
          && typeof button.callback_data !== 'string'
        )
      ))
    ) {
      report.invalidMarkupProjection += 1;
    }
  }

  for await (const query of BotCallbackQuery.find({})
    .select(
      '+actorUser +callbackDataEncrypted +clientInteractionHash +answerTextEncrypted'
    )
    .sort({ _id: 1 })
    .cursor()) {
    report.callbacksScanned += 1;
    if (
      !UUID_PATTERN.test(query.callbackQueryId || '')
      || !UUID_PATTERN.test(query.buttonId || '')
      || !HASH_PATTERN.test(query.clientInteractionHash || '')
    ) {
      report.invalidCallbackIdentity += 1;
    }
    const [bot, conversation, message, user, directChat, installation] =
      await Promise.all([
        BotAccount.findById(query.bot).lean(),
        Conversation.findById(query.conversation).lean(),
        Message.findById(query.message).lean(),
        User.findById(query.actorUser).lean(),
        query.directChat
          ? BotDirectChat.findById(query.directChat).select('+user').lean()
          : null,
        query.installation
          ? BotInstallation.findById(query.installation).lean()
          : null,
      ]);
    if (
      !bot
      || !conversation
      || !message
      || !user
      || !(
        message.senderType === 'bot'
        || message.viaBot
      )
      || String(message.botSender || message.viaBot) !== String(query.bot)
      || String(message.conversation) !== String(query.conversation)
      || (
        conversation.type === 'bot'
        && (
          !directChat
          || installation
          || String(directChat.user) !== String(query.actorUser)
        )
      )
      || (
        ['group', 'forum'].includes(conversation.type)
        && (
          directChat
          || (message.senderType === 'bot' && !installation)
        )
      )
      || (
        ['direct', 'saved'].includes(conversation.type)
        && (installation || directChat)
      )
    ) {
      report.invalidCallbackReference += 1;
    }
    try {
      const callbackData = decrypt(query.callbackDataEncrypted);
      const answerText = query.answerTextEncrypted
        ? decrypt(query.answerTextEncrypted)
        : '';
      if (
        !callbackData
        || Buffer.byteLength(callbackData, 'utf8') > 64
        || answerText.length > 200
      ) {
        report.invalidCallbackEncryption += 1;
      }
    } catch {
      report.invalidCallbackEncryption += 1;
    }
    if (
      !['pending', 'answered', 'expired'].includes(query.status)
      || !(query.expiresAt instanceof Date)
      || (
        query.status === 'answered'
        && !(query.answeredAt instanceof Date)
      )
      || (
        query.status !== 'answered'
        && query.answeredAt
      )
    ) {
      report.invalidCallbackState += 1;
    }
    if (!(query.retentionReviewAt instanceof Date)) {
      report.invalidCallbackRetention += 1;
    }
  }

  if (!execute) return report;
  if (!confirmed) {
    throw new Error(
      'Execution requires --execute --confirm-bot-callback-foundation'
    );
  }
  if (
    process.env.CHAT_PHASE7_BOT_FOUNDATION_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_UPDATES_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_INTERACTIONS_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_ACTIONS_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_DIRECT_CHATS_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_CALLBACKS_ENABLED === 'true'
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
      `Bot callback migration blocked by: ${blockers.join(', ')}`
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
  console.error('[bot-callback-migration] Failed:', error.message);
  process.exitCode = 1;
});
