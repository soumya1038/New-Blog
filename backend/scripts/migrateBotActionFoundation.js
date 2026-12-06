#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotApiIdempotencyRecord = require('../models/BotApiIdempotencyRecord');
const BotTokenCredential = require('../models/BotTokenCredential');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const Message = require('../models/Message');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-bot-action-foundation');
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HASH_PATTERN = /^[0-9a-f]{64}$/;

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
    botMessagesScanned: 0,
    idempotencyRecordsScanned: 0,
    duplicateRecordIds: await duplicateCount(
      BotApiIdempotencyRecord,
      {},
      '$recordId'
    ),
    duplicateIdempotencyKeys: await duplicateCount(
      BotApiIdempotencyRecord,
      {},
      {
        bot: '$bot',
        method: '$method',
        idempotencyKeyHash: '$idempotencyKeyHash',
      }
    ),
    duplicateIdempotencyResources: await duplicateCount(
      BotApiIdempotencyRecord,
      {},
      { resource: '$resource', resourceType: '$resourceType' }
    ),
    invalidBotMessageIdentity: 0,
    invalidBotMessageReference: 0,
    invalidUserMessageBotProjection: await Message.countDocuments({
      senderType: { $ne: 'bot' },
      $or: [
        { botSender: { $type: 'objectId' } },
        { 'botAuthor.botId': { $type: 'string' } },
        { 'botAuthor.automated': true },
      ],
    }),
    invalidBotSearchProjection: 0,
    invalidIdempotencyIdentity: 0,
    invalidIdempotencyHash: 0,
    invalidIdempotencyReference: 0,
    invalidIdempotencyRetention: 0,
    migrated: {
      humanMessagesConvertedToBotMessages: 0,
      historicalMessagesReattributed: 0,
      idempotencyRecordsSynthesized: 0,
      recordsDeleted: 0,
    },
  };

  const botCache = new Map();
  const loadBot = async id => {
    const key = String(id || '');
    if (botCache.has(key)) return botCache.get(key);
    const bot = id ? await BotAccount.findById(id).lean() : null;
    botCache.set(key, bot);
    return bot;
  };

  for await (const message of Message.find({ senderType: 'bot' })
    .sort({ _id: 1 })
    .cursor()) {
    report.botMessagesScanned += 1;
    const bot = await loadBot(message.botSender);
    if (
      message.sender
      || !message.botSender
      || !message.botAuthor?.botId
      || !message.botAuthor?.username
      || !message.botAuthor?.displayName
      || message.botAuthor?.automated !== true
    ) {
      report.invalidBotMessageIdentity += 1;
    }
    if (!bot || bot.botId !== message.botAuthor?.botId) {
      report.invalidBotMessageReference += 1;
    }
    const search = await ChatMessageSearchIndex.findOne({
      message: message._id,
    }).lean();
    if (
      search
      && (
        search.sender
        || search.senderType !== 'bot'
        || String(search.botSender) !== String(message.botSender)
      )
    ) {
      report.invalidBotSearchProjection += 1;
    }
  }

  for await (const record of BotApiIdempotencyRecord.find({})
    .select('+tokenCredential')
    .sort({ _id: 1 })
    .cursor()) {
    report.idempotencyRecordsScanned += 1;
    if (
      !UUID_PATTERN.test(record.recordId || '')
      || record.method !== 'send_message'
      || record.resourceType !== 'message'
      || record.status !== 'committed'
    ) {
      report.invalidIdempotencyIdentity += 1;
    }
    if (
      !HASH_PATTERN.test(record.idempotencyKeyHash || '')
      || !HASH_PATTERN.test(record.requestHash || '')
    ) {
      report.invalidIdempotencyHash += 1;
    }
    const [bot, token, message] = await Promise.all([
      loadBot(record.bot),
      record.tokenCredential
        ? BotTokenCredential.findById(record.tokenCredential).lean()
        : null,
      Message.findById(record.resource).lean(),
    ]);
    if (
      !bot
      || !token
      || String(token.bot) !== String(record.bot)
      || !message
      || message.senderType !== 'bot'
      || String(message.botSender) !== String(record.bot)
    ) {
      report.invalidIdempotencyReference += 1;
    }
    if (!(record.retentionReviewAt instanceof Date)) {
      report.invalidIdempotencyRetention += 1;
    }
  }

  if (!execute) return report;
  if (!confirmed) {
    throw new Error(
      'Execution requires --execute --confirm-bot-action-foundation'
    );
  }
  if (
    process.env.CHAT_PHASE7_BOT_FOUNDATION_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_UPDATES_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_INTERACTIONS_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_ACTIONS_ENABLED === 'true'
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
      `Bot action migration blocked by: ${blockers.join(', ')}`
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
  console.error('[bot-action-migration] Failed:', error.message);
  process.exitCode = 1;
});
