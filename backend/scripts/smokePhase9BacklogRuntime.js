#!/usr/bin/env node
const assert = require('assert/strict');

process.env.CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED = 'true';
process.env.CHAT_PHASE9_BACKLOG_PROBE_ENABLED = 'true';
process.env.CHAT_OPERATIONAL_OUTBOX_BACKLOG_WARN = '10';
process.env.CHAT_OPERATIONAL_OUTBOX_OLDEST_WARN_MS = '30000';
process.env.CHAT_OPERATIONAL_PUSH_OLDEST_WARN_MS = '30000';

const {
  getChatOperationalSnapshot,
  resetChatOperationalTelemetryForTests,
} = require('../utils/chatOperationalTelemetry');
const {
  buildChatOperationalExport,
} = require('../utils/chatOperationalExporter');
const {
  evaluateChatOperationalAlerts,
} = require('../utils/chatOperationalAlertPolicy');
const {
  buildOutboxBacklogPipeline,
  sampleChatOperationalBacklog,
  sampleChatPushBacklog,
  startChatOperationalBacklogProbe,
  stopChatOperationalBacklogProbeForTests,
} = require('../services/chatOperationalBacklogService');

resetChatOperationalTelemetryForTests();
const observedAt = new Date('2026-07-28T12:00:00.000Z');
const oldestReadyAt = new Date(observedAt.getTime() - 45000);
let receivedPipeline = null;

Promise.resolve()
  .then(async () => {
    const result = await sampleChatOperationalBacklog({
      now: observedAt,
      aggregateImpl: async pipeline => {
        receivedPipeline = pipeline;
        return [{
          ready: [{ count: 12, oldestCreatedAt: oldestReadyAt }],
          processing: [{ count: 3 }],
          exhausted: [{ count: 1 }],
        }];
      },
    });
    assert.deepEqual(result, {
      status: 'sampled',
      ready: 12,
      processing: 3,
      exhausted: 1,
      oldestReadyAgeMs: 45000,
    });
    assert.deepEqual(receivedPipeline, buildOutboxBacklogPipeline({
      now: observedAt,
    }));
    assert.doesNotMatch(JSON.stringify(receivedPipeline), /payload/);

    const snapshot = getChatOperationalSnapshot();
    assert.deepEqual(
      Object.fromEntries(snapshot.gauges.map(gauge => [
        gauge.name,
        gauge.value,
      ])),
      {
        outbox_exhausted_events: 1,
        outbox_oldest_ready_age_ms: 45000,
        outbox_processing_events: 3,
        outbox_ready_events: 12,
      }
    );
    const alerts = evaluateChatOperationalAlerts(snapshot);
    assert.equal(alerts.status, 'critical');
    assert.equal(
      alerts.items.some(item => item.signal === 'outbox_ready_events'),
      true
    );
    assert.equal(
      alerts.items.some(item => item.signal === 'outbox_exhausted_events'),
      true
    );
    assert.equal(
      alerts.items.some(item => item.signal === 'outbox_oldest_ready_age_ms'),
      true
    );
    const exported = buildChatOperationalExport({ snapshot });
    assert.deepEqual(exported.gauges, snapshot.gauges);
    assert.equal(JSON.stringify(exported).includes('private'), false);
    process.env.CHAT_PHASE9_BACKLOG_PROBE_ENABLED = 'false';
    process.env.CHAT_PHASE9_PUSH_BACKLOG_PROBE_ENABLED = 'true';
    process.env.CHAT_PHASE2_PUSH_ENABLED = 'false';
    assert.equal(startChatOperationalBacklogProbe(), false);
    process.env.CHAT_PHASE2_PUSH_ENABLED = 'true';
    process.env.CHAT_PHASE9_PUSH_BACKLOG_PROBE_ENABLED = 'false';
    assert.equal(startChatOperationalBacklogProbe(), false);
    const resultPush = await sampleChatPushBacklog({
      now: observedAt,
      aggregateImpl: async pipeline => {
        assert.doesNotMatch(JSON.stringify(pipeline), /payload|token|device|user|sourceOutboxEvent/i);
        return [{ ready: [{ count: 5, oldestCreatedAt: oldestReadyAt }], processing: [{ count: 2 }], exhausted: [{ count: 1 }] }];
      },
    });
    assert.deepEqual(resultPush, { status: 'sampled', ready: 5, processing: 2, exhausted: 1, oldestReadyAgeMs: 45000 });
    const pushSnapshot = getChatOperationalSnapshot();
    assert.deepEqual(buildChatOperationalExport({ snapshot: pushSnapshot }).gauges, pushSnapshot.gauges);
    assert.deepEqual(evaluateChatOperationalAlerts(pushSnapshot).items.filter(item => item.service === 'push')
      .map(item => [item.signal, item.severity]), [['push_oldest_ready_age_ms', 'warning'], ['push_exhausted_deliveries', 'warning']]);
    await assert.rejects(() => sampleChatPushBacklog({ aggregateImpl: async () => { throw new Error('Synthetic probe failure'); } }));
    assert.deepEqual(getChatOperationalSnapshot().gauges, pushSnapshot.gauges, 'Failed samples must not report false zeros');
    stopChatOperationalBacklogProbeForTests();
    console.log('phase9 outbox and push backlog gauges, gated sampling, diagnostic alerts and privacy-safe export runtime smoke ok');
  })
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
