const crypto = require('crypto');
const mongoose = require('mongoose');
const BotAccount = require('../models/BotAccount');
const BotUpdate = require('../models/BotUpdate');
const BotUpdateSequenceCounter = require('../models/BotUpdateSequenceCounter');
const BotWebhookDeliveryLog = require('../models/BotWebhookDeliveryLog');
const BotWebhookEndpoint = require('../models/BotWebhookEndpoint');
const { decrypt, encrypt } = require('../utils/encryption');
const {
  BOT_TEAM_ROLES,
  BOT_UPDATE_TYPES,
} = require('../utils/botPlatformTypes');
const {
  assertSafeBotWebhookUrl,
} = require('./botWebhookSecurityService');
const {
  botError,
  getBotContext,
  retentionDate,
  runBotTransaction,
  writeAudit,
} = require('./botFoundationService');
const { isChatPhase7FeatureEnabled } = require('../utils/chatFeatureFlags');

const requireFeature = () => {
  if (!isChatPhase7FeatureEnabled('botUpdates')) {
    throw botError(404, 'Bot updates are not enabled', 'FEATURE_DISABLED');
  }
};
const normalizeAllowedUpdates = values => {
  const normalized = Array.isArray(values)
    ? [...new Set(values.map(value => String(value || '').trim()))].sort()
    : [...BOT_UPDATE_TYPES];
  if (
    normalized.length < 1
    || normalized.length > BOT_UPDATE_TYPES.length
    || normalized.some(value => !BOT_UPDATE_TYPES.includes(value))
  ) {
    throw botError(
      400,
      'Invalid webhook update types',
      'BOT_WEBHOOK_UPDATE_TYPES_INVALID'
    );
  }
  return normalized;
};
const normalizeExpectedVersion = value => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw botError(400, 'A non-negative expected version is required', 'INVALID_VERSION');
  }
  return parsed;
};
const normalizePayload = payload => {
  if (
    !payload
    || typeof payload !== 'object'
    || Array.isArray(payload)
  ) {
    throw botError(400, 'Bot update payload must be an object', 'BOT_UPDATE_PAYLOAD_INVALID');
  }
  let serialized;
  try {
    serialized = JSON.stringify(payload);
  } catch (error) {
    throw botError(400, 'Bot update payload is not serializable', 'BOT_UPDATE_PAYLOAD_INVALID');
  }
  const maximum = Math.max(
    1024,
    Math.min(
      1024 * 1024,
      Number(process.env.CHAT_BOT_UPDATE_MAX_BYTES) || 131072
    )
  );
  if (Buffer.byteLength(serialized) > maximum) {
    throw botError(413, 'Bot update payload is too large', 'BOT_UPDATE_PAYLOAD_TOO_LARGE');
  }
  return serialized;
};
const normalizeSourceEventId = value => {
  const sourceEventId = String(value || '').trim();
  if (
    !sourceEventId
    || sourceEventId.length > 160
    || /[\0\r\n]/.test(sourceEventId)
  ) {
    throw botError(400, 'Invalid bot source event identifier', 'BOT_SOURCE_EVENT_INVALID');
  }
  return sourceEventId;
};
const safeLimit = (value, fallback = 50, maximum = 100) => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return fallback;
  return Math.min(maximum, parsed);
};
const encodeCursor = id => Buffer.from(
  JSON.stringify({ id: String(id) }),
  'utf8'
).toString('base64url');
const decodeCursor = value => {
  if (!value) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(String(value), 'base64url').toString('utf8')
    );
    if (!mongoose.isValidObjectId(parsed?.id)) throw new Error('bad cursor');
    return new mongoose.Types.ObjectId(parsed.id);
  } catch (error) {
    throw botError(400, 'Invalid webhook log cursor', 'INVALID_CURSOR');
  }
};
const generateSigningSecret = () => (
  `whsec_${crypto.randomBytes(32).toString('base64url')}`
);
const serializeWebhook = (endpoint, url = null) => ({
  webhookId: endpoint.webhookId,
  url,
  hostname: endpoint.hostname,
  allowedUpdates: [...endpoint.allowedUpdates],
  status: endpoint.status,
  version: endpoint.version,
  consecutiveFailures: endpoint.consecutiveFailures,
  lastSuccessAt: endpoint.lastSuccessAt,
  lastFailureAt: endpoint.lastFailureAt,
  lastErrorCode: endpoint.lastErrorCode || null,
  createdAt: endpoint.createdAt,
  updatedAt: endpoint.updatedAt,
});
const serializeUpdate = update => ({
  api_version: update.apiVersion,
  update_id: update.updateId,
  sequence: update.sequence,
  type: update.type,
  created_at: update.createdAt,
  payload: JSON.parse(decrypt(update.payloadEncrypted)),
});

