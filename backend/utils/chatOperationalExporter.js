const crypto = require('crypto');
const {
  getChatOperationalSnapshot,
} = require('./chatOperationalTelemetry');
const {
  evaluateChatOperationalAlerts,
} = require('./chatOperationalAlertPolicy');

const EXPORT_SCHEMA = 'lekhon.chat.metrics.v1';
const exporterInstanceId = crypto.randomUUID();
let exportSequence = 0;
let exportTimer = null;
let exportInFlight = false;
let consecutiveFailures = 0;
let nextExportAt = 0;

const parseBoundedInteger = (value, fallback, minimum, maximum) => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) return fallback;
  return Math.min(maximum, Math.max(minimum, parsed));
};

const exporterEnabled = () =>
  process.env.CHAT_PHASE9_OPERATIONAL_EXPORT_ENABLED === 'true';
const exporterIntervalMs = () => parseBoundedInteger(
  process.env.CHAT_OPERATIONAL_EXPORT_INTERVAL_MS,
  60000,
  10000,
  3600000
);
const exporterTimeoutMs = () => parseBoundedInteger(
  process.env.CHAT_OPERATIONAL_EXPORT_TIMEOUT_MS,
  5000,
  1000,
  30000
);

const retryAfterMs = value => {
  const text = String(value || '').trim();
  if (!text) return 0;
  const delay = /^\d+$/.test(text) ? Number(text) * 1000 : Date.parse(text) - Date.now();
  return Number.isSafeInteger(delay) && delay > 0 ? delay : 0;
};

const deferExport = (clock, retryAfter) => {
  const intervalMs = exporterIntervalMs();
  consecutiveFailures = Math.min(5, consecutiveFailures + 1);
  const localDelay = Math.min(intervalMs * 2 ** (consecutiveFailures - 1), Math.max(intervalMs, 900000));
  const retryInMs = Math.max(localDelay, retryAfterMs(retryAfter)) + Math.floor(Math.random() * Math.min(intervalMs, 5000));
  nextExportAt = clock() + retryInMs;
  return retryInMs;
};

const getExporterEndpoint = () => {
  try {
    const parsed = new URL(
      String(process.env.CHAT_OPERATIONAL_EXPORT_URL || '')
    );
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password || parsed.hash) return null;
    return parsed;
  } catch (error) {
    return null;
  }
};

const buildChatOperationalExport = ({
  snapshot = getChatOperationalSnapshot(),
  capturedAt = new Date(),
  sequence = exportSequence,
} = {}) => ({
  schema: EXPORT_SCHEMA,
  instance_id: exporterInstanceId,
  sequence,
  captured_at: capturedAt.toISOString(),
  process_started_at: snapshot.started_at,
  reset_on_process_restart: true,
  evidence_scope: snapshot.evidence_scope,
  production_slo_evidence: false,
  sample_limit_per_service_operation:
    snapshot.sample_limit_per_service_operation,
  socket_receipt_semantics: snapshot.socket_receipt_semantics,
  gauges: (snapshot.gauges || []).map(gauge => ({
    name: gauge.name,
    value: gauge.value,
    observed_at: gauge.observed_at,
  })),
  records: (snapshot.records || []).map(record => ({
    service: record.service,
    operation: record.operation,
    total: record.total,
    outcomes: { ...record.outcomes },
    duration_histogram: {
      bucket_upper_bounds_ms: [
        ...(record.duration_histogram?.bucket_upper_bounds_ms || []),
      ],
      bucket_counts: [
        ...(record.duration_histogram?.bucket_counts || []),
      ],
      overflow_count:
        Number(record.duration_histogram?.overflow_count || 0),
    },
    last_recorded_at: record.last_recorded_at,
  })),
  diagnostic_alerts: evaluateChatOperationalAlerts(snapshot),
});

const safeExporterLog = ({ outcome, statusCode = null }) => {
  console.warn(`[chat-ops-export] ${JSON.stringify({
    schema: 'lekhon.chat.metrics.export.v1',
    outcome,
    status_code: statusCode,
    at: new Date().toISOString(),
  })}`);
};

const exportChatOperationalSnapshot = async ({
  fetchImpl = global.fetch,
  snapshot,
  clock = () => performance.now(),
} = {}) => {
  if (!exporterEnabled()) return { status: 'disabled' };
  if (exportInFlight) return { status: 'busy' };
  if (clock() < nextExportAt) return { status: 'backing_off' };
  const endpoint = getExporterEndpoint();
  const bearerToken = String(
    process.env.CHAT_OPERATIONAL_EXPORT_BEARER_TOKEN || ''
  );
  if (
    !endpoint
    || bearerToken.length < 32
    || typeof fetchImpl !== 'function'
  ) {
    safeExporterLog({ outcome: 'configuration_error' });
    return { status: 'configuration_error' };
  }

  const sequence = ++exportSequence;
  const payload = buildChatOperationalExport({
    snapshot: snapshot || getChatOperationalSnapshot(),
    sequence,
  });
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    exporterTimeoutMs()
  );
  timeout.unref?.();
  exportInFlight = true;

  try {
    const response = await fetchImpl(endpoint.toString(), {
      method: 'POST',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify(payload),
    });
    // The collector response body is not part of the evidence contract.
    void response?.body?.cancel().catch(() => {});
    if (!response?.ok) {
      const statusCode = Number(response?.status) || null;
      const retryInMs = deferExport(clock, [429, 503].includes(statusCode) ? response?.headers?.get('Retry-After') : null);
      safeExporterLog({
        outcome: 'http_error',
        statusCode,
      });
      return {
        status: 'http_error',
        statusCode,
        retryInMs,
      };
    }
    consecutiveFailures = 0;
    nextExportAt = 0;
    return { status: 'exported', sequence };
  } catch (error) {
    const outcome = error?.name === 'AbortError'
      ? 'timeout'
      : 'transport_error';
    safeExporterLog({ outcome });
    return { status: outcome, retryInMs: deferExport(clock) };
  } finally {
    clearTimeout(timeout);
    exportInFlight = false;
  }
};

const startChatOperationalExporter = () => {
  if (!exporterEnabled()) return false;
  if (exportTimer) return true;
  const schedule = delay => {
    const timer = setTimeout(async () => {
      await exportChatOperationalSnapshot().catch(() => safeExporterLog({ outcome: 'unexpected_error' }));
      if (exportTimer === timer) {
        schedule(Math.ceil(Math.min(3600000, Math.max(exporterIntervalMs(), nextExportAt - performance.now()))));
      }
    }, delay);
    exportTimer = timer;
    timer.unref?.();
  };
  schedule(exporterIntervalMs());
  return true;
};

const stopChatOperationalExporterForTests = () => {
  if (exportTimer) clearTimeout(exportTimer);
  exportTimer = null;
  consecutiveFailures = 0;
  nextExportAt = 0;
};

module.exports = {
  EXPORT_SCHEMA,
  buildChatOperationalExport,
  exportChatOperationalSnapshot,
  startChatOperationalExporter,
  stopChatOperationalExporterForTests,
};
