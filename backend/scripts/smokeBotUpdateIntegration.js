#!/usr/bin/env node
require('dotenv').config();

process.env.CHAT_PHASE7_BOT_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE7_BOT_UPDATES_ENABLED = 'true';
process.env.CHAT_BOT_TOKEN_PEPPER =
  'qa-bot-token-pepper-at-least-thirty-two-characters';
process.env.CHAT_BOT_WEBHOOK_MAX_ATTEMPTS = '2';
process.env.CHAT_BOT_WEBHOOK_WORKER_BATCH_SIZE = '10';
process.env.CHAT_BOT_WEBHOOK_WORKER_LEASE_MS = '5000';

const assert = require('assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotAuditEvent = require('../models/BotAuditEvent');
const BotTeamMember = require('../models/BotTeamMember');
const BotTokenCredential = require('../models/BotTokenCredential');
const BotUpdate = require('../models/BotUpdate');
const BotUpdateSequenceCounter = require('../models/BotUpdateSequenceCounter');
const BotWebhookDeliveryLog = require('../models/BotWebhookDeliveryLog');
const BotWebhookEndpoint = require('../models/BotWebhookEndpoint');
const User = require('../models/User');
const {
  claimEndpoint,
  processBotWebhookDeliveryBatch,
} = require('../jobs/botWebhookDeliveryWorker');
const {
  authenticateBotToken,
  createBot,
  createBotToken,
  updateBot,
} = require('../services/botFoundationService');
const {
  assertSafeBotWebhookUrl,
  buildWebhookSignature,
} = require('../services/botWebhookSecurityService');
const {
  configureBotWebhook,
  enqueueBotUpdate,
  getBotWebhook,
  listBotWebhookLogs,
  pollBotUpdates,
  requeueDeadBotUpdate,
  setBotWebhookStatus,
} = require('../services/botUpdateService');

const expectCode = async (work, code) => {
  await assert.rejects(work, error => {
    assert.equal(error?.code, code);
    return true;
  });
};
const publicResolver = async () => [{
  address: '93.184.216.34',
  family: 4,
}];
const privateResolver = async () => [{
  address: '127.0.0.1',
  family: 4,
}];

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Bot update integration is disabled in production');
  }
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const owner = {
    _id: new mongoose.Types.ObjectId(),
    username: `qa_bot_updates_${runId}`,
    fullName: 'QA Bot Updates',
    password: 'integration-only-not-a-login-secret',
    role: 'user',
    isActive: true,
    isVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  let botObjectId = null;

  try {
    await User.collection.insertOne(owner);
    const created = await createBot({
      ownerUserId: owner._id,
      username: `qu${runId}bot`,
      displayName: `Update Bot ${runId}`,
    });
    let bot = await BotAccount.findOne({ botId: created.botId });
    botObjectId = bot._id;
    await updateBot({
      botId: created.botId,
      userId: owner._id,
      expectedVersion: 0,
      allowedScopes: ['updates:read', 'webhooks:manage'],
    });
    const credential = await createBotToken({
      botId: created.botId,
      userId: owner._id,
      label: 'update polling',
      scopes: ['updates:read'],
      ttlDays: 7,
    });
    const authenticated = await authenticateBotToken({
      authorization: `Bearer ${credential.token}`,
      requiredScopes: ['updates:read'],
    });

    const first = await enqueueBotUpdate({
      botId: created.botId,
      type: 'message.created',
      sourceEventId: `source:${runId}:1`,
      payload: { message_id: 'm1', text: 'encrypted update payload' },
    });
    const replay = await enqueueBotUpdate({
      botId: created.botId,
      type: 'message.created',
      sourceEventId: `source:${runId}:1`,
      payload: { message_id: 'm1', text: 'must not replace' },
    });
    assert.equal(replay.duplicate, true);
    assert.equal(replay.update.updateId, first.update.updateId);
    const rawFirst = await BotUpdate.collection.findOne({
      _id: first.update._id,
    });
    assert.equal(rawFirst.payload, undefined);
    assert.match(rawFirst.payloadEncrypted, /^enc:v2:/);
    assert.equal(
      rawFirst.payloadEncrypted.includes('encrypted update payload'),
      false
    );
    const polled = await pollBotUpdates({
      bot: authenticated.bot,
      offset: 0,
    });
    assert.equal(polled.length, 1);
    assert.equal(polled[0].payload.text, 'encrypted update payload');
    await pollBotUpdates({
      bot: authenticated.bot,
      offset: polled[0].sequence + 1,
    });
    assert.equal(
      (await BotUpdate.findById(first.update._id)).status,
      'delivered'
    );

    await expectCode(
      () => assertSafeBotWebhookUrl('https://127.0.0.1/hook', publicResolver),
      'BOT_WEBHOOK_URL_INVALID'
    );
    await expectCode(
      () => assertSafeBotWebhookUrl(
        'https://hooks.example.test/hook',
        privateResolver
      ),
      'BOT_WEBHOOK_HOST_NOT_PUBLIC'
    );
    const configured = await configureBotWebhook({
      botId: created.botId,
      userId: owner._id,
      url: 'https://hooks.example.test/lekhon',
      allowedUpdates: ['message.created'],
      resolver: publicResolver,
    });
    assert.match(configured.signingSecret, /^whsec_/);
    assert.equal(configured.webhook.version, 0);
    const rawEndpoint = await BotWebhookEndpoint.collection.findOne({
      bot: botObjectId,
    });
    assert.equal(rawEndpoint.url, undefined);
    assert.equal(rawEndpoint.signingSecret, undefined);
    assert.match(rawEndpoint.urlEncrypted, /^enc:v2:/);
    assert.equal(rawEndpoint.urlEncrypted.includes('hooks.example.test'), false);
    assert.equal(
      rawEndpoint.signingSecretEncrypted.includes(configured.signingSecret),
      false
    );
    const visibleWebhook = await getBotWebhook({
      botId: created.botId,
      userId: owner._id,
    });
    assert.equal(visibleWebhook.url, 'https://hooks.example.test/lekhon');
    assert.equal('signingSecret' in visibleWebhook, false);

    bot = await BotAccount.findById(botObjectId);
    await expectCode(
      () => pollBotUpdates({ bot, offset: 0 }),
      'BOT_UPDATE_MODE_WEBHOOK'
    );
    const skipped = await enqueueBotUpdate({
      botId: created.botId,
      type: 'membership.changed',
      sourceEventId: `source:${runId}:filtered`,
      payload: { status: 'joined' },
    });
    assert.equal(skipped.skipped, true);
    const second = await enqueueBotUpdate({
      botId: created.botId,
      type: 'message.created',
      sourceEventId: `source:${runId}:2`,
      payload: { message_id: 'm2' },
    });
    const third = await enqueueBotUpdate({
      botId: created.botId,
      type: 'message.created',
      sourceEventId: `source:${runId}:3`,
      payload: { message_id: 'm3' },
    });
    assert.equal(third.update.sequence, second.update.sequence + 1);

    const [claimA, claimB] = await Promise.all([
      claimEndpoint(),
      claimEndpoint(),
    ]);
    assert.equal(Boolean(claimA) + Boolean(claimB), 1);
    await BotWebhookEndpoint.updateOne(
      { bot: botObjectId },
      { $set: { claimToken: '', leaseUntil: null, nextDeliveryAt: new Date() } }
    );

    const deliveries = [];
    const failFirst = async request => {
      deliveries.push(JSON.parse(request.body));
      return { statusCode: 503, durationMs: 4 };
    };
    const failedBatch = await processBotWebhookDeliveryBatch({
      deliverer: failFirst,
    });
    assert.equal(failedBatch.failed, 1);
    assert.equal(deliveries.length, 1);
    assert.equal(deliveries[0].update_id, second.update.updateId);
    assert.equal((await BotUpdate.findById(third.update._id)).status, 'pending');

    await BotUpdate.updateOne(
      { _id: second.update._id },
      { $set: { nextAttemptAt: new Date() } }
    );
    await BotWebhookEndpoint.updateOne(
      { bot: botObjectId },
      { $set: { nextDeliveryAt: new Date() } }
    );
    const succeeded = [];
    const success = async request => {
      succeeded.push(JSON.parse(request.body));
      return { statusCode: 204, durationMs: 2 };
    };
    const successBatch = await processBotWebhookDeliveryBatch({
      deliverer: success,
    });
    assert.equal(successBatch.delivered, 2);
    assert.deepEqual(
      succeeded.map(item => item.sequence),
      [second.update.sequence, third.update.sequence]
    );

    const fourth = await enqueueBotUpdate({
      botId: created.botId,
      type: 'message.created',
      sourceEventId: `source:${runId}:4`,
      payload: { message_id: 'm4' },
    });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await BotUpdate.updateOne(
        { _id: fourth.update._id },
        { $set: { nextAttemptAt: new Date() } }
      );
      await BotWebhookEndpoint.updateOne(
        { bot: botObjectId },
        { $set: { nextDeliveryAt: new Date() } }
      );
      await processBotWebhookDeliveryBatch({ deliverer: failFirst });
    }
    assert.equal((await BotUpdate.findById(fourth.update._id)).status, 'dead');
    const requeued = await requeueDeadBotUpdate({
      botId: created.botId,
      updateId: fourth.update.updateId,
      userId: owner._id,
    });
    assert.equal(requeued.status, 'retry');

    const logs = await listBotWebhookLogs({
      botId: created.botId,
      userId: owner._id,
    });
    assert.equal(logs.items.some(item => item.outcome === 'dead'), true);
    assert.equal(
      logs.items.some(item => JSON.stringify(item).includes('hooks.example.test')),
      false
    );
    const signature = buildWebhookSignature({
      body: '{"ok":true}',
      secret: configured.signingSecret,
      timestamp: '1700000000',
    });
    assert.match(signature, /^v1=[a-f0-9]{64}$/);

    const rotated = await configureBotWebhook({
      botId: created.botId,
      userId: owner._id,
      url: 'https://hooks.example.test/lekhon-v2',
      allowedUpdates: ['message.created'],
      expectedVersion: 0,
      resolver: publicResolver,
    });
    assert.notEqual(rotated.signingSecret, configured.signingSecret);
    assert.equal(rotated.webhook.version, 1);
    const disabled = await setBotWebhookStatus({
      botId: created.botId,
      userId: owner._id,
      expectedVersion: 1,
      status: 'disabled',
    });
    assert.equal(disabled.status, 'disabled');
    assert.equal(
      (await BotAccount.findById(botObjectId)).updateDeliveryMode,
      'polling'
    );

    console.log('bot encrypted ordered update, source dedupe, scoped polling, webhook SSRF refusal, one-time signing secret, atomic endpoint claim, ordered retry/dead letter/requeue, sanitized logs and mode exclusion integration smoke ok');
  } finally {
    if (botObjectId) {
      await Promise.all([
        BotWebhookDeliveryLog.deleteMany({ bot: botObjectId }),
        BotUpdate.deleteMany({ bot: botObjectId }),
        BotUpdateSequenceCounter.deleteMany({ bot: botObjectId }),
        BotWebhookEndpoint.deleteMany({ bot: botObjectId }),
        BotAuditEvent.deleteMany({ bot: botObjectId }),
        BotTokenCredential.deleteMany({ bot: botObjectId }),
        BotTeamMember.deleteMany({ bot: botObjectId }),
      ]);
      await BotAccount.deleteOne({ _id: botObjectId });
    }
    await User.deleteOne({ _id: owner._id });
    await mongoose.disconnect();
  }
};

run().catch(error => {
  console.error('[bot-update-integration] Failed:', error);
  process.exitCode = 1;
});
