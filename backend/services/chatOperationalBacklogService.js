const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const ChatPushDelivery = require('../models/ChatPushDelivery');
const { outboxStateFilters } = require('../utils/chatOutboxState');
const { pushQueueStateFilters } = require('../utils/chatPushQueueState');
const { isChatPhase2FeatureEnabled } = require('../utils/chatFeatureFlags');
const {
  classifyOperationalErrorOutcome,
  isOperationalTelemetryEnabled,
  recordChatOperation,
  setChatOperationalGauge,
} = require('../utils/chatOperationalTelemetry');
const { logWarn } = require('../utils/safeErrorLog');

const parseBoundedInteger = (value, fallback, minimum, maximum) => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, parsed));
};

const probeEnabled = () =>
  process.env.CHAT_PHASE9_BACKLOG_PROBE_ENABLED === 'true';
const pushProbeEnabled = () => process.env.CHAT_PHASE9_PUSH_BACKLOG_PROBE_ENABLED === 'true'
  && isChatPhase2FeatureEnabled('push');
const probeIntervalMs = () => parseBoundedInteger(
  process.env.CHAT_OPERATIONAL_BACKLOG_PROBE_INTERVAL_MS,
  60000,
  10000,
  3600000
);
const queryMaxTimeMs = () => parseBoundedInteger(
  process.env.CHAT_OUTBOX_QUERY_MAX_TIME_MS,
  5000,
  500,
  30000
);

let probeTimer = null;
let probeInFlight = false;

const buildBacklogPipeline = ({ ready, processing, exhausted }) => [{
    $match: { status: { $in: ['pending', 'failed', 'processing'] } },
  }, {
    $project: { _id: 0, status: 1, attempts: 1, nextAttemptAt: 1, lockedAt: 1, createdAt: 1 },
  }, {
    $facet: {
      ready: [
        { $match: ready },
        {
          $group: {
            _id: null,
            count: { $sum: 1 },
            oldestCreatedAt: { $min: '$createdAt' },
          },
        },
      ],
      processing: [
        { $match: processing },
        { $count: 'count' },
      ],
      exhausted: [
        { $match: exhausted },
        { $count: 'count' },
      ],
    },
  }];

const buildOutboxBacklogPipeline = ({ now = new Date() } = {}) => buildBacklogPipeline(outboxStateFilters(now));
const buildPushBacklogPipeline = ({ now = new Date() } = {}) => buildBacklogPipeline(pushQueueStateFilters(now));
const outboxGauges = ['outbox_ready_events', 'outbox_processing_events', 'outbox_exhausted_events', 'outbox_oldest_ready_age_ms'];
const pushGauges = ['push_ready_deliveries', 'push_processing_deliveries', 'push_exhausted_deliveries', 'push_oldest_ready_age_ms'];

const sampleBacklog = async ({
  model, buildPipeline, gaugeNames, service,
  now = new Date(),
  aggregateImpl,
}) => {
  if (!isOperationalTelemetryEnabled()) return { status: 'telemetry_disabled' };
  const startedAt = process.hrtime.bigint();
  try {
    const pipeline = buildPipeline({ now });
    const result = aggregateImpl
      ? await aggregateImpl(pipeline)
      : await model.aggregate(pipeline)
        .option({ maxTimeMS: queryMaxTimeMs() });
    const facets = result?.[0] || {};
    const ready = Number(facets.ready?.[0]?.count || 0);
    const processing = Number(facets.processing?.[0]?.count || 0);
    const exhausted = Number(facets.exhausted?.[0]?.count || 0);
    const oldestReadyAt = facets.ready?.[0]?.oldestCreatedAt
      ? new Date(facets.ready[0].oldestCreatedAt)
      : null;
    const oldestReadyAgeMs = oldestReadyAt
      && Number.isFinite(oldestReadyAt.getTime())
      ? Math.max(0, Math.round(now.getTime() - oldestReadyAt.getTime()))
      : 0;

    [ready, processing, exhausted, oldestReadyAgeMs].forEach((value, index) => {
      setChatOperationalGauge({ name: gaugeNames[index], value, observedAt: now });
    });
    recordChatOperation({
      service,
      operation: 'maintenance',
      outcome: 'success',
      durationMs: Number(process.hrtime.bigint() - startedAt) / 1e6,
    });
    return {
      status: 'sampled',
      ready,
      processing,
      exhausted,
      oldestReadyAgeMs,
    };
  } catch (error) {
    recordChatOperation({
      service,
      operation: 'maintenance',
      outcome: classifyOperationalErrorOutcome(error),
      durationMs: Number(process.hrtime.bigint() - startedAt) / 1e6,
    });
    throw error;
  }
};

const sampleChatOperationalBacklog = (options = {}) => sampleBacklog({
  ...options, model: ChatOutboxEvent, buildPipeline: buildOutboxBacklogPipeline, gaugeNames: outboxGauges, service: 'messaging',
});
const sampleChatPushBacklog = (options = {}) => sampleBacklog({
  ...options, model: ChatPushDelivery, buildPipeline: buildPushBacklogPipeline, gaugeNames: pushGauges, service: 'push',
});

const runScheduledProbe = async () => {
  if (probeInFlight) return;
  probeInFlight = true;
  try {
    if (probeEnabled()) await sampleChatOperationalBacklog().catch(error => logWarn('[chat-ops] Outbox backlog probe failed:', error));
    if (pushProbeEnabled()) await sampleChatPushBacklog().catch(error => logWarn('[chat-ops] Push backlog probe failed:', error));
  } finally {
    probeInFlight = false;
  }
};

const startChatOperationalBacklogProbe = () => {
  if ((!probeEnabled() && !pushProbeEnabled()) || !isOperationalTelemetryEnabled()) return false;
  if (probeTimer) return true;
  runScheduledProbe();
  probeTimer = setInterval(runScheduledProbe, probeIntervalMs());
  probeTimer.unref?.();
  return true;
};

const stopChatOperationalBacklogProbeForTests = () => {
  if (probeTimer) clearInterval(probeTimer);
  probeTimer = null;
  probeInFlight = false;
};

module.exports = {
  buildOutboxBacklogPipeline,
  buildPushBacklogPipeline,
  sampleChatOperationalBacklog,
  sampleChatPushBacklog,
  startChatOperationalBacklogProbe,
  stopChatOperationalBacklogProbeForTests,
};
