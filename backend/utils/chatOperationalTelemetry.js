const crypto = require('crypto');

const SERVICE_NAMES = Object.freeze([
  'messaging',
  'sockets',
  'push',
  'calls',
  'media',
  'bots',
  'search',
  'moderation',
  'migrations',
]);

const OPERATION_NAMES = Object.freeze([
  'http_read',
  'http_write',
  'http_sync',
  'message_acceptance',
  'outbox_queue_age',
  'outbox_delivery',
  'sync_catchup',
  'sync_catchup_complete_up_to_1000',
  'sync_catchup_complete_over_1000',
  'history_first_page',
  'history_continuation_page',
  'channel_history_first_page',
  'channel_history_continuation_page',
  'topic_history_first_page',
  'topic_history_continuation_page',
  'topic_read_advance',
  'bot_history_first_page',
  'bot_history_continuation_page',
  'socket_dispatch',
  'socket_receipt_ack',
  'push_handoff',
  'call_setup',
  'group_call_join',
  'media_processing',
  'bot_update_delivery',
  'search_query',
  'moderation_review',
  'migration_run',
  'maintenance',
]);

const GAUGE_NAMES = Object.freeze([
  'outbox_ready_events',
  'outbox_processing_events',
  'outbox_exhausted_events',
  'outbox_oldest_ready_age_ms',
  'push_ready_deliveries',
  'push_processing_deliveries',
  'push_exhausted_deliveries',
  'push_oldest_ready_age_ms',
]);

const OUTCOME_NAMES = Object.freeze([
  'success',
  'client_error',
  'rate_limited',
  'server_error',
  'timeout',
  'unavailable',
  'cancelled',
]);
const DURATION_BUCKET_UPPER_BOUNDS_MS = Object.freeze([
  100,
  250,
  500,
  1000,
  2000,
  5000,
  10000,
  30000,
  60000,
  300000,
]);

const SERVICE_SET = new Set(SERVICE_NAMES);
const OPERATION_SET = new Set(OPERATION_NAMES);
const OUTCOME_SET = new Set(OUTCOME_NAMES);
const GAUGE_SET = new Set(GAUGE_NAMES);

const parseBoundedInteger = (value, fallback, minimum, maximum) => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) return fallback;
  return Math.min(maximum, Math.max(minimum, parsed));
};

const getSampleLimit = () => parseBoundedInteger(
  process.env.CHAT_OPERATIONAL_SAMPLE_LIMIT,
  1000,
  100,
  10000
);

const getSlowLogThresholdMs = () => parseBoundedInteger(
  process.env.CHAT_OPERATIONAL_LOG_SLOW_MS,
  1200,
  100,
  300000
);

const isOperationalTelemetryEnabled = () =>
  process.env.CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED === 'true';

const state = {
  startedAt: new Date(),
  lastRecordedAt: null,
  records: new Map(),
  gauges: new Map(),
};

const ensureRequestOperationalContext = (req, res) => {
  if (!req.operationalContext) {
    req.operationalContext = Object.freeze({
      requestId: crypto.randomUUID(),
    });
  }

  const requestId = req.operationalContext.requestId;
  req.requestId = requestId;
  if (res?.locals) res.locals.requestId = requestId;
  if (typeof res?.setHeader === 'function' && !res.headersSent) {
    res.setHeader('X-Request-ID', requestId);
  }
  return req.operationalContext;
};

const classifyHttpService = (req = {}) => {
  const path = String(req.originalUrl || req.url || '').split('?')[0].toLowerCase();

  if (
    /(?:\/moderation|\/reports?|\/appeals?|\/bans?|\/restrictions?|\/policy)/
      .test(path)
  ) {
    return 'moderation';
  }
  if (
    path.startsWith('/api/bot/')
    || path.startsWith('/api/bots')
    || path.startsWith('/api/bot-')
  ) {
    return 'bots';
  }
  if (path.startsWith('/api/chat-search')) return 'search';
  if (path.startsWith('/api/chat-push')) return 'push';
  if (
    path.startsWith('/api/calls')
    || path.startsWith('/api/livekit')
    || path.startsWith('/api/group-calls')
  ) {
    return 'calls';
  }
  if (
    path.startsWith('/api/files')
    || path.startsWith('/api/voice')
    || /(?:\/media|\/attachments?|\/uploads?)/.test(path)
  ) {
    return 'media';
  }
  if (
    path.startsWith('/api/messages')
    || path.startsWith('/api/chat-')
    || path.startsWith('/api/groups')
    || path.startsWith('/api/channels')
  ) {
    return 'messaging';
  }
  return null;
};

const classifyHttpOperation = (req = {}) => {
  const path = String(req.originalUrl || req.url || '').split('?')[0].toLowerCase();
  if (path.startsWith('/api/chat-sync')) return 'http_sync';
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return 'http_read';
  return 'http_write';
};

const classifyHttpOutcome = (statusCode) => {
  const status = Number(statusCode) || 0;
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'server_error';
  if (status >= 400) return 'client_error';
  return 'success';
};

