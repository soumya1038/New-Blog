const SyncEvent = require('../models/SyncEvent');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const DeviceSession = require('../models/DeviceSession');
const ReadCursor = require('../models/ReadCursor');
const ConversationMember = require('../models/ConversationMember');
const Conversation = require('../models/Conversation');
const mongoose = require('mongoose');
const { hashDeviceId } = require('../utils/deviceIdentity');
const { runTransactionWithRetry, syncTransactionOptions } = require('../utils/chatTransaction');
const { logError, logWarn } = require('../utils/safeErrorLog');
const { loadVisibleReplayPage } = require('../services/chatTopicVisibilityService');
const {
  classifyHttpOutcome,
  instrumentChatOperation,
} = require('../utils/chatOperationalTelemetry');
const {
  completeSyncCatchup,
  trackSyncCatchupPage,
} = require('../services/chatSyncEvidenceService');

const SYNC_DEFAULT_LIMIT = Math.max(1, Number(process.env.CHAT_SYNC_DEFAULT_LIMIT) || 100);
const SYNC_MAX_LIMIT = Math.max(1, Number(process.env.CHAT_SYNC_MAX_LIMIT) || 500);
const SYNC_QUERY_MAX_TIME_MS = Math.max(500, Number(process.env.CHAT_SYNC_QUERY_MAX_TIME_MS) || 5000);
const DEVICE_PROJECTION = '_id platform displayName syncCursor lastActiveAt createdAt';
const deviceUnavailable = res => res.status(403).json({
  message: 'Chat device unavailable',
  code: 'CHAT_DEVICE_UNAVAILABLE',
});

const parseNonNegativeCursor = value => {
  if (value === undefined || value === '') return 0;
  const cursor = Number(value);
  return Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : null;
};
const parseLimit = value => {
  const limit = Number.parseInt(value, 10);
  return Math.min(SYNC_MAX_LIMIT, Number.isFinite(limit) && limit > 0 ? limit : SYNC_DEFAULT_LIMIT);
};
const loadActiveMemberships = (userId, session = null) => ConversationMember.find({
  user: userId,
  status: 'active',
})
  .select('conversation role historyStartSequence')
  .session(session)
  .lean()
  .maxTimeMS(SYNC_QUERY_MAX_TIME_MS);
const sharedVisibilityClauses = memberships => memberships.map(membership => ({
  conversation: membership.conversation,
  conversationSequence: {
    $gte: Math.max(1, Number(membership.historyStartSequence) || 1),
  },
}));
const serializeSyncEvent = event => ({
  cursor: event.cursor,
  conversationId: event.conversation || null,
  type: event.eventType,
  entityId: event.entityId || null,
  entityVersion: event.entityVersion || 0,
  payload: event.payload || {},
  createdAt: event.createdAt,
});
const serializeSharedEvent = event => ({
  cursor: event.syncCursor,
  conversationId: event.conversation || null,
  type: event.eventType,
  entityId: event.aggregateId || null,
  entityVersion: Number(event.payload?.version || 0),
  payload: event.payload || {},
  createdAt: event.createdAt,
});

