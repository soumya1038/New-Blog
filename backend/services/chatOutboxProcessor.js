const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const ChatSequenceCounter = require('../models/ChatSequenceCounter');
const SyncEvent = require('../models/SyncEvent');
const { outboxStateFilters } = require('../utils/chatOutboxState');
const { runTransactionWithRetry, syncTransactionOptions } = require('../utils/chatTransaction');
const { formatErrorForLog, logError, logWarn } = require('../utils/safeErrorLog');
const { enqueuePushDeliveries, enqueueSmallPersonalPushBatch } = require('./chatPushService');
const { loadEventTopicScope } = require('./chatTopicVisibilityService');
const {
  broadcastToActiveConversationMembers,
  filterPersonalTopicHints,
} = require('./groupRealtimeFanoutService');
const {
  instrumentChatOperation,
  recordChatOperation,
} = require('../utils/chatOperationalTelemetry');
const {
  emitChatSyncAvailability,
} = require('./chatRealtimeReceiptService');

const OUTBOX_BATCH_LIMIT = Math.max(1, Math.min(100, Math.floor(Number(process.env.CHAT_OUTBOX_BATCH_LIMIT)) || 25));
const OUTBOX_INTERVAL_MS = Math.max(1000, Number(process.env.CHAT_OUTBOX_INTERVAL_MS) || 3000);
const OUTBOX_QUERY_MAX_TIME_MS = Math.max(500, Number(process.env.CHAT_OUTBOX_QUERY_MAX_TIME_MS) || 5000);
const SMALL_BATCH_LIMIT = 8;
const BUSY_DRAIN_DELAY_MS = 50;
const SYNC_CURSOR_KEY = 'account-sync-global';

let processorTimer = null;
let continuationTimer = null;
let processorRunning = false;

const uniqueIds = values => [...new Set((values || []).map(value => String(value || '')).filter(Boolean))];

const allocateSyncCursors = async (count, session) => {
  const counter = await ChatSequenceCounter.findOneAndUpdate(
    { key: SYNC_CURSOR_KEY },
    { $inc: { value: count }, $setOnInsert: { key: SYNC_CURSOR_KEY } },
    { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true, session }
  ).maxTimeMS(OUTBOX_QUERY_MAX_TIME_MS);
  if (!Number.isSafeInteger(counter.value) || counter.value < count) {
    throw new Error('Invalid global sync cursor range');
  }
  return counter.value - count + 1;
};

const claimNextOutboxEvent = async (now = new Date(), eventIds = null) => {
  return ChatOutboxEvent.findOneAndUpdate(
    { ...outboxStateFilters(now).ready, ...(eventIds === null ? {} : { _id: { $in: eventIds } }) },
    { $set: { status: 'processing', lockedAt: now }, $inc: { attempts: 1 } },
    { returnDocument: 'after', sort: { createdAt: 1, _id: 1 } }
  ).select('+payload').maxTimeMS(OUTBOX_QUERY_MAX_TIME_MS);
};

const expireFinalClaims = async (now, eventIds) => {
  const filter = outboxStateFilters(now).expiredFinalClaim;
  const candidates = await ChatOutboxEvent.find({ ...filter, ...(eventIds === null ? {} : { _id: { $in: eventIds } }) }).select('_id')
    .limit(OUTBOX_BATCH_LIMIT).lean().maxTimeMS(OUTBOX_QUERY_MAX_TIME_MS);
  if (!candidates.length) return;
  await ChatOutboxEvent.updateMany(
    { ...filter, _id: { $in: candidates.map(row => row._id) } },
    { $set: { status: 'failed', lockedAt: null, lastErrorCode: 'OUTBOX_LEASE_EXPIRED' } }
  ).maxTimeMS(OUTBOX_QUERY_MAX_TIME_MS);
};

const getAudienceUserIds = event => {
  const payload = event.payload || {};
  return uniqueIds([
    payload.senderId,
    ...(Array.isArray(payload.receiverIds) ? payload.receiverIds : []),
    ...(Array.isArray(payload.memberIds) ? payload.memberIds : []),
    ...(Array.isArray(payload.audienceUserIds) ? payload.audienceUserIds : []),
  ]);
};