const percentile = (values, fraction) => {
  if (!values.length) return 0;
  const ordered = [...values].sort((a, b) => a - b);
  const index = Math.max(0, Math.ceil(ordered.length * fraction) - 1);
  return ordered[index];
};

const getOrCreateRecord = (service, operation) => {
  const key = `${service}:${operation}`;
  if (!state.records.has(key)) {
    state.records.set(key, {
      service,
      operation,
      total: 0,
      outcomes: Object.fromEntries(OUTCOME_NAMES.map(name => [name, 0])),
      durationsMs: [],
      durationBucketCounts: Array(
        DURATION_BUCKET_UPPER_BOUNDS_MS.length + 1
      ).fill(0),
      lastRecordedAt: null,
    });
  }
  return state.records.get(key);
};

const emitStructuredOperationalLog = ({
  eventId,
  requestId,
  service,
  operation,
  outcome,
  durationMs,
  statusCode,
}) => {
  const entry = {
    schema: 'lekhon.chat.operation.v1',
    event_id: eventId,
    request_id: requestId || null,
    service,
    operation,
    outcome,
    duration_ms: durationMs,
    status_code: Number.isSafeInteger(statusCode) ? statusCode : null,
    at: new Date().toISOString(),
  };
  console.warn(`[chat-ops] ${JSON.stringify(entry)}`);
};

const recordChatOperation = ({
  service,
  operation,
  outcome,
  durationMs,
  statusCode,
  requestId,
  emitLog,
} = {}) => {
  if (!isOperationalTelemetryEnabled()) return null;
  if (!SERVICE_SET.has(service)) {
    throw new TypeError('Unknown chat operational service');
  }
  if (!OPERATION_SET.has(operation)) {
    throw new TypeError('Unknown chat operational operation');
  }
  if (!OUTCOME_SET.has(outcome)) {
    throw new TypeError('Unknown chat operational outcome');
  }

  const safeDurationMs = Math.min(
    24 * 60 * 60 * 1000,
    Math.max(0, Math.round(Number(durationMs) || 0))
  );
  const record = getOrCreateRecord(service, operation);
  record.total += 1;
  record.outcomes[outcome] += 1;
  const durationBucketIndex = DURATION_BUCKET_UPPER_BOUNDS_MS.findIndex(
    upperBound => safeDurationMs <= upperBound
  );
  record.durationBucketCounts[
    durationBucketIndex === -1
      ? DURATION_BUCKET_UPPER_BOUNDS_MS.length
      : durationBucketIndex
  ] += 1;
  record.lastRecordedAt = new Date();
  state.lastRecordedAt = record.lastRecordedAt;
  record.durationsMs.push(safeDurationMs);
  if (record.durationsMs.length > getSampleLimit()) {
    record.durationsMs.splice(
      0,
      record.durationsMs.length - getSampleLimit()
    );
  }

  const eventId = crypto.randomUUID();
  const shouldLog = emitLog === true
    || ['server_error', 'timeout', 'unavailable'].includes(outcome)
    || safeDurationMs >= getSlowLogThresholdMs();
  if (shouldLog) {
    emitStructuredOperationalLog({
      eventId,
      requestId,
      service,
      operation,
      outcome,
      durationMs: safeDurationMs,
      statusCode: Number.isSafeInteger(Number(statusCode))
        ? Number(statusCode)
        : null,
    });
  }
  return eventId;
};

const recordHttpChatOperation = ({ req, statusCode, durationMs } = {}) => {
  const service = classifyHttpService(req);
  if (!service) return null;
  return recordChatOperation({
    service,
    operation: classifyHttpOperation(req),
    outcome: classifyHttpOutcome(statusCode),
    durationMs,
    statusCode: Number(statusCode),
    requestId: req?.operationalContext?.requestId,
  });
};

const setChatOperationalGauge = ({
  name,
  value,
  observedAt = new Date(),
} = {}) => {
  if (!isOperationalTelemetryEnabled()) return false;
  if (!GAUGE_SET.has(name)) {
    throw new TypeError('Unknown chat operational gauge');
  }
  const safeValue = Number(value);
  if (!Number.isSafeInteger(safeValue) || safeValue < 0) {
    throw new TypeError('Chat operational gauge must be a non-negative safe integer');
  }
  const safeObservedAt = observedAt instanceof Date
    && Number.isFinite(observedAt.getTime())
    ? observedAt
    : new Date();
  state.gauges.set(name, {
    name,
    value: safeValue,
    observedAt: safeObservedAt,
  });
  state.lastRecordedAt = safeObservedAt;
  return true;
};

