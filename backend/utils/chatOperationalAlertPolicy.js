const DEFAULT_MINIMUM_SAMPLES = 50;

const JOURNEY_LATENCY_TARGETS_MS = Object.freeze({
  message_acceptance: 500,
  outbox_delivery: 1000,
  sync_catchup: 5000,
  sync_catchup_complete_up_to_1000: 5000,
  history_first_page: 1500,
  channel_history_first_page: 1500,
  topic_history_first_page: 1500,
  bot_history_first_page: 1500,
  push_handoff: 5000,
  call_setup: 5000,
  group_call_join: 8000,
  search_query: 2000,
  media_processing: 30000,
  bot_update_delivery: 5000,
  moderation_review: 5000,
});

const parseMinimumSamples = value => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) return DEFAULT_MINIMUM_SAMPLES;
  return Math.max(10, Math.min(10000, parsed));
};

const getMinimumSamples = () => parseMinimumSamples(
  process.env.CHAT_OPERATIONAL_ALERT_MIN_SAMPLES
);

const parsePositiveThreshold = (value, fallback) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
};

const failureCountFor = record => (
  Number(record?.outcomes?.server_error || 0)
  + Number(record?.outcomes?.timeout || 0)
  + Number(record?.outcomes?.unavailable || 0)
);

const diagnosticAlert = ({
  record,
  severity,
  signal,
  observed,
  threshold,
}) => ({
  id: `chat:${record.service}:${record.operation}:${signal}`,
  severity,
  service: record.service,
  operation: record.operation,
  signal,
  observed,
  threshold,
  runbook: 'phase-9-operations-and-launch',
});

const evaluateChatOperationalAlerts = snapshot => {
  const minimumSamples = getMinimumSamples();
  const items = [];

  if (!snapshot?.enabled) {
    return {
      status: 'disabled',
      items,
      minimum_samples: minimumSamples,
      evidence_scope: 'single_process_bounded_diagnostic',
      production_paging_evidence: false,
      delivery_configured: false,
    };
  }

  for (const record of snapshot.records || []) {
    if (Number(record.total || 0) < minimumSamples) continue;

    const failures = failureCountFor(record);
    const eligible = Number(record.outcomes?.success || 0) + failures;
    const failurePercent = eligible
      ? Number(((failures / eligible) * 100).toFixed(3))
      : 0;
    if (failurePercent >= 2.5) {
      items.push(diagnosticAlert({
        record,
        severity: failurePercent >= 10 ? 'critical' : 'warning',
        signal: 'eligible_failure_percent',
        observed: failurePercent,
        threshold: 2.5,
      }));
    }

    const latencyTarget = JOURNEY_LATENCY_TARGETS_MS[record.operation];
    const p95 = Number(record.latency_ms?.p95 || 0);
    if (latencyTarget && p95 > latencyTarget) {
      items.push(diagnosticAlert({
        record,
        severity: p95 > latencyTarget * 2 ? 'critical' : 'warning',
        signal: 'sampled_p95_ms',
        observed: p95,
        threshold: latencyTarget,
      }));
    }
  }

  const gauges = new Map(
    (snapshot.gauges || []).map(gauge => [gauge.name, gauge])
  );
  const backlogWarning = parsePositiveThreshold(
    process.env.CHAT_OPERATIONAL_OUTBOX_BACKLOG_WARN,
    100
  );
  const oldestWarningMs = parsePositiveThreshold(
    process.env.CHAT_OPERATIONAL_OUTBOX_OLDEST_WARN_MS,
    60000
  );
  const ready = Number(gauges.get('outbox_ready_events')?.value || 0);
  const exhausted = Number(
    gauges.get('outbox_exhausted_events')?.value || 0
  );
  const oldestReadyAgeMs = Number(
    gauges.get('outbox_oldest_ready_age_ms')?.value || 0
  );
  if (ready >= backlogWarning) {
    items.push({
      id: 'chat:messaging:outbox_ready_events:gauge',
      severity: ready >= backlogWarning * 5 ? 'critical' : 'warning',
      service: 'messaging',
      operation: 'outbox_delivery',
      signal: 'outbox_ready_events',
      observed: ready,
      threshold: backlogWarning,
      runbook: 'phase-9-operations-and-launch',
    });
  }
  if (oldestReadyAgeMs >= oldestWarningMs) {
    items.push({
      id: 'chat:messaging:outbox_oldest_ready_age_ms:gauge',
      severity: oldestReadyAgeMs >= oldestWarningMs * 5
        ? 'critical'
        : 'warning',
      service: 'messaging',
      operation: 'outbox_delivery',
      signal: 'outbox_oldest_ready_age_ms',
      observed: oldestReadyAgeMs,
      threshold: oldestWarningMs,
      runbook: 'phase-9-operations-and-launch',
    });
  }
  if (exhausted > 0) {
    items.push({
      id: 'chat:messaging:outbox_exhausted_events:gauge',
      severity: 'critical',
      service: 'messaging',
      operation: 'outbox_delivery',
      signal: 'outbox_exhausted_events',
      observed: exhausted,
      threshold: 0,
      runbook: 'phase-9-operations-and-launch',
    });
  }

  const pushOldestWarningMs = parsePositiveThreshold(process.env.CHAT_OPERATIONAL_PUSH_OLDEST_WARN_MS, 60000);
  const pushOldestReadyAge = Number(gauges.get('push_oldest_ready_age_ms')?.value || 0);
  const pushExhausted = Number(gauges.get('push_exhausted_deliveries')?.value || 0);
  const pushRecord = { service: 'push', operation: 'maintenance' };
  if (pushOldestReadyAge >= pushOldestWarningMs) items.push(diagnosticAlert({
    record: pushRecord, severity: 'warning', signal: 'push_oldest_ready_age_ms',
    observed: pushOldestReadyAge, threshold: pushOldestWarningMs,
  }));
  if (pushExhausted > 0) items.push(diagnosticAlert({
    record: pushRecord, severity: 'warning', signal: 'push_exhausted_deliveries', observed: pushExhausted, threshold: 0,
  }));

  return {
    status: items.some(item => item.severity === 'critical')
      ? 'critical'
      : items.length
        ? 'warning'
        : 'healthy',
    items,
    minimum_samples: minimumSamples,
    evidence_scope: 'single_process_bounded_diagnostic',
    production_paging_evidence: false,
    delivery_configured: false,
  };
};

module.exports = {
  DEFAULT_MINIMUM_SAMPLES,
  JOURNEY_LATENCY_TARGETS_MS,
  evaluateChatOperationalAlerts,
};
