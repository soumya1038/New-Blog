#!/usr/bin/env node
require('dotenv').config();

const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotUpdate = require('../models/BotUpdate');
const BotUpdateSequenceCounter = require('../models/BotUpdateSequenceCounter');
const BotWebhookDeliveryLog = require('../models/BotWebhookDeliveryLog');
const BotWebhookEndpoint = require('../models/BotWebhookEndpoint');
const {
  BOT_UPDATE_TYPES,
} = require('../utils/botPlatformTypes');
const {
  isCurrentEncryption,
} = require('../utils/encryption');

const execute = process.argv.includes('--execute');
const confirmed = process.argv.includes('--confirm-bot-update-foundation');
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
const uniqueKnown = (values, known) => (
  Array.isArray(values)
  && values.length > 0
  && values.length <= known.length
  && new Set(values).size === values.length
  && values.every(value => known.includes(value))
);

const runAudit = async () => {
  const report = {
    mode: execute ? 'execute' : 'dry-run',
    webhooksScanned: 0,
    countersScanned: 0,
    updatesScanned: 0,
    deliveryLogsScanned: 0,
    duplicateWebhookIds: await duplicateCount(
      BotWebhookEndpoint,
      {},
      '$webhookId'
    ),
    duplicateBotWebhooks: await duplicateCount(
      BotWebhookEndpoint,
      {},
      '$bot'
    ),
    duplicateCounterBots: await duplicateCount(
      BotUpdateSequenceCounter,
      {},
      '$bot'
    ),
    duplicateUpdateIds: await duplicateCount(BotUpdate, {}, '$updateId'),
    duplicateUpdateSequences: await duplicateCount(
      BotUpdate,
      {},
      { bot: '$bot', sequence: '$sequence' }
    ),
    duplicateSourceEvents: await duplicateCount(
      BotUpdate,
      {},
      { bot: '$bot', sourceEventId: '$sourceEventId' }
    ),
    duplicateAttemptIds: await duplicateCount(
      BotWebhookDeliveryLog,
      {},
      '$attemptId'
    ),
    duplicateUpdateAttempts: await duplicateCount(
      BotWebhookDeliveryLog,
      {},
      { update: '$update', attemptNumber: '$attemptNumber' }
    ),
    invalidWebhookReference: 0,
    invalidWebhookSecrets: 0,
    invalidWebhookState: 0,
    invalidWebhookUpdateTypes: 0,
    invalidWebhookRetention: 0,
    invalidBotDeliveryProjection: 0,
    invalidCounterReference: 0,
    invalidCounterProjection: 0,
    invalidUpdateReference: 0,
    invalidUpdateIdentity: 0,
    invalidUpdatePayload: 0,
    invalidUpdateState: 0,
    invalidUpdateRetention: 0,
    invalidDeliveryLogReference: 0,
    invalidDeliveryLogProjection: 0,
    invalidDeliveryLogRetention: 0,
    plaintextWebhookFields: await BotWebhookEndpoint.collection.countDocuments({
      $or: [
        { url: { $exists: true } },
        { signingSecret: { $exists: true } },
        { secret: { $exists: true } },
      ],
    }),
    plaintextUpdateFields: await BotUpdate.collection.countDocuments({
      $or: [
        { payload: { $exists: true } },
        { body: { $exists: true } },
      ],
    }),
    staleWebhookClaims: await BotWebhookEndpoint.countDocuments({
      claimToken: { $ne: '' },
      leaseUntil: { $lte: new Date() },
    }),
    staleUpdateClaims: await BotUpdate.countDocuments({
      status: 'delivering',
      leaseUntil: { $lte: new Date() },
    }),
    dueWebhookWork: await BotWebhookEndpoint.countDocuments({
      status: 'active',
      nextDeliveryAt: { $lte: new Date() },
    }),
    migrated: {
      legacyWebhooksInferred: 0,
      legacyChatEventsCopied: 0,
      plaintextSecretsCopied: 0,
      recordsDeleted: 0,
    },
  };

  const botById = new Map();
  for await (const bot of BotAccount.find({}).sort({ _id: 1 }).cursor()) {
    botById.set(String(bot._id), bot);
  }
  const webhookById = new Map();
  const webhookByBot = new Map();
  const webhookCursor = BotWebhookEndpoint.find({})
    .select(
      '+urlEncrypted +signingSecretEncrypted +signingSecretHash +claimToken'
    )
    .sort({ _id: 1 })
    .cursor();
  for await (const endpoint of webhookCursor) {
    report.webhooksScanned += 1;
    webhookById.set(String(endpoint._id), endpoint);
    webhookByBot.set(String(endpoint.bot), endpoint);
    const bot = botById.get(String(endpoint.bot));
    if (!bot || !UUID_PATTERN.test(endpoint.webhookId || '')) {
      report.invalidWebhookReference += 1;
    }
    if (
      !isCurrentEncryption(endpoint.urlEncrypted)
      || !isCurrentEncryption(endpoint.signingSecretEncrypted)
      || !HASH_PATTERN.test(endpoint.signingSecretHash || '')
      || !HASH_PATTERN.test(endpoint.urlHash || '')
    ) {
      report.invalidWebhookSecrets += 1;
    }
    if (
      (endpoint.status === 'disabled' && !(endpoint.disabledAt instanceof Date))
      || (endpoint.status !== 'disabled' && endpoint.disabledAt)
      || (
        endpoint.claimToken
        && !(endpoint.leaseUntil instanceof Date)
      )
      || (
        !endpoint.claimToken
        && endpoint.leaseUntil
      )
      || !Number.isSafeInteger(endpoint.version)
      || endpoint.version < 0
    ) {
      report.invalidWebhookState += 1;
    }
    if (!uniqueKnown(endpoint.allowedUpdates, BOT_UPDATE_TYPES)) {
      report.invalidWebhookUpdateTypes += 1;
    }
    if (!(endpoint.retentionReviewAt instanceof Date)) {
      report.invalidWebhookRetention += 1;
    }
  }
  for (const bot of botById.values()) {
    const endpoint = webhookByBot.get(String(bot._id));
    if (
      (bot.updateDeliveryMode === 'webhook'
        && (!endpoint || endpoint.status === 'disabled'))
      || (bot.updateDeliveryMode === 'polling'
        && endpoint
        && ['active', 'paused'].includes(endpoint.status))
    ) {
      report.invalidBotDeliveryProjection += 1;
    }
  }

  const maximumSequenceByBot = new Map();
  const updateById = new Map();
  const updateCursor = BotUpdate.find({})
    .select('+payloadEncrypted +payloadHash +claimToken')
    .sort({ _id: 1 })
    .cursor();
  for await (const update of updateCursor) {
    report.updatesScanned += 1;
    updateById.set(String(update._id), update);
    const bot = botById.get(String(update.bot));
    if (!bot) report.invalidUpdateReference += 1;
    if (
      !UUID_PATTERN.test(update.updateId || '')
      || !Number.isSafeInteger(update.sequence)
      || update.sequence < 1
      || !BOT_UPDATE_TYPES.includes(update.type)
      || !update.sourceEventId
    ) {
      report.invalidUpdateIdentity += 1;
    }
    if (
      !isCurrentEncryption(update.payloadEncrypted)
      || !HASH_PATTERN.test(update.payloadHash || '')
    ) {
      report.invalidUpdatePayload += 1;
    }
    if (
      (update.status === 'delivering'
        && (!update.claimToken || !(update.leaseUntil instanceof Date)))
      || (update.status !== 'delivering'
        && (update.claimToken || update.leaseUntil))
      || (update.status === 'delivered'
        && !(update.deliveredAt instanceof Date))
      || (update.status === 'dead' && !(update.deadAt instanceof Date))
      || update.attempts < 0
    ) {
      report.invalidUpdateState += 1;
    }
    if (!(update.retentionReviewAt instanceof Date)) {
      report.invalidUpdateRetention += 1;
    }
    maximumSequenceByBot.set(
      String(update.bot),
      Math.max(
        maximumSequenceByBot.get(String(update.bot)) || 0,
        update.sequence
      )
    );
  }

  const counterCursor = BotUpdateSequenceCounter.find({})
    .sort({ _id: 1 })
    .cursor();
  for await (const counter of counterCursor) {
    report.countersScanned += 1;
    if (!botById.has(String(counter.bot))) {
      report.invalidCounterReference += 1;
    }
    if (
      !Number.isSafeInteger(counter.value)
      || counter.value < (maximumSequenceByBot.get(String(counter.bot)) || 0)
    ) {
      report.invalidCounterProjection += 1;
    }
  }
  for (const [botId, maximum] of maximumSequenceByBot.entries()) {
    const counter = await BotUpdateSequenceCounter.findOne({ bot: botId });
    if (!counter || counter.value < maximum) {
      report.invalidCounterProjection += 1;
    }
  }

  const logCursor = BotWebhookDeliveryLog.find({})
    .sort({ _id: 1 })
    .cursor();
  for await (const log of logCursor) {
    report.deliveryLogsScanned += 1;
    const update = updateById.get(String(log.update));
    if (
      !botById.has(String(log.bot))
      || !webhookById.has(String(log.webhook))
      || !update
      || String(update.bot) !== String(log.bot)
    ) {
      report.invalidDeliveryLogReference += 1;
    }
    if (
      !UUID_PATTERN.test(log.attemptId || '')
      || log.updateId !== update?.updateId
      || log.sequence !== update?.sequence
      || log.attemptNumber < 1
      || log.attemptNumber > update?.attempts
    ) {
      report.invalidDeliveryLogProjection += 1;
    }
    if (!(log.retentionReviewAt instanceof Date)) {
      report.invalidDeliveryLogRetention += 1;
    }
  }

  if (!execute) return report;
  if (!confirmed) {
    throw new Error(
      'Execution requires --execute --confirm-bot-update-foundation'
    );
  }
  if (
    process.env.CHAT_PHASE7_BOT_FOUNDATION_ENABLED === 'true'
    || process.env.CHAT_PHASE7_BOT_UPDATES_ENABLED === 'true'
  ) {
    throw new Error(
      'Disable CHAT_PHASE7_BOT_FOUNDATION_ENABLED and CHAT_PHASE7_BOT_UPDATES_ENABLED before migration execution'
    );
  }
  const blockers = Object.entries(report)
    .filter(([key, value]) => (
      key !== 'mode'
      && key !== 'migrated'
      && !key.startsWith('stale')
      && key !== 'dueWebhookWork'
      && Number(value) > 0
    ))
    .map(([key]) => key);
  if (blockers.length) {
    throw new Error(
      `Bot update migration blocked by: ${blockers.join(', ')}`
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
  console.error('[bot-update-migration] Failed:', error.message);
  process.exitCode = 1;
});