const classifyOperationalErrorOutcome = (error = {}) => {
  const status = Number(
    error.statusCode
    || error.status
    || error.httpStatus
    || 0
  );
  const code = String(error.code || '').toUpperCase();
  if (status === 429 || code.includes('RATE_LIMIT')) return 'rate_limited';
  if (
    status === 408
    || code.includes('TIMEOUT')
    || code === 'ETIMEDOUT'
    || code === 'ESOCKETTIMEDOUT'
  ) {
    return 'timeout';
  }
  if (
    status === 503
    || code.includes('UNAVAILABLE')
    || code.includes('NOT_CONFIGURED')
  ) {
    return 'unavailable';
  }
  if (status >= 400 && status < 500) return 'client_error';
  return 'server_error';
};

const instrumentChatOperation = (
  {
    service,
    operation,
    operationFromArgs,
    requestIdFromArgs,
    outcomeFromResult,
  } = {},
  work
) => {
  if (typeof work !== 'function') {
    throw new TypeError('Chat operational work must be a function');
  }
  return async function instrumentedChatOperation(...args) {
    if (!isOperationalTelemetryEnabled()) return work.apply(this, args);
    const startedAt = process.hrtime.bigint();
    const requestId = typeof requestIdFromArgs === 'function'
      ? requestIdFromArgs(...args)
      : null;
    const operationName = typeof operationFromArgs === 'function'
      ? operationFromArgs(...args)
      : operation;
    try {
      const result = await work.apply(this, args);
      const outcome = typeof outcomeFromResult === 'function'
        ? outcomeFromResult(result, ...args)
        : 'success';
      recordChatOperation({
        service,
        operation: operationName,
        outcome,
        durationMs: Number(process.hrtime.bigint() - startedAt) / 1e6,
        requestId,
      });
      return result;
    } catch (error) {
      recordChatOperation({
        service,
        operation: operationName,
        outcome: classifyOperationalErrorOutcome(error),
        durationMs: Number(process.hrtime.bigint() - startedAt) / 1e6,
        requestId,
      });
      throw error;
    }
  };
};

const serializeRecord = (record) => {
  const availabilityEligible =
    record.outcomes.success
    + record.outcomes.server_error
    + record.outcomes.timeout
    + record.outcomes.unavailable;
  const availabilityPercent = availabilityEligible
    ? Number((
      (record.outcomes.success / availabilityEligible) * 100
    ).toFixed(5))
    : null;

  return {
    service: record.service,
    operation: record.operation,
    total: record.total,
    outcomes: { ...record.outcomes },
    sampled_durations: record.durationsMs.length,
    latency_ms: {
      p50: percentile(record.durationsMs, 0.5),
      p95: percentile(record.durationsMs, 0.95),
      p99: percentile(record.durationsMs, 0.99),
      max: record.durationsMs.length
        ? Math.max(...record.durationsMs)
        : 0,
    },
    duration_histogram: {
      bucket_upper_bounds_ms: [...DURATION_BUCKET_UPPER_BOUNDS_MS],
      bucket_counts: record.durationBucketCounts.slice(
        0,
        DURATION_BUCKET_UPPER_BOUNDS_MS.length
      ),
      overflow_count: record.durationBucketCounts[
        DURATION_BUCKET_UPPER_BOUNDS_MS.length
      ],
    },
    eligible_availability_percent: availabilityPercent,
    last_recorded_at: record.lastRecordedAt?.toISOString() || null,
  };
};

const getChatOperationalSnapshot = () => ({
  enabled: isOperationalTelemetryEnabled(),
  evidence_scope: 'single_process_bounded_diagnostic',
  production_slo_evidence: false,
  reset_on_process_restart: true,
  started_at: state.startedAt.toISOString(),
  last_recorded_at: state.lastRecordedAt?.toISOString() || null,
  sample_limit_per_service_operation: getSampleLimit(),
  services: SERVICE_NAMES,
  gauge_names: GAUGE_NAMES,
  gauges: [...state.gauges.values()]
    .map(gauge => ({
      name: gauge.name,
      value: gauge.value,
      observed_at: gauge.observedAt.toISOString(),
    }))
    .sort((left, right) => left.name.localeCompare(right.name)),
  socket_receipt_semantics:
    'client_socket_handler_only_not_display_read_or_durable_storage',
  records: [...state.records.values()]
    .map(serializeRecord)
    .sort((left, right) => (
      left.service.localeCompare(right.service)
      || left.operation.localeCompare(right.operation)
    )),
});

const resetChatOperationalTelemetryForTests = () => {
  state.startedAt = new Date();
  state.lastRecordedAt = null;
  state.records.clear();
  state.gauges.clear();
};

module.exports = {
  SERVICE_NAMES,
  OPERATION_NAMES,
  OUTCOME_NAMES,
  GAUGE_NAMES,
  DURATION_BUCKET_UPPER_BOUNDS_MS,
  ensureRequestOperationalContext,
  classifyHttpService,
  classifyHttpOperation,
  classifyHttpOutcome,
  classifyOperationalErrorOutcome,
  recordChatOperation,
  recordHttpChatOperation,
  setChatOperationalGauge,
  instrumentChatOperation,
  getChatOperationalSnapshot,
  isOperationalTelemetryEnabled,
  resetChatOperationalTelemetryForTests,
};