const getChatSync = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const cursor = parseNonNegativeCursor(req.query.cursor);
    if (cursor === null) return res.status(400).json({ message: 'Invalid sync cursor' });
    const limit = parseLimit(req.query.limit);
    const deviceId = req.get('X-Chat-Device-ID');
    const deviceIdHash = hashDeviceId(deviceId);
    // Both feeds must see the same committed prefix before the device advances.
    const result = await runTransactionWithRetry(async session => {
      const activeDevice = await DeviceSession.exists({ user: req.user._id, deviceIdHash, revokedAt: null })
        .session(session).maxTimeMS(SYNC_QUERY_MAX_TIME_MS);
      if (!activeDevice) return null;
      const memberships = await loadActiveMemberships(req.user._id, session);
      const visibilityClauses = sharedVisibilityClauses(memberships);
      const pageOptions = { memberships, limit, session, maxTimeMs: SYNC_QUERY_MAX_TIME_MS };
      const personalEvents = await loadVisibleReplayPage({ ...pageOptions, model: SyncEvent,
        filter: { user: req.user._id, cursor: { $gt: cursor } }, cursorField: 'cursor', entityField: 'entityId', versionField: 'entityVersion',
      });
      const sharedEvents = visibilityClauses.length
        ? await loadVisibleReplayPage({ ...pageOptions, model: ChatOutboxEvent, cursorField: 'syncCursor', entityField: 'aggregateId',
          filter: {
            audienceType: 'active_conversation_members',
            status: 'published',
            // The numeric predicate makes the shared replay partial index eligible.
            syncCursor: { $type: 'number', $gt: cursor },
            $or: visibilityClauses,
          },
        })
        : [];
      return { personalEvents, sharedEvents };
    }, syncTransactionOptions);
    if (!result) return deviceUnavailable(res);
    const { personalEvents, sharedEvents } = result;
    const merged = [
      ...personalEvents.map(serializeSyncEvent),
      ...sharedEvents.map(serializeSharedEvent),
    ].sort((left, right) => left.cursor - right.cursor);
    const hasMore = merged.length > limit;
    const page = hasMore ? merged.slice(0, limit) : merged;
    const nextCursor = page.length ? page[page.length - 1].cursor : cursor;
    await trackSyncCatchupPage({
      userId: req.user._id,
      deviceId,
      cursor,
      eventCount: page.length,
      hasMore,
      nextCursor,
    }).catch(error => {
      logWarn('[chat-sync] Completion evidence page tracking failed:', error);
    });
    return res.json({
      events: page,
      pagination: { cursor, nextCursor, limit, hasMore },
    });
  } catch (error) {
    if (error.statusCode === 400) return res.status(400).json({ message: error.message });
    logError('[chat-sync] Failed to load sync events:', error);
    return res.status(500).json({ message: 'Failed to synchronize chat updates' });
  }
};

exports.getChatSync = instrumentChatOperation(
  {
    service: 'messaging',
    operation: 'sync_catchup',
    requestIdFromArgs: req => req?.operationalContext?.requestId,
    outcomeFromResult: (_result, _req, res) =>
      classifyHttpOutcome(res?.statusCode),
  },
  getChatSync
);

exports.parseNonNegativeCursor = parseNonNegativeCursor;

const getDeviceId = req => req.body?.deviceId || req.get('X-Chat-Device-ID');
const allowedPlatforms = new Set(['web', 'android', 'ios', 'desktop', 'unknown']);

exports.registerChatDevice = async (req, res) => {
  try {
    const deviceIdHash = hashDeviceId(getDeviceId(req));
    const requestedPlatform = String(req.body?.platform || 'unknown').toLowerCase();
    const platform = allowedPlatforms.has(requestedPlatform) ? requestedPlatform : 'unknown';
    const displayName = String(req.body?.displayName || '').trim().slice(0, 120);
    const identity = { user: req.user._id, deviceIdHash };
    const now = new Date();
    const metadata = { platform, displayName, lastActiveAt: now };
    const existing = await DeviceSession.findOneAndUpdate(
      { ...identity, revokedAt: null }, { $set: metadata }, { returnDocument: 'after' }
    ).select(DEVICE_PROJECTION).lean().maxTimeMS(SYNC_QUERY_MAX_TIME_MS);
    if (existing) return res.json({ device: existing });

    // An upsert may create an identity, never reset an existing tombstone.
    const registered = await DeviceSession.findOneAndUpdate(
      identity,
      { $setOnInsert: { ...identity, ...metadata, createdAt: now, updatedAt: now } },
      { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true, timestamps: false }
    ).select(`${DEVICE_PROJECTION} revokedAt`).lean().maxTimeMS(SYNC_QUERY_MAX_TIME_MS)
      .catch(error => {
        if (error.code !== 11000) throw error;
        return DeviceSession.findOne(identity).select(`${DEVICE_PROJECTION} revokedAt`).lean().maxTimeMS(SYNC_QUERY_MAX_TIME_MS);
      });
    if (!registered || registered.revokedAt != null) return deviceUnavailable(res);
    const { revokedAt, ...device } = registered;
    return res.json({ device });
  } catch (error) {
    if (error.statusCode === 400) return res.status(400).json({ message: error.message });
    logError('[chat-sync] Failed to register device:', error);
    return res.status(500).json({ message: 'Failed to register chat device' });
  }
};

