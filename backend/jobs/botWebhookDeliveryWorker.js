const crypto = require('crypto');
const BotAccount = require('../models/BotAccount');
const BotUpdate = require('../models/BotUpdate');
const BotWebhookDeliveryLog = require('../models/BotWebhookDeliveryLog');
const BotWebhookEndpoint = require('../models/BotWebhookEndpoint');
const { decrypt } = require('../utils/encryption');
const { formatErrorForLog, logError, logWarn } = require('../utils/safeErrorLog');
const { isChatPhase7FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  deliverSignedBotWebhook,
} = require('../services/botWebhookSecurityService');
const {
  retentionDate,
  runBotTransaction,
  writeAudit,
} = require('../services/botFoundationService');
const { serializeUpdate } = require('../services/botUpdateService');
const {
  classifyOperationalErrorOutcome,
  recordChatOperation,
} = require('../utils/chatOperationalTelemetry');

let workerTimer = null;
let workerRunning = false;

const setting = (name, fallback, minimum, maximum) => {
  const parsed = Number(process.env[name]);
  if (!Number.isSafeInteger(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, parsed));
};
const workerIntervalMs = () => setting(
  'CHAT_BOT_WEBHOOK_WORKER_INTERVAL_MS',
  1000,
  250,
  60000
);
const leaseMs = () => Math.max(
  setting(
    'CHAT_BOT_WEBHOOK_WORKER_LEASE_MS',
    30000,
    5000,
    300000
  ),
  setting(
    'CHAT_BOT_WEBHOOK_TIMEOUT_MS',
    8000,
    1000,
    30000
  ) + 5000
);
const batchSize = () => setting(
  'CHAT_BOT_WEBHOOK_WORKER_BATCH_SIZE',
  25,
  1,
  100
);
const maxAttempts = () => setting(
  'CHAT_BOT_WEBHOOK_MAX_ATTEMPTS',
  10,
  1,
  50
);
const retryDelayMs = attempt => Math.min(
  60 * 60 * 1000,
  1000 * (2 ** Math.min(Math.max(1, attempt), 12))
);
const safeErrorCode = error => String(
  error?.code || error?.name || 'BOT_WEBHOOK_DELIVERY_FAILED'
).slice(0, 100);

