const DeviceSession = require('../models/DeviceSession');
const { hashDeviceId } = require('../utils/deviceIdentity');
const {
  isOperationalTelemetryEnabled,
  recordChatOperation,
} = require('../utils/chatOperationalTelemetry');

const parseMaxRunMs = () => {
  const parsed = Number(process.env.CHAT_SYNC_EVIDENCE_MAX_RUN_MS);
  if (!Number.isSafeInteger(parsed)) return 300000;
  return Math.max(10000, Math.min(3600000, parsed));
};

const isSyncCompletionEvidenceEnabled = () =>
  process.env.CHAT_PHASE9_SYNC_COMPLETION_EVIDENCE_ENABLED === 'true';

const completionOperationFor = eventCount => (
  Number(eventCount) <= 1000
    ? 'sync_catchup_complete_up_to_1000'
    : 'sync_catchup_complete_over_1000'
);

const safeDeviceHash = deviceId => {
  try {
    return hashDeviceId(deviceId);
  } catch (error) {
    return null;
  }
};

const queryResult = query => (
  query && typeof query.select === 'function'
    ? query.select(
      '+syncCatchupStartedAt +syncCatchupEventCount'
    )
    : query
);

const recordStaleRun = ({ run, now }) => {
  const startedAt = run?.syncCatchupStartedAt
    ? new Date(run.syncCatchupStartedAt)
    : null;
  if (!startedAt || !Number.isFinite(startedAt.getTime())) return;
  recordChatOperation({
    service: 'messaging',
    operation: completionOperationFor(run.syncCatchupEventCount),
    outcome: 'timeout',
    durationMs: Math.max(0, now.getTime() - startedAt.getTime()),
  });
};

const trackSyncCatchupPage = async ({
  userId,
  deviceId,
  cursor,
  eventCount,
  hasMore,
  nextCursor,
  now = new Date(),
  deviceModel = DeviceSession,
} = {}) => {
  if (
    !isSyncCompletionEvidenceEnabled()
    || !isOperationalTelemetryEnabled()
  ) {
    return { status: 'disabled' };
  }
  const deviceIdHash = safeDeviceHash(deviceId);
  if (!deviceIdHash) return { status: 'device_unavailable' };
  const safeEventCount = Math.max(
    0,
    Math.min(100000, Number(eventCount) || 0)
  );
  if (
    safeEventCount === 0
    && !hasMore
    && Number(cursor) === Number(nextCursor)
  ) {
    return { status: 'empty' };
  }
  const staleBefore = new Date(now.getTime() - parseMaxRunMs());
  const baseFilter = {
    user: userId,
    deviceIdHash,
    revokedAt: null,
  };
  const staleRun = await queryResult(deviceModel.findOneAndUpdate(
    {
      ...baseFilter,
      $or: [
        { syncCatchupStartedAt: null },
        { syncCatchupStartedAt: { $exists: false } },
        { syncCatchupStartedAt: { $lte: staleBefore } },
      ],
    },
    {
      $set: {
        syncCatchupStartedAt: now,
        syncCatchupNextCursor: cursor,
        syncCatchupEventCount: 0,
        syncCatchupTerminalCursor: null,
        lastActiveAt: now,
      },
    },
    { returnDocument: 'before' }
  ));
  recordStaleRun({ run: staleRun, now });

  const progress = await queryResult(deviceModel.findOneAndUpdate(
    {
      ...baseFilter,
      syncCatchupStartedAt: { $gt: staleBefore },
      syncCatchupNextCursor: cursor,
      syncCatchupTerminalCursor: null,
    },
    {
      $inc: { syncCatchupEventCount: safeEventCount },
      $set: {
        syncCatchupNextCursor: nextCursor,
        syncCatchupTerminalCursor: hasMore ? null : nextCursor,
        lastActiveAt: now,
      },
    },
    { returnDocument: 'after' }
  ));
  return progress
    ? {
      status: 'tracked',
      terminal: !hasMore,
      eventCount: Number(progress.syncCatchupEventCount || 0),
    }
    : { status: 'observation_unavailable' };
};

const completeSyncCatchup = async ({
  userId,
  deviceId,
  cursor,
  catchupComplete,
  now = new Date(),
  deviceModel = DeviceSession,
} = {}) => {
  if (
    !catchupComplete
    || !isSyncCompletionEvidenceEnabled()
    || !isOperationalTelemetryEnabled()
  ) {
    return { status: 'not_completed' };
  }
  const deviceIdHash = safeDeviceHash(deviceId);
  if (!deviceIdHash) return { status: 'device_unavailable' };
  const completedRun = await queryResult(deviceModel.findOneAndUpdate(
    {
      user: userId,
      deviceIdHash,
      revokedAt: null,
      syncCatchupStartedAt: { $type: 'date' },
      syncCatchupTerminalCursor: cursor,
    },
    {
      $set: {
        syncCatchupStartedAt: null,
        syncCatchupNextCursor: null,
        syncCatchupEventCount: 0,
        syncCatchupTerminalCursor: null,
        lastActiveAt: now,
      },
    },
    { returnDocument: 'before' }
  ));
  if (!completedRun?.syncCatchupStartedAt) {
    return { status: 'observation_unavailable' };
  }
  const durationMs = Math.max(
    0,
    now.getTime() - new Date(completedRun.syncCatchupStartedAt).getTime()
  );
  if (durationMs >= parseMaxRunMs()) {
    recordStaleRun({ run: completedRun, now });
    return { status: 'expired' };
  }
  const eventCount = Number(completedRun.syncCatchupEventCount || 0);
  recordChatOperation({
    service: 'messaging',
    operation: completionOperationFor(eventCount),
    outcome: 'success',
    durationMs,
  });
  return {
    status: 'completed',
    eventCount,
    durationMs,
  };
};

module.exports = {
  completeSyncCatchup,
  completionOperationFor,
  isSyncCompletionEvidenceEnabled,
  trackSyncCatchupPage,
};
