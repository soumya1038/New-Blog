#!/usr/bin/env node
require('dotenv').config();

const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotDirectChat = require('../models/BotDirectChat');
const BotDraftMutation = require('../models/BotDraftMutation');
const BotMessageDraft = require('../models/BotMessageDraft');
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const User = require('../models/User');
const { decrypt } = require('../utils/encryption');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes(
  '--confirm-bot-streaming-draft-foundation'
);
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HASH_PATTERN = /^[0-9a-f]{64}$/;
const hmac = value => crypto
  .createHmac('sha256', String(process.env.CHAT_BOT_TOKEN_PEPPER || ''))
  .update(value, 'utf8')
  .digest('hex');

const duplicateCount = async (model, expression) => {
  const rows = await model.aggregate([
    { $group: { _id: expression, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};
const runAudit = async () => {
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    draftsScanned: 0,
    mutationsScanned: 0,
    duplicateDraftIds: await duplicateCount(BotMessageDraft, '$draftId'),
    duplicateDeveloperKeys: await duplicateCount(BotMessageDraft, {
      bot: '$bot',
      conversation: '$conversation',
      developerKeyHash: '$developerKeyHash',
    }),
    duplicateMutationIds: await duplicateCount(BotDraftMutation, '$mutationId'),
    duplicateMutationKeys: await duplicateCount(BotDraftMutation, {
      bot: '$bot',
      idempotencyKeyHash: '$idempotencyKeyHash',
    }),
    invalidDraftIdentity: 0,
    invalidDraftEncryption: 0,
    invalidDraftReference: 0,
    invalidDraftState: 0,
    invalidMutationReference: 0,
    migrated: {
      historicalDraftsSynthesized: 0,
      expiredDraftsMaterialized: 0,
      finalMessagesInferred: 0,
      recordsDeleted: 0,
    },
  };

  for await (const draft of BotMessageDraft.find({})
    .select('+audienceUser +developerKeyHash +textEncrypted +contentHash')
    .sort({ _id: 1 })
    .cursor()) {
    report.draftsScanned += 1;
    if (
      !UUID_PATTERN.test(draft.draftId || '')
      || !HASH_PATTERN.test(draft.developerKeyHash || '')
      || !HASH_PATTERN.test(draft.contentHash || '')
    ) {
      report.invalidDraftIdentity += 1;
    }
    const [bot, chat, conversation, user, finalMessage] = await Promise.all([
      BotAccount.findById(draft.bot).lean(),
      BotDirectChat.findById(draft.directChat).select('+user').lean(),
      Conversation.findById(draft.conversation).lean(),
      User.findById(draft.audienceUser).lean(),
      draft.finalMessage ? Message.findById(draft.finalMessage).lean() : null,
    ]);
    if (
      !bot
      || !chat
      || !conversation
      || conversation.type !== 'bot'
      || !user
      || String(chat.bot) !== String(draft.bot)
      || String(chat.conversation) !== String(draft.conversation)
      || String(chat.user) !== String(draft.audienceUser)
      || (
        draft.status === 'finalized'
        && (
          !finalMessage
          || String(finalMessage.botSender) !== String(draft.bot)
          || String(finalMessage.conversation) !== String(draft.conversation)
        )
      )
    ) {
      report.invalidDraftReference += 1;
    }
    try {
      const text = decrypt(draft.textEncrypted);
      const expectedHash = hmac(
        `bot-action-request:v1:${bot.botId}:message_draft_content:${JSON.stringify({
          draftId: draft.draftId,
          text,
        })}`
      );
      if (!text || text.length > 4000 || expectedHash !== draft.contentHash) {
        report.invalidDraftEncryption += 1;
      }
    } catch {
      report.invalidDraftEncryption += 1;
    }
    if (
      !['active', 'finalized', 'cancelled', 'expired'].includes(draft.status)
      || !Number.isSafeInteger(draft.version)
      || draft.version < 1
      || !(draft.expiresAt instanceof Date)
      || !(draft.retentionReviewAt instanceof Date)
      || (draft.status === 'finalized' && !draft.finalMessage)
      || (draft.status !== 'finalized' && draft.finalMessage)
    ) {
      report.invalidDraftState += 1;
    }
  }

  for await (const mutation of BotDraftMutation.find({})
    .select('+idempotencyKeyHash +requestHash')
    .sort({ _id: 1 })
    .cursor()) {
    report.mutationsScanned += 1;
    const [draft, message] = await Promise.all([
      BotMessageDraft.findById(mutation.draft).lean(),
      mutation.resourceMessage
        ? Message.findById(mutation.resourceMessage).lean()
        : null,
    ]);
    if (
      !UUID_PATTERN.test(mutation.mutationId || '')
      || !HASH_PATTERN.test(mutation.idempotencyKeyHash || '')
      || !HASH_PATTERN.test(mutation.requestHash || '')
      || !draft
      || String(draft.bot) !== String(mutation.bot)
      || mutation.resultVersion > draft.version
      || (
        mutation.operation === 'finalize'
        && (
          !message
          || String(message._id) !== String(draft.finalMessage)
        )
      )
      || (
        mutation.operation !== 'finalize'
        && mutation.resourceMessage
      )
    ) {
      report.invalidMutationReference += 1;
    }
  }

  if (!execute) return report;
  if (!confirmed) {
    throw new Error(
      'Execution requires --execute --confirm-bot-streaming-draft-foundation'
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
      `Bot streaming-draft migration blocked by: ${blockers.join(', ')}`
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
  console.error('[bot-streaming-draft-migration] Failed:', error.message);
  process.exitCode = 1;
});
