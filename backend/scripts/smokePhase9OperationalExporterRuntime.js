#!/usr/bin/env node
const assert = require('assert/strict');

process.env.CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED = 'true';
process.env.CHAT_PHASE9_OPERATIONAL_EXPORT_ENABLED = 'true';
process.env.CHAT_OPERATIONAL_EXPORT_URL =
  'https://telemetry.example.test/v1/chat';
process.env.CHAT_OPERATIONAL_EXPORT_BEARER_TOKEN = 'x'.repeat(48);
process.env.CHAT_OPERATIONAL_EXPORT_TIMEOUT_MS = '1000';
process.env.CHAT_OPERATIONAL_EXPORT_INTERVAL_MS = '10000';
process.env.CHAT_OPERATIONAL_ALERT_MIN_SAMPLES = '10';

const {
  recordChatOperation,
  resetChatOperationalTelemetryForTests,
} = require('../utils/chatOperationalTelemetry');
const {
  EXPORT_SCHEMA,
  buildChatOperationalExport,
  exportChatOperationalSnapshot,
  stopChatOperationalExporterForTests,
} = require('../utils/chatOperationalExporter');

resetChatOperationalTelemetryForTests();
for (let index = 0; index < 10; index += 1) {
  recordChatOperation({
    service: 'messaging',
    operation: 'message_acceptance',
    outcome: index === 9 ? 'server_error' : 'success',
    durationMs: index === 8 ? 1100 : 120,
  });
}

const payload = buildChatOperationalExport();
assert.equal(payload.schema, EXPORT_SCHEMA);
assert.equal(payload.production_slo_evidence, false);
assert.equal(payload.records.length, 1);
assert.equal(payload.records[0].total, 10);
assert.equal(
  payload.records[0].duration_histogram.bucket_counts.reduce(
    (sum, value) => sum + value,
    payload.records[0].duration_histogram.overflow_count
  ),
  10
);
assert.equal(payload.diagnostic_alerts.status, 'critical');

let outbound = null;
const fakeFetch = async (url, options) => {
  outbound = { url, options };
  return { ok: true, status: 202 };
};

Promise.resolve()
  .then(async () => {
    const result = await exportChatOperationalSnapshot({
      fetchImpl: fakeFetch,
    });
    assert.equal(result.status, 'exported');
    assert.equal(
      outbound.url,
      'https://telemetry.example.test/v1/chat'
    );
    assert.equal(outbound.options.redirect, 'error');
    assert.equal(
      outbound.options.headers.Authorization,
      `Bearer ${process.env.CHAT_OPERATIONAL_EXPORT_BEARER_TOKEN}`
    );
    const exported = JSON.parse(outbound.options.body);
    assert.equal(exported.schema, EXPORT_SCHEMA);
    assert.equal(exported.sequence, result.sequence);
    assert.equal(JSON.stringify(exported).includes('Bearer'), false);
    assert.equal(JSON.stringify(exported).includes('example.test'), false);

    process.env.CHAT_OPERATIONAL_EXPORT_URL =
      'http://telemetry.example.test/v1/chat';
    assert.equal(
      (await exportChatOperationalSnapshot({
        fetchImpl: fakeFetch,
      })).status,
      'configuration_error'
    );

    process.env.CHAT_OPERATIONAL_EXPORT_URL = 'https://telemetry.example.test/v1/chat';
    let sampledClock = 100;
    const clock = () => sampledClock;
    let cancelledBodies = 0;
    const responseBody = () => new ReadableStream({ cancel() { cancelledBodies += 1; } });
    let release;
    const pending = exportChatOperationalSnapshot({ clock, fetchImpl: async () => new Promise(resolve => { release = resolve; }) });
    assert.deepEqual(await exportChatOperationalSnapshot({ clock, fetchImpl: fakeFetch }), { status: 'busy' });
    release({ ok: true, status: 202, body: responseBody() });
    assert.equal((await pending).status, 'exported');
    assert.equal(cancelledBodies, 1);

    let throttledSequence;
    const throttled = await exportChatOperationalSnapshot({ clock, fetchImpl: async (_url, options) => {
      throttledSequence = JSON.parse(options.body).sequence;
      return { ok: false, status: 429, headers: new Headers({ 'Retry-After': '120' }), body: responseBody() };
    } });
    assert.equal(throttled.statusCode, 429);
    assert.ok(throttled.retryInMs >= 120000 && throttled.retryInMs < 125000);
    assert.equal(cancelledBodies, 2);
    sampledClock += throttled.retryInMs - 1;
    assert.deepEqual(await exportChatOperationalSnapshot({ clock, fetchImpl: fakeFetch }), { status: 'backing_off' });
    sampledClock += 1;

    let failedSequence;
    const unavailable = await exportChatOperationalSnapshot({ clock, fetchImpl: async (_url, options) => {
      failedSequence = JSON.parse(options.body).sequence;
      return { ok: false, status: 503, headers: new Headers({ 'Retry-After': 'invalid' }) };
    } });
    assert.equal(unavailable.statusCode, 503);
    assert.equal(failedSequence, throttledSequence + 1);
    assert.ok(unavailable.retryInMs >= 20000 && unavailable.retryInMs < 25000);
    sampledClock += unavailable.retryInMs;
    const datedCooldown = await exportChatOperationalSnapshot({ clock, fetchImpl: async () => ({
      ok: false, status: 503, headers: new Headers({ 'Retry-After': new Date(Date.now() + 180000).toUTCString() }),
    }) });
    assert.ok(datedCooldown.retryInMs >= 178000 && datedCooldown.retryInMs < 185000);
    sampledClock += datedCooldown.retryInMs;
    recordChatOperation({ service: 'messaging', operation: 'message_acceptance', outcome: 'success', durationMs: 1 });
    const recovered = await exportChatOperationalSnapshot({ clock, fetchImpl: fakeFetch });
    assert.equal(recovered.sequence, failedSequence + 2);
    assert.equal(JSON.parse(outbound.options.body).records[0].total, 11, 'Recovery must send a current cumulative snapshot');

    const keepAlive = setInterval(() => {}, 1000);
    try {
      const timeout = await exportChatOperationalSnapshot({ clock, fetchImpl: async (_url, { signal }) => (
        new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
      ) });
      assert.equal(timeout.status, 'timeout');
      assert.ok(timeout.retryInMs >= 10000 && timeout.retryInMs < 15000, 'Success must reset the failure backoff');
    } finally {
      clearInterval(keepAlive);
    }

    process.env.CHAT_PHASE9_OPERATIONAL_EXPORT_ENABLED = 'false';
    assert.equal(
      (await exportChatOperationalSnapshot({
        fetchImpl: fakeFetch,
      })).status,
      'disabled'
    );
    stopChatOperationalExporterForTests();
    console.log('phase9 cumulative export, HTTPS/auth, response cleanup, backoff and recovery runtime smoke ok');
  })
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