exports.acknowledgeSyncCursor = async (req, res) => {
  try {
    const cursor = parseNonNegativeCursor(req.body?.cursor);
    if (cursor === null) return res.status(400).json({ message: 'Invalid sync cursor' });
    const deviceIdHash = hashDeviceId(getDeviceId(req));
    const activeDevice = { user: req.user._id, deviceIdHash, revokedAt: null };
    if (!(await DeviceSession.exists(activeDevice).maxTimeMS(SYNC_QUERY_MAX_TIME_MS))) return deviceUnavailable(res);
    let cursorExists = cursor === 0 || Boolean(await SyncEvent.exists({
      user: req.user._id,
      cursor,
    }).maxTimeMS(SYNC_QUERY_MAX_TIME_MS));
    if (!cursorExists) {
      const memberships = await loadActiveMemberships(req.user._id);
      const visibilityClauses = sharedVisibilityClauses(memberships);
      cursorExists = visibilityClauses.length > 0 && Boolean(
        await ChatOutboxEvent.exists({
          audienceType: 'active_conversation_members',
          status: 'published',
          syncCursor: { $type: 'number', $eq: cursor },
          $or: visibilityClauses,
        }).maxTimeMS(SYNC_QUERY_MAX_TIME_MS)
      );
    }
    if (!cursorExists) return res.status(409).json({ message: 'Sync cursor is not available for this account' });
    const device = await DeviceSession.findOneAndUpdate(
      activeDevice,
      { $max: { syncCursor: cursor }, $set: { lastActiveAt: new Date() } },
      { returnDocument: 'after' }
    ).select('syncCursor lastActiveAt').maxTimeMS(SYNC_QUERY_MAX_TIME_MS);
    if (!device) return deviceUnavailable(res);
    await completeSyncCatchup({
      userId: req.user._id,
      deviceId: getDeviceId(req),
      cursor,
      catchupComplete: req.body?.catchupComplete === true,
    }).catch(error => {
      logWarn('[chat-sync] Completion evidence finalization failed:', error);
    });
    return res.json({ cursor: device.syncCursor });
  } catch (error) {
    if (error.statusCode === 400) return res.status(400).json({ message: error.message });
    logError('[chat-sync] Failed to acknowledge cursor:', error);
    return res.status(500).json({ message: 'Failed to acknowledge sync cursor' });
  }
};

exports.updateConversationReadCursor = async (req, res) => {
  try {
    const { conversationId } = req.body || {};
    const sequence = parseNonNegativeCursor(req.body?.sequence);
    if (!mongoose.isValidObjectId(conversationId) || sequence === null) {
      return res.status(400).json({ message: 'Invalid conversation read cursor' });
    }
    const membership = await ConversationMember.findOne({
      conversation: conversationId, user: req.user._id, status: 'active',
    }).select('historyStartSequence').lean().maxTimeMS(SYNC_QUERY_MAX_TIME_MS);
    if (!membership) return res.status(403).json({ message: 'Not a member of this conversation' });
    const conversation = await Conversation.findById(conversationId)
      .select('lastSequence status')
      .lean()
      .maxTimeMS(SYNC_QUERY_MAX_TIME_MS);
    if (!conversation || conversation.status !== 'active') {
      return res.status(409).json({ message: 'Conversation is not active' });
    }
    if (sequence > Number(conversation.lastSequence || 0)) {
      return res.status(409).json({ message: 'Read cursor is ahead of conversation history' });
    }
    const cursor = await ReadCursor.findOneAndUpdate(
      { conversation: conversationId, user: req.user._id, topicKey: '' },
      {
        $setOnInsert: { conversation: conversationId, user: req.user._id, topicKey: '' },
        $max: { deliveredSequence: sequence, readSequence: sequence },
      },
      { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true }
    ).select('conversation deliveredSequence readSequence updatedAt');
    return res.json({ cursor });
  } catch (error) {
    logError('[chat-sync] Failed to update read cursor:', error);
    return res.status(500).json({ message: 'Failed to update conversation read cursor' });
  }
};