const claimSmallPersonalBatch = (clock, eventIds, limit) => runTransactionWithRetry(async session => {
  const now = clock();
  const ready = { ...outboxStateFilters(now).ready, ...(eventIds === null ? {} : { _id: { $in: eventIds } }) };
  const candidates = await ChatOutboxEvent.find(ready).select('+payload').sort({ createdAt: 1, _id: 1 })
    .limit(limit).session(session).lean().maxTimeMS(OUTBOX_QUERY_MAX_TIME_MS);
  if (!candidates.length) return [];
  const batch = [];
  for (const event of candidates) {
    if (event.audienceType !== 'explicit' || event.eventType !== 'message.created') break;
    if (event.payload?.topicKey) break;
    const audience = getAudienceUserIds(event);
    if (!audience.length || audience.length > 2) break;
    batch.push({ ...event, audience, status: 'processing', lockedAt: now, attempts: event.attempts + 1 });
  }
  if (batch.length < 2) return null;
  const claimed = await ChatOutboxEvent.updateMany(
    { ...ready, _id: { $in: batch.map(event => event._id) } },
    { $set: { status: 'processing', lockedAt: now }, $inc: { attempts: 1 } }, { session }
  ).maxTimeMS(OUTBOX_QUERY_MAX_TIME_MS);
  if (claimed.modifiedCount !== batch.length) throw new Error('Outbox batch claim changed');
  return batch;
}, syncTransactionOptions);

const claimFilter = event => ({
  _id: event._id,
  status: 'processing',
  lockedAt: event.lockedAt,
  attempts: event.attempts,
});

const publishedState = (extra = {}) => ({
  ...extra, status: 'published', publishedAt: new Date(), lockedAt: null, lastErrorCode: '',
});

const markPublished = async (event, session, extra = {}) => {
  const published = await ChatOutboxEvent.updateOne(
    claimFilter(event),
    { $set: publishedState(extra) },
    { session }
  ).maxTimeMS(OUTBOX_QUERY_MAX_TIME_MS);
  if (published.modifiedCount !== 1) {
    throw new Error('Outbox publish claim was lost');
  }
};

const outboxPublication = { service: 'messaging', operation: 'outbox_delivery' };
const warnSyncHintFailure = () => {
  console.warn('[chat-outbox] Sync hint failed after durable publication; recover through replay');
};

const commitSharedReplay = instrumentChatOperation(outboxPublication, async event => {
  if (!event.conversation) throw new Error('Shared conversation event has no conversation');
  await enqueuePushDeliveries(event);
  return runTransactionWithRetry(async session => {
    const nextCursor = await allocateSyncCursors(1, session);
    await markPublished(event, session, { syncCursor: nextCursor });
    return nextCursor;
  }, syncTransactionOptions);
});

const publishSharedConversationEvent = async (event, io) => {
  const cursor = await commitSharedReplay(event);
  if (io) {
    try {
      const scope = await loadEventTopicScope(event, OUTBOX_QUERY_MAX_TIME_MS);
      if (scope) await broadcastToActiveConversationMembers({
        io, conversationId: event.conversation, eventName: 'chat:sync:available', payload: { cursor },
        conversationSequence: event.conversationSequence, ...scope,
      });
    } catch { warnSyncHintFailure(); }
  }
  return 1;
};

const dispatchPersonalSyncEvents = async (io, syncEvents) => {
  for (const { userId, cursor } of syncEvents) {
    emitChatSyncAvailability({
      operator: io.to(`user:${userId}`),
      payload: { cursor },
    });
  }
  return syncEvents.length;
};

const dispatchPersonalSyncEventsWithTelemetry = instrumentChatOperation(
  { service: 'sockets', operation: 'socket_dispatch' },
  dispatchPersonalSyncEvents
);

const makeReplayRow = (event, user, cursor) => ({
  sourceOutboxEvent: event._id, cursor, user, conversation: event.conversation || null,
  eventType: event.eventType, entityId: event.aggregateId, entityVersion: Number(event.payload?.version || 0),
  payload: event.payload,
});