const claimEndpoint = async () => {
  const now = new Date();
  const claimToken = crypto.randomUUID();
  return BotWebhookEndpoint.findOneAndUpdate(
    {
      status: 'active',
      nextDeliveryAt: { $lte: now },
      $or: [
        { leaseUntil: null },
        { leaseUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        claimToken,
        leaseUntil: new Date(now.getTime() + leaseMs()),
      },
    },
    { returnDocument: 'after', sort: { nextDeliveryAt: 1, _id: 1 } }
  ).select(
    '+claimToken +urlEncrypted +signingSecretEncrypted +signingSecretHash'
  );
};
const releaseEmptyEndpoint = async (endpoint, nextDeliveryAt) => (
  BotWebhookEndpoint.updateOne(
    { _id: endpoint._id, claimToken: endpoint.claimToken },
    {
      $set: {
        claimToken: '',
        leaseUntil: null,
        nextDeliveryAt,
      },
    }
  )
);
const findAndClaimHeadUpdate = async endpoint => {
  const now = new Date();
  const head = await BotUpdate.findOne({
    bot: endpoint.bot,
    $or: [
      { status: { $in: ['pending', 'retry'] } },
      { status: 'delivering', leaseUntil: { $lte: now } },
    ],
  })
    .select('+payloadEncrypted +payloadHash +claimToken')
    .sort({ sequence: 1, _id: 1 });
  if (!head) {
    await releaseEmptyEndpoint(
      endpoint,
      new Date(Date.now() + workerIntervalMs())
    );
    return null;
  }
  if (head.nextAttemptAt > now) {
    await releaseEmptyEndpoint(endpoint, head.nextAttemptAt);
    return null;
  }
  const updateClaim = crypto.randomUUID();
  const claimed = await BotUpdate.findOneAndUpdate(
    {
      _id: head._id,
      $or: [
        { status: { $in: ['pending', 'retry'] } },
        { status: 'delivering', leaseUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        status: 'delivering',
        claimToken: updateClaim,
        leaseUntil: new Date(now.getTime() + leaseMs()),
      },
      $inc: { attempts: 1 },
    },
    { returnDocument: 'after' }
  ).select('+payloadEncrypted +payloadHash +claimToken');
  if (!claimed) {
    await releaseEmptyEndpoint(endpoint, new Date());
    return null;
  }
  return claimed;
};
const createDeliveryLog = async ({
  endpoint,
  update,
  outcome,
  httpStatus = 0,
  durationMs = 0,
  errorCode = '',
  session,
}) => {
  await BotWebhookDeliveryLog.create([{
    attemptId: crypto.randomUUID(),
    bot: update.bot,
    webhook: endpoint._id,
    update: update._id,
    updateId: update.updateId,
    sequence: update.sequence,
    attemptNumber: update.attempts,
    outcome,
    httpStatus,
    durationMs: Math.max(0, Math.min(300000, Number(durationMs) || 0)),
    errorCode,
    retentionReviewAt: retentionDate(),
  }], { session });
};
const completeDelivery = async ({
  endpoint,
  update,
  delivery,
}) => runBotTransaction(async session => {
  const claimed = await BotUpdate.findOne({
    _id: update._id,
    status: 'delivering',
    claimToken: update.claimToken,
  }).session(session);
  if (!claimed) {
    throw Object.assign(new Error('Bot update delivery claim was lost'), {
      code: 'BOT_UPDATE_CLAIM_LOST',
    });
  }
  claimed.status = 'delivered';
  claimed.deliveredAt = new Date();
  claimed.claimToken = '';
  claimed.leaseUntil = null;
  claimed.lastErrorCode = '';
  await claimed.save({ session });
  await createDeliveryLog({
    endpoint,
    update: claimed,
    outcome: 'delivered',
    httpStatus: delivery.statusCode,
    durationMs: delivery.durationMs,
    session,
  });
  const released = await BotWebhookEndpoint.updateOne(
    { _id: endpoint._id, claimToken: endpoint.claimToken },
    {
      $set: {
        claimToken: '',
        leaseUntil: null,
        nextDeliveryAt: new Date(),
        consecutiveFailures: 0,
        lastSuccessAt: new Date(),
        lastErrorCode: '',
      },
    },
    { session }
  );
  if (released.modifiedCount !== 1) {
    throw Object.assign(new Error('Bot webhook endpoint claim was lost'), {
      code: 'BOT_WEBHOOK_CLAIM_LOST',
    });
  }
});
const failDelivery = async ({
  endpoint,
  update,
  errorCode,
  httpStatus = 0,
  durationMs = 0,
}) => runBotTransaction(async session => {
  const claimed = await BotUpdate.findOne({
    _id: update._id,
    status: 'delivering',
    claimToken: update.claimToken,
  }).session(session);
  if (!claimed) {
    throw Object.assign(new Error('Bot update delivery claim was lost'), {
      code: 'BOT_UPDATE_CLAIM_LOST',
    });
  }
  const dead = claimed.attempts >= maxAttempts();
  const nextAttemptAt = dead
    ? claimed.nextAttemptAt
    : new Date(Date.now() + retryDelayMs(claimed.attempts));
  claimed.status = dead ? 'dead' : 'retry';
  claimed.deadAt = dead ? new Date() : null;
  claimed.nextAttemptAt = nextAttemptAt;
  claimed.claimToken = '';
  claimed.leaseUntil = null;
  claimed.lastErrorCode = errorCode;
  await claimed.save({ session });
  await createDeliveryLog({
    endpoint,
    update: claimed,
    outcome: dead ? 'dead' : 'retry',
    httpStatus,
    durationMs,
    errorCode,
    session,
  });
  const released = await BotWebhookEndpoint.updateOne(
    { _id: endpoint._id, claimToken: endpoint.claimToken },
    {
      $set: {
        claimToken: '',
        leaseUntil: null,
        nextDeliveryAt: dead ? new Date() : nextAttemptAt,
        lastFailureAt: new Date(),
        lastErrorCode: errorCode,
      },
      $inc: { consecutiveFailures: 1 },
    },
    { session }
  );
  if (released.modifiedCount !== 1) {
    throw Object.assign(new Error('Bot webhook endpoint claim was lost'), {
      code: 'BOT_WEBHOOK_CLAIM_LOST',
    });
  }
  if (dead) {
    await writeAudit({
      bot: claimed.bot,
      action: 'update_dead_lettered',
      previousState: 'delivering',
      nextState: 'dead',
      session,
    });
  }
  return { dead };
});

const processClaimedEndpoint = async ({
  endpoint,
  deliverer = deliverSignedBotWebhook,
}) => {
  const bot = await BotAccount.findOne({
    _id: endpoint.bot,
    status: 'active',
    updateDeliveryMode: 'webhook',
  });
  if (!bot) {
    await releaseEmptyEndpoint(
      endpoint,
      new Date(Date.now() + workerIntervalMs())
    );
    return { skipped: true };
  }
  const update = await findAndClaimHeadUpdate(endpoint);
  if (!update) return { skipped: true };
  const deliveryStartedAt = process.hrtime.bigint();
  const recordDelivery = outcome => recordChatOperation({
    service: 'bots',
    operation: 'bot_update_delivery',
    outcome,
    durationMs: Number(process.hrtime.bigint() - deliveryStartedAt) / 1e6,
  });
  const body = JSON.stringify(serializeUpdate(update));
  let delivery;
  try {
    delivery = await deliverer({
      url: decrypt(endpoint.urlEncrypted),
      secret: decrypt(endpoint.signingSecretEncrypted),
      webhookId: endpoint.webhookId,
      updateId: update.updateId,
      body,
    });
  } catch (error) {
    const result = await failDelivery({
      endpoint,
      update,
      errorCode: safeErrorCode(error),
    });
    recordDelivery(classifyOperationalErrorOutcome(error));
    return { delivered: false, ...result };
  }
  if (delivery.statusCode < 200 || delivery.statusCode >= 300) {
    const errorCode = `BOT_WEBHOOK_HTTP_${delivery.statusCode || 0}`;
    const result = await failDelivery({
      endpoint,
      update,
      errorCode,
      httpStatus: delivery.statusCode,
      durationMs: delivery.durationMs,
    });
    recordDelivery(
      delivery.statusCode === 429
        ? 'rate_limited'
        : (delivery.statusCode >= 500 ? 'server_error' : 'client_error')
    );
    return { delivered: false, ...result };
  }
  try {
    await completeDelivery({ endpoint, update, delivery });
  } catch (error) {
    recordDelivery(classifyOperationalErrorOutcome(error));
    throw error;
  }
  recordDelivery('success');
  return { delivered: true, dead: false };
};

const processBotWebhookDeliveryBatch = async ({
  deliverer = deliverSignedBotWebhook,
} = {}) => {
  if (workerRunning) {
    return { skipped: true, processed: 0, delivered: 0, failed: 0, dead: 0 };
  }
  workerRunning = true;
  let processed = 0;
  let delivered = 0;
  let failed = 0;
  let dead = 0;
  try {
    for (let index = 0; index < batchSize(); index += 1) {
      const endpoint = await claimEndpoint();
      if (!endpoint) break;
      try {
        const result = await processClaimedEndpoint({ endpoint, deliverer });
        if (result.skipped) continue;
        processed += 1;
        if (result.delivered) delivered += 1;
        else failed += 1;
        if (result.dead) dead += 1;
      } catch (error) {
        failed += 1;
        await releaseEmptyEndpoint(
          endpoint,
          new Date(Date.now() + retryDelayMs(1))
        ).catch(releaseError => (
          logError('[bot-webhook] Failed to release endpoint:', releaseError)
        ));
        logError(
          `[bot-webhook] Delivery failed (${formatErrorForLog(error)}):`,
          error
        );
      }
    }
    return { skipped: false, processed, delivered, failed, dead };
  } finally {
    workerRunning = false;
  }
};

const startBotWebhookDeliveryWorker = () => {
  if (
    workerTimer
    || !isChatPhase7FeatureEnabled('botUpdates')
  ) {
    return workerTimer;
  }
  processBotWebhookDeliveryBatch().catch(error => (
    logWarn('[bot-webhook] Startup batch failed:', error)
  ));
  workerTimer = setInterval(() => {
    processBotWebhookDeliveryBatch().catch(error => (
      logWarn('[bot-webhook] Scheduled batch failed:', error)
    ));
  }, workerIntervalMs());
  workerTimer.unref?.();
  return workerTimer;
};

const stopBotWebhookDeliveryWorker = () => {
  if (workerTimer) clearInterval(workerTimer);
  workerTimer = null;
};

module.exports = {
  claimEndpoint,
  findAndClaimHeadUpdate,
  processClaimedEndpoint,
  processBotWebhookDeliveryBatch,
  startBotWebhookDeliveryWorker,
  stopBotWebhookDeliveryWorker,
};
