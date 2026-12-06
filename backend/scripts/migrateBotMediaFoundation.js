#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotMediaGroup = require('../models/BotMediaGroup');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-bot-media-foundation');
const HASH_PATTERN = /^[0-9a-f]{64}$/;

const duplicateCount = async expression => {
  const rows = await BotMediaGroup.aggregate([
    { $group: { _id: expression, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $count: 'count' },
  ]);
  return Number(rows[0]?.count || 0);
};
const runAudit = async () => {
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    botAssetsScanned: 0,
    mediaActionsScanned: 0,
    duplicateMediaActionIds: await duplicateCount('$actionId'),
    duplicateMediaActionKeys: await duplicateCount({
      bot: '$bot',
      idempotencyKeyHash: '$idempotencyKeyHash',
    }),
    invalidBotAssetOwnership: 0,
    invalidBotAssetReference: 0,
    invalidMediaActionHash: 0,
    invalidMediaActionLinkage: 0,
    migrated: {
      legacyMediaReattributed: 0,
      historicalAlbumsSynthesized: 0,
      providerObjectsMoved: 0,
      recordsDeleted: 0,
    },
  };

  for await (const asset of ChatMediaAsset.find({
    botOwner: { $type: 'objectId' },
  })
    .select('+storageKey +checksumSha256')
    .sort({ _id: 1 })
    .cursor()) {
    report.botAssetsScanned += 1;
    if (
      asset.owner
      || !asset.botOwner
      || !asset.storageKey
      || !['cloudinary', 'object_storage'].includes(asset.storageProvider)
    ) {
      report.invalidBotAssetOwnership += 1;
    }
    const [bot, conversation, message] = await Promise.all([
      BotAccount.findById(asset.botOwner).lean(),
      Conversation.findById(asset.conversation).lean(),
      asset.message ? Message.findById(asset.message).lean() : null,
    ]);
    if (
      !bot
      || !conversation
      || (
        asset.message
        && (
          !message
          || String(message.botSender) !== String(asset.botOwner)
          || String(message.mediaAsset) !== String(asset._id)
          || String(message.conversation) !== String(asset.conversation)
        )
      )
    ) {
      report.invalidBotAssetReference += 1;
    }
  }

  for await (const action of BotMediaGroup.find({})
    .select('+idempotencyKeyHash +requestHash')
    .sort({ _id: 1 })
    .cursor()) {
    report.mediaActionsScanned += 1;
    if (
      !HASH_PATTERN.test(action.idempotencyKeyHash || '')
      || !HASH_PATTERN.test(action.requestHash || '')
    ) {
      report.invalidMediaActionHash += 1;
    }
    const [bot, conversation, assets, messages] = await Promise.all([
      BotAccount.findById(action.bot).lean(),
      Conversation.findById(action.conversation).lean(),
      ChatMediaAsset.find({ _id: { $in: action.assets } }).lean(),
      Message.find({ _id: { $in: action.messages } }).lean(),
    ]);
    const assetsById = new Map(assets.map(item => [String(item._id), item]));
    const messagesById = new Map(messages.map(item => [String(item._id), item]));
    const invalidPair = action.messages.some((messageId, index) => {
      const message = messagesById.get(String(messageId));
      const asset = assetsById.get(String(action.assets[index]));
      return (
        !message
        || !asset
        || String(message.mediaAsset) !== String(asset._id)
        || String(asset.message) !== String(message._id)
        || String(message.botSender) !== String(action.bot)
        || String(asset.botOwner) !== String(action.bot)
        || String(message.conversation) !== String(action.conversation)
      );
    });
    if (
      !bot
      || !conversation
      || action.assets.length !== action.messages.length
      || action.assets.length < 1
      || action.assets.length > 10
      || invalidPair
    ) {
      report.invalidMediaActionLinkage += 1;
    }
  }

  if (!execute) return report;
  if (!confirmed) {
    throw new Error(
      'Execution requires --execute --confirm-bot-media-foundation'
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
      `Bot media migration blocked by: ${blockers.join(', ')}`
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
  console.error('[bot-media-migration] Failed:', error.message);
  process.exitCode = 1;
});