const commitPersonalReplay = instrumentChatOperation(outboxPublication, async event => {
  const audience = getAudienceUserIds(event);
  if (!audience.length) throw new Error('Outbox event has no audience');
  await enqueuePushDeliveries(event);
  return runTransactionWithRetry(async session => {
    const existing = await SyncEvent.find({ sourceOutboxEvent: event._id, user: { $in: audience } })
      .select('user cursor').lean().session(session).maxTimeMS(OUTBOX_QUERY_MAX_TIME_MS);
    const cursors = new Map(existing.map(row => [String(row.user), row.cursor]));
    const missing = audience.filter(userId => !cursors.has(userId));
    if (missing.length) {
      const firstCursor = await allocateSyncCursors(missing.length, session);
      const rows = missing.map((userId, index) => {
        const cursor = firstCursor + index;
        cursors.set(userId, cursor);
        return makeReplayRow(event, userId, cursor);
      });
      await SyncEvent.insertMany(rows, { session, ordered: true });
    }
    await markPublished(event, session);
    return audience.map(userId => ({ userId, cursor: cursors.get(userId) }));
  }, syncTransactionOptions);
});

const publishSmallPersonalBatch = async (events, io) => {
  const startedAt = performance.now();
  await enqueueSmallPersonalPushBatch(events);
  const syncEvents = await runTransactionWithRetry(async session => {
    const existing = await SyncEvent.find({ $or: events.map(event => ({
      sourceOutboxEvent: event._id, user: { $in: event.audience },
    })) }).select('sourceOutboxEvent user cursor').lean().session(session).maxTimeMS(OUTBOX_QUERY_MAX_TIME_MS);
    const cursors = new Map(existing.map(row => [`${row.sourceOutboxEvent}:${row.user}`, row.cursor]));
    const pairs = events.flatMap(event => event.audience.map(userId => ({ event, userId, key: `${event._id}:${userId}` })));
    const missing = pairs.filter(pair => !cursors.has(pair.key));
    if (missing.length) {
      const firstCursor = await allocateSyncCursors(missing.length, session);
      await SyncEvent.insertMany(missing.map(({ event, userId, key }, i) => {
        const cursor = firstCursor + i;
        cursors.set(key, cursor);
        return makeReplayRow(event, userId, cursor);
      }), { session, ordered: true });
    }
    const published = await ChatOutboxEvent.updateMany(
      { $or: events.map(claimFilter) }, { $set: publishedState() }, { session }
    ).maxTimeMS(OUTBOX_QUERY_MAX_TIME_MS);
    if (published.modifiedCount !== events.length) throw new Error('Outbox batch publish claim was lost');
    return pairs.map(({ userId, key }) => ({ userId, cursor: cursors.get(key) }));
  }, syncTransactionOptions);
  const durationMs = performance.now() - startedAt;
  events.forEach(() => recordChatOperation({ ...outboxPublication, outcome: 'success', durationMs }));
  if (io) await dispatchPersonalSyncEventsWithTelemetry(io, syncEvents).catch(warnSyncHintFailure);
  return syncEvents.length;
};

const publishClaimedEvent = async (event, io) => {
  if (event.audienceType === 'active_conversation_members') {
    return publishSharedConversationEvent(event, io);
  }
  const syncEvents = await commitPersonalReplay(event);
  if (io) {
    try {
      const scope = await loadEventTopicScope(event, OUTBOX_QUERY_MAX_TIME_MS);
      if (scope) {
        const available = scope.topicId ? await filterPersonalTopicHints({ conversationId: event.conversation, ...scope, syncEvents }) : syncEvents;
        await dispatchPersonalSyncEventsWithTelemetry(io, available);
      }
    } catch { warnSyncHintFailure(); }
  }
  return syncEvents.length;
};

const failClaimedEvent = async (event, error) => {
  const retryDelayMs = Math.min(5 * 60 * 1000, 1000 * (2 ** Math.min(event.attempts, 8)));
  await ChatOutboxEvent.updateOne(
    claimFilter(event),
    { $set: {
      status: 'failed', lockedAt: null,
      nextAttemptAt: new Date(Date.now() + retryDelayMs),
      lastErrorCode: String(error?.code || error?.name || 'PROCESSING_ERROR').slice(0, 100),
    } }
  ).maxTimeMS(OUTBOX_QUERY_MAX_TIME_MS);
};