const configureBotWebhook = async ({
  botId,
  userId,
  url,
  allowedUpdates,
  expectedVersion = null,
  resolver,
}) => {
  requireFeature();
  const parsedUrl = await assertSafeBotWebhookUrl(url, resolver);
  const normalizedUpdates = normalizeAllowedUpdates(allowedUpdates);
  const signingSecret = generateSigningSecret();
  const encryptedUrl = encrypt(parsedUrl.href);
  const encryptedSecret = encrypt(signingSecret);
  const secretHash = crypto
    .createHash('sha256')
    .update(signingSecret, 'utf8')
    .digest('hex');
  const urlHash = crypto
    .createHmac(
      'sha256',
      String(process.env.CHAT_BOT_TOKEN_PEPPER || '')
    )
    .update(parsedUrl.href, 'utf8')
    .digest('hex');
  return runBotTransaction(async session => {
    const { bot } = await getBotContext({
      botId,
      userId,
      allowedRoles: ['owner', 'administrator'],
      session,
    });
    if (bot.status !== 'active') {
      throw botError(409, 'Bot must be active to configure a webhook', 'BOT_NOT_ACTIVE');
    }
    const existing = await BotWebhookEndpoint.findOne({
      bot: bot._id,
    })
      .select('+urlEncrypted +signingSecretEncrypted +signingSecretHash')
      .session(session);
    let endpoint;
    let action;
    if (!existing) {
      if (expectedVersion !== null) {
        throw botError(409, 'Webhook does not exist', 'BOT_WEBHOOK_VERSION_CONFLICT');
      }
      [endpoint] = await BotWebhookEndpoint.create([{
        webhookId: crypto.randomUUID(),
        bot: bot._id,
        urlEncrypted: encryptedUrl,
        urlHash,
        hostname: parsedUrl.hostname,
        signingSecretEncrypted: encryptedSecret,
        signingSecretHash: secretHash,
        allowedUpdates: normalizedUpdates,
        status: 'active',
        retentionReviewAt: retentionDate(),
      }], { session });
      action = 'webhook_configured';
    } else {
      if (expectedVersion === null) {
        throw botError(
          409,
          'Expected webhook version is required',
          'BOT_WEBHOOK_VERSION_CONFLICT'
        );
      }
      const version = normalizeExpectedVersion(expectedVersion);
      endpoint = await BotWebhookEndpoint.findOneAndUpdate(
        { _id: existing._id, version },
        {
          $set: {
            urlEncrypted: encryptedUrl,
            urlHash,
            hostname: parsedUrl.hostname,
            signingSecretEncrypted: encryptedSecret,
            signingSecretHash: secretHash,
            allowedUpdates: normalizedUpdates,
            status: 'active',
            disabledAt: null,
            nextDeliveryAt: new Date(),
            consecutiveFailures: 0,
            lastErrorCode: '',
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session }
      );
      if (!endpoint) {
        throw botError(409, 'Webhook version changed', 'BOT_WEBHOOK_VERSION_CONFLICT');
      }
      action = 'webhook_rotated';
    }
    await BotAccount.updateOne(
      { _id: bot._id },
      { $set: { updateDeliveryMode: 'webhook' }, $inc: { version: 1 } },
      { session }
    );
    await writeAudit({
      bot: bot._id,
      action,
      actorUser: userId,
      previousState: existing
        ? `${existing.status}:v${existing.version}`
        : 'none',
      nextState: `active:v${endpoint.version}`,
      session,
    });
    return {
      webhook: serializeWebhook(endpoint, parsedUrl.href),
      signingSecret,
    };
  });
};

const getBotWebhook = async ({ botId, userId }) => {
  requireFeature();
  const { bot } = await getBotContext({
    botId,
    userId,
    allowedRoles: BOT_TEAM_ROLES,
  });
  const endpoint = await BotWebhookEndpoint.findOne({
    bot: bot._id,
  }).select('+urlEncrypted');
  if (!endpoint) return null;
  return serializeWebhook(endpoint, decrypt(endpoint.urlEncrypted));
};

const setBotWebhookStatus = async ({
  botId,
  userId,
  expectedVersion,
  status,
}) => {
  requireFeature();
  if (!['active', 'paused', 'disabled'].includes(status)) {
    throw botError(400, 'Invalid webhook status', 'BOT_WEBHOOK_STATUS_INVALID');
  }
  const version = normalizeExpectedVersion(expectedVersion);
  return runBotTransaction(async session => {
    const { bot } = await getBotContext({
      botId,
      userId,
      allowedRoles: ['owner', 'administrator'],
      session,
    });
    const endpoint = await BotWebhookEndpoint.findOneAndUpdate(
      { bot: bot._id, version },
      {
        $set: {
          status,
          disabledAt: status === 'disabled' ? new Date() : null,
          nextDeliveryAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    ).select('+urlEncrypted');
    if (!endpoint) {
      throw botError(409, 'Webhook version changed', 'BOT_WEBHOOK_VERSION_CONFLICT');
    }
    if (status === 'disabled') {
      await BotAccount.updateOne(
        { _id: bot._id },
        { $set: { updateDeliveryMode: 'polling' }, $inc: { version: 1 } },
        { session }
      );
    } else if (status === 'active') {
      await BotAccount.updateOne(
        { _id: bot._id },
        { $set: { updateDeliveryMode: 'webhook' }, $inc: { version: 1 } },
        { session }
      );
    }
    const action = status === 'active'
      ? 'webhook_resumed'
      : (status === 'paused' ? 'webhook_paused' : 'webhook_disabled');
    await writeAudit({
      bot: bot._id,
      action,
      actorUser: userId,
      previousState: `v${version}`,
      nextState: `${status}:v${endpoint.version}`,
      session,
    });
    return serializeWebhook(endpoint, decrypt(endpoint.urlEncrypted));
  });
};

const enqueueBotUpdate = async ({
  botId,
  type,
  sourceEventId,
  sourceConversation = null,
  payload,
}) => {
  requireFeature();
  if (!BOT_UPDATE_TYPES.includes(type)) {
    throw botError(400, 'Invalid bot update type', 'BOT_UPDATE_TYPE_INVALID');
  }
  const normalizedSourceId = normalizeSourceEventId(sourceEventId);
  const serialized = normalizePayload(payload);
  const enqueueInTransaction = async session => {
    const bot = await BotAccount.findOne({
      botId: String(botId || '').trim().toLowerCase(),
      status: 'active',
    }).session(session);
    if (!bot) throw botError(404, 'Active bot not found', 'BOT_NOT_FOUND');
    return enqueueBotUpdateInTransaction({
      bot,
      type,
      sourceEventId: normalizedSourceId,
      sourceConversation,
      serializedPayload: serialized,
      session,
    });
  };
  const create = async () => runBotTransaction(enqueueInTransaction);
  try {
    return await create();
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const bot = await BotAccount.findOne({
      botId: String(botId || '').trim().toLowerCase(),
    }).select('_id');
    const existing = bot && await BotUpdate.findOne({
      bot: bot._id,
      sourceEventId: normalizedSourceId,
    });
    if (existing) return { update: existing, duplicate: true };
    throw error;
  }
};

const enqueueBotUpdateInTransaction = async ({
  bot,
  type,
  sourceEventId,
  sourceConversation = null,
  payload,
  serializedPayload = null,
  session,
}) => {
  requireFeature();
  if (!session) {
    throw botError(
      500,
      'Bot update transaction session is required',
      'BOT_UPDATE_SESSION_REQUIRED'
    );
  }
  if (!BOT_UPDATE_TYPES.includes(type)) {
    throw botError(400, 'Invalid bot update type', 'BOT_UPDATE_TYPE_INVALID');
  }
  const normalizedSourceId = normalizeSourceEventId(sourceEventId);
  const serialized = serializedPayload === null
    ? normalizePayload(payload)
    : serializedPayload;
  const botDocument = bot?._id
    ? bot
    : await BotAccount.findOne({
      _id: bot,
      status: 'active',
    }).session(session);
  if (!botDocument || botDocument.status !== 'active') {
    throw botError(404, 'Active bot not found', 'BOT_NOT_FOUND');
  }
    const existing = await BotUpdate.findOne({
      bot: botDocument._id,
      sourceEventId: normalizedSourceId,
    }).session(session);
    if (existing) return { update: existing, duplicate: true };
    if (botDocument.updateDeliveryMode === 'webhook') {
      const endpoint = await BotWebhookEndpoint.findOne({
        bot: botDocument._id,
        status: { $in: ['active', 'paused'] },
      }).session(session);
      if (!endpoint || !endpoint.allowedUpdates.includes(type)) {
        return { update: null, skipped: true };
      }
    }
    const counter = await BotUpdateSequenceCounter.findOneAndUpdate(
      { bot: botDocument._id },
      { $inc: { value: 1 }, $setOnInsert: { bot: botDocument._id } },
      { returnDocument: 'after', upsert: true, session, setDefaultsOnInsert: true }
    );
    const [update] = await BotUpdate.create([{
      updateId: crypto.randomUUID(),
      bot: botDocument._id,
      sequence: counter.value,
      type,
      sourceEventId: normalizedSourceId,
      sourceConversation,
      payloadEncrypted: encrypt(serialized),
      payloadHash: crypto.createHash('sha256').update(serialized).digest('hex'),
      retentionReviewAt: retentionDate(),
    }], { session });
    if (botDocument.updateDeliveryMode === 'webhook') {
      await BotWebhookEndpoint.updateOne(
        { bot: botDocument._id, status: 'active' },
        { $min: { nextDeliveryAt: new Date() } },
        { session }
      );
    }
    return { update, duplicate: false };
};

const pollBotUpdates = async ({
  bot,
  offset = 0,
  limit,
}) => {
  requireFeature();
  if (bot.updateDeliveryMode !== 'polling') {
    throw botError(
      409,
      'Disable the webhook before polling updates',
      'BOT_UPDATE_MODE_WEBHOOK'
    );
  }
  const normalizedOffset = Number(offset || 0);
  if (!Number.isSafeInteger(normalizedOffset) || normalizedOffset < 0) {
    throw botError(400, 'Invalid update offset', 'BOT_UPDATE_OFFSET_INVALID');
  }
  if (normalizedOffset > 0) {
    await BotUpdate.updateMany(
      {
        bot: bot._id,
        sequence: { $lt: normalizedOffset },
        status: { $in: ['pending', 'retry'] },
      },
      {
        $set: {
          status: 'delivered',
          deliveredAt: new Date(),
          claimToken: '',
          leaseUntil: null,
          lastErrorCode: '',
        },
      }
    );
  }
  const rows = await BotUpdate.find({
    bot: bot._id,
    sequence: { $gte: normalizedOffset || 1 },
    status: { $in: ['pending', 'retry'] },
  })
    .select('+payloadEncrypted')
    .sort({ sequence: 1 })
    .limit(safeLimit(limit));
  return rows.map(serializeUpdate);
};

const listBotWebhookLogs = async ({
  botId,
  userId,
  cursor,
  limit,
}) => {
  requireFeature();
  const { bot } = await getBotContext({
    botId,
    userId,
    allowedRoles: BOT_TEAM_ROLES,
  });
  const cursorId = decodeCursor(cursor);
  const pageLimit = safeLimit(limit);
  const rows = await BotWebhookDeliveryLog.find({
    bot: bot._id,
    ...(cursorId ? { _id: { $lt: cursorId } } : {}),
  })
    .sort({ _id: -1 })
    .limit(pageLimit + 1);
  const hasMore = rows.length > pageLimit;
  const items = rows.slice(0, pageLimit);
  return {
    items: items.map(row => ({
      attemptId: row.attemptId,
      updateId: row.updateId,
      sequence: row.sequence,
      attemptNumber: row.attemptNumber,
      outcome: row.outcome,
      httpStatus: row.httpStatus || null,
      durationMs: row.durationMs,
      errorCode: row.errorCode || null,
      createdAt: row.createdAt,
    })),
    nextCursor: hasMore ? encodeCursor(items[items.length - 1]._id) : null,
  };
};

const requeueDeadBotUpdate = async ({
  botId,
  updateId,
  userId,
}) => {
  requireFeature();
  return runBotTransaction(async session => {
    const { bot } = await getBotContext({
      botId,
      userId,
      allowedRoles: ['owner', 'administrator'],
      session,
    });
    const update = await BotUpdate.findOneAndUpdate(
      { bot: bot._id, updateId, status: 'dead' },
      {
        $set: {
          status: 'retry',
          nextAttemptAt: new Date(),
          claimToken: '',
          leaseUntil: null,
          deadAt: null,
          lastErrorCode: '',
        },
      },
      { returnDocument: 'after', session }
    );
    if (!update) throw botError(404, 'Dead update not found', 'BOT_UPDATE_NOT_DEAD');
    await BotWebhookEndpoint.updateOne(
      { bot: bot._id, status: 'active' },
      { $set: { nextDeliveryAt: new Date() } },
      { session }
    );
    await writeAudit({
      bot: bot._id,
      action: 'update_requeued',
      actorUser: userId,
      previousState: 'dead',
      nextState: 'retry',
      session,
    });
    return {
      updateId: update.updateId,
      sequence: update.sequence,
      status: update.status,
    };
  });
};

module.exports = {
  configureBotWebhook,
  getBotWebhook,
  setBotWebhookStatus,
  enqueueBotUpdate,
  enqueueBotUpdateInTransaction,
  pollBotUpdates,
  listBotWebhookLogs,
  requeueDeadBotUpdate,
  serializeUpdate,
};
