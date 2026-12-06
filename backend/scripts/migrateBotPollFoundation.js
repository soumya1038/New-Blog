#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotApiIdempotencyRecord = require('../models/BotApiIdempotencyRecord');
const Message = require('../models/Message');
const { decrypt } = require('../utils/encryption');
const { validateRichMessage } = require('../utils/richMessageValidation');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-bot-poll-foundation');
const HASH_PATTERN = /^[0-9a-f]{64}$/;

const runAudit = async () => {
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    botPollMessagesScanned: 0,
    pollReceiptsScanned: 0,
    invalidBotPollAttribution: 0,
    invalidBotPollEncryption: 0,
    invalidBotPollState: 0,
    invalidPollReceiptReference: 0,
    migrated: {
      legacyPollsReattributed: 0,
      historicalVotesProjected: 0,
      closureStateInferred: 0,
      recordsDeleted: 0,
    },
  };

  for await (const message of Message.find({
    senderType: 'bot',
    type: 'poll',
  }).sort({ _id: 1 }).cursor()) {
    report.botPollMessagesScanned += 1;
    const bot = await BotAccount.findById(message.botSender).lean();
    if (
      !bot
      || !message.botAuthor?.botId
      || bot.botId !== message.botAuthor.botId
      || message.botAuthor?.automated !== true
      || message.sender !== null
    ) {
      report.invalidBotPollAttribution += 1;
    }
    try {
      const content = message.encrypted
        ? decrypt(message.content)
        : message.content;
      const poll = JSON.parse(
        message.encrypted
          ? decrypt(message.richPayload)
          : message.richPayload
      );
      if (
        content !== '[Poll]'
        || validateRichMessage('poll', poll).error
      ) {
        report.invalidBotPollEncryption += 1;
      }
    } catch {
      report.invalidBotPollEncryption += 1;
    }
    if (
      message.richPayloadVersion !== 1
      || message.type !== 'poll'
      || (
        message.pollClosedAt
        && !(message.pollClosedAt instanceof Date)
      )
    ) {
      report.invalidBotPollState += 1;
    }
  }

  for await (const receipt of BotApiIdempotencyRecord.find({
    method: { $in: ['send_poll', 'close_poll'] },
  })
    .select('+tokenCredential')
    .sort({ _id: 1 })
    .cursor()) {
    report.pollReceiptsScanned += 1;
    const message = await Message.findById(receipt.resource).lean();
    if (
      !message
      || message.type !== 'poll'
      || String(message.botSender) !== String(receipt.bot)
      || !HASH_PATTERN.test(receipt.idempotencyKeyHash || '')
      || !HASH_PATTERN.test(receipt.requestHash || '')
      || (
        receipt.method === 'send_poll'
        && receipt.resourceType !== 'message'
      )
      || (
        receipt.method === 'close_poll'
        && (
          receipt.resourceType !== 'poll_close'
          || !message.pollClosedAt
        )
      )
    ) {
      report.invalidPollReceiptReference += 1;
    }
  }

  if (!execute) return report;
  if (!confirmed) {
    throw new Error(
      'Execution requires --execute --confirm-bot-poll-foundation'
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
      && Number(value) > 0
    ))
    .map(([key]) => key);
  if (blockers.length) {
    throw new Error(
      `Bot poll migration blocked by: ${blockers.join(', ')}`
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
  console.error('[bot-poll-migration] Failed:', error.message);
  process.exitCode = 1;
});