const processChatOutboxBatch = async (io = null, clock = () => new Date(), { eventIds = null } = {}) => {
  if (processorRunning || eventIds?.length === 0) return { skipped: true, processed: 0, failed: 0, syncEvents: 0 };
  processorRunning = true;
  let processed = 0;
  let failed = 0;
  let syncEvents = 0;
  try {
    await expireFinalClaims(clock(), eventIds).catch(error => logWarn('[chat-outbox] Could not finalize expired claims:', error));
    for (let index = 0; index < OUTBOX_BATCH_LIMIT;) {
      const batchLimit = Math.min(OUTBOX_BATCH_LIMIT - index, SMALL_BATCH_LIMIT);
      let batch = process.env.CHAT_OUTBOX_SMALL_BATCH_ENABLED === 'true' && batchLimit > 1
        ? await claimSmallPersonalBatch(clock, eventIds, batchLimit) : null;
      if (!batch) {
        const event = await claimNextOutboxEvent(clock(), eventIds);
        if (!event) break;
        batch = [event];
      }
      if (!batch.length) break;
      index += batch.length;
      for (const event of batch) {
        const createdAtMs = new Date(event.createdAt).getTime();
        const claimedAtMs = new Date(event.lockedAt).getTime();
        if (Number.isFinite(createdAtMs) && Number.isFinite(claimedAtMs)) {
          recordChatOperation({
            service: 'messaging',
            operation: 'outbox_queue_age',
            outcome: 'success',
            durationMs: Math.max(0, claimedAtMs - createdAtMs),
          });
        }
      }
      if (batch.length > 1) {
        try {
          syncEvents += await publishSmallPersonalBatch(batch, io);
          processed += batch.length;
          continue;
        } catch {
          console.warn('[chat-outbox] Batch publish did not complete; checking events individually');
        }
      }
      for (const event of batch) {
        try {
          syncEvents += await publishClaimedEvent(event, io);
          processed += 1;
        } catch (error) {
          failed += 1;
          await failClaimedEvent(event, error).catch(failError => logError('[chat-outbox] Failed to release event:', failError));
          logError(`[chat-outbox] Event failed (${formatErrorForLog(error)}):`, error);
        }
      }
    }
    return { skipped: false, processed, failed, syncEvents };
  } finally {
    processorRunning = false;
  }
};

const startChatOutboxProcessor = io => {
  if (processorTimer || process.env.CHAT_OUTBOX_ENABLED === 'false') return processorTimer;
  const run = async label => {
    if (processorTimer !== timer || continuationTimer) return;
    try {
      const { processed } = await processChatOutboxBatch(io);
      if (processorTimer === timer && processed === OUTBOX_BATCH_LIMIT
        && process.env.CHAT_OUTBOX_DRAIN_WHEN_BUSY_ENABLED === 'true') {
        continuationTimer = setTimeout(() => {
          continuationTimer = null;
          void run('Scheduled');
        }, BUSY_DRAIN_DELAY_MS);
        continuationTimer.unref?.();
      }
    } catch (error) {
      logWarn(`[chat-outbox] ${label} batch failed:`, error);
    }
  };
  const timer = setInterval(() => { void run('Scheduled'); }, OUTBOX_INTERVAL_MS);
  processorTimer = timer;
  timer.unref?.();
  void run('Startup');
  return timer;
};

const stopChatOutboxProcessor = () => {
  if (processorTimer) clearInterval(processorTimer);
  if (continuationTimer) clearTimeout(continuationTimer);
  processorTimer = null;
  continuationTimer = null;
};

module.exports = {
  claimNextOutboxEvent, getAudienceUserIds, processChatOutboxBatch,
  dispatchPersonalSyncEvents, dispatchPersonalSyncEventsWithTelemetry,
  publishClaimedEvent, publishSharedConversationEvent,
  startChatOutboxProcessor,
  stopChatOutboxProcessor,
};
