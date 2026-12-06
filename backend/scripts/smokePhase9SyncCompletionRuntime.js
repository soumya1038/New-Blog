#!/usr/bin/env node
const assert = require('assert/strict');

process.env.CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED = 'true';
process.env.CHAT_PHASE9_SYNC_COMPLETION_EVIDENCE_ENABLED = 'true';
process.env.CHAT_SYNC_EVIDENCE_MAX_RUN_MS = '300000';
process.env.JWT_SECRET = 'phase9-sync-test-secret-'.padEnd(48, 'x');

const {
  getChatOperationalSnapshot,
  resetChatOperationalTelemetryForTests,
} = require('../utils/chatOperationalTelemetry');
const {
  completeSyncCatchup,
  trackSyncCatchupPage,
} = require('../services/chatSyncEvidenceService');

const clone = value => value ? { ...value } : value;
const state = {
  user: 'account-private',
  deviceIdHash: null,
  revokedAt: null,
  syncCatchupStartedAt: null,
  syncCatchupNextCursor: null,
  syncCatchupEventCount: 0,
  syncCatchupTerminalCursor: null,
  lastActiveAt: null,
};
const query = value => ({
  select() {
    return Promise.resolve(clone(value));
  },
});
const fakeDeviceModel = {
  findOneAndUpdate(filter, update, options) {
    if (state.deviceIdHash && state.deviceIdHash !== filter.deviceIdHash) {
      return query(null);
    }
    state.deviceIdHash ||= filter.deviceIdHash;
    const before = clone(state);

    if (filter.$or) {
      const staleBoundary = filter.$or.find(item => (
        item.syncCatchupStartedAt?.$lte
      ))?.syncCatchupStartedAt.$lte;
      const canStart = !state.syncCatchupStartedAt
        || state.syncCatchupStartedAt <= staleBoundary;
      if (!canStart) return query(null);
    } else if (filter.syncCatchupStartedAt?.$gt) {
      if (
        !state.syncCatchupStartedAt
        || state.syncCatchupStartedAt <= filter.syncCatchupStartedAt.$gt
        || state.syncCatchupNextCursor !== filter.syncCatchupNextCursor
        || state.syncCatchupTerminalCursor !== filter.syncCatchupTerminalCursor
      ) {
        return query(null);
      }
    } else if (filter.syncCatchupStartedAt?.$type === 'date') {
      if (
        !state.syncCatchupStartedAt
        || state.syncCatchupTerminalCursor !== filter.syncCatchupTerminalCursor
      ) {
        return query(null);
      }
    }

    Object.assign(state, update.$set || {});
    if (update.$inc?.syncCatchupEventCount) {
      state.syncCatchupEventCount += update.$inc.syncCatchupEventCount;
    }
    return query(options?.new ? state : before);
  },
};

resetChatOperationalTelemetryForTests();
const startedAt = new Date('2026-07-28T12:00:00.000Z');

Promise.resolve()
  .then(async () => {
    assert.equal(
      (await trackSyncCatchupPage({
        userId: state.user,
        deviceId: 'device-private',
        cursor: 0,
        eventCount: 500,
        hasMore: true,
        nextCursor: 500,
        now: startedAt,
        deviceModel: fakeDeviceModel,
      })).status,
      'tracked'
    );
    assert.equal((await trackSyncCatchupPage({
      userId: state.user,
      deviceId: 'device-private',
      cursor: 0,
      eventCount: 500,
      hasMore: true,
      nextCursor: 500,
      now: startedAt,
      deviceModel: fakeDeviceModel,
    })).status, 'observation_unavailable');
    assert.equal(
      (await trackSyncCatchupPage({
        userId: state.user,
        deviceId: 'device-private',
        cursor: 500,
        eventCount: 500,
        hasMore: false,
        nextCursor: 1000,
        now: new Date(startedAt.getTime() + 1500),
        deviceModel: fakeDeviceModel,
      })).terminal,
      true
    );
    const completed = await completeSyncCatchup({
      userId: state.user,
      deviceId: 'device-private',
      cursor: 1000,
      catchupComplete: true,
      now: new Date(startedAt.getTime() + 2500),
      deviceModel: fakeDeviceModel,
    });
    assert.deepEqual(completed, {
      status: 'completed',
      eventCount: 1000,
      durationMs: 2500,
    });
    assert.equal(
      (await completeSyncCatchup({
        userId: state.user,
        deviceId: 'device-private',
        cursor: 1000,
        catchupComplete: true,
        now: new Date(startedAt.getTime() + 2600),
        deviceModel: fakeDeviceModel,
      })).status,
      'observation_unavailable'
    );

    const snapshot = getChatOperationalSnapshot();
    const completion = snapshot.records.find(record => (
      record.operation === 'sync_catchup_complete_up_to_1000'
    ));
    assert.equal(completion.total, 1);
    assert.equal(completion.outcomes.success, 1);
    assert.equal(completion.latency_ms.p95, 2500);
    const serialized = JSON.stringify(snapshot);
    assert.doesNotMatch(serialized, /account-private|device-private/);
    await trackSyncCatchupPage({
      userId: state.user,
      deviceId: 'device-private',
      cursor: 1000,
      eventCount: 1,
      hasMore: false,
      nextCursor: 1001,
      now: new Date(startedAt.getTime() + 3000),
      deviceModel: fakeDeviceModel,
    });
    assert.equal((await completeSyncCatchup({
      userId: state.user,
      deviceId: 'device-private',
      cursor: 1001,
      catchupComplete: true,
      now: new Date(startedAt.getTime() + 303000),
      deviceModel: fakeDeviceModel,
    })).status, 'expired');
    const expired = getChatOperationalSnapshot().records.find(record => (
      record.operation === 'sync_catchup_complete_up_to_1000'
    ));
    assert.equal(expired.outcomes.success, 1);
    assert.equal(expired.outcomes.timeout, 1);
    console.log('phase9 server-timed device-scoped 1,000-event catch-up completion, terminal cursor match, replay refusal and identifier-free metric runtime smoke ok');
  })
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
