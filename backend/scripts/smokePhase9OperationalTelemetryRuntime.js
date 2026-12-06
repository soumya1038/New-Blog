#!/usr/bin/env node
const assert = require('assert/strict');

process.env.CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED = 'true';
process.env.CHAT_OPERATIONAL_SAMPLE_LIMIT = '100';
process.env.CHAT_OPERATIONAL_LOG_SLOW_MS = '1000';

const {
  classifyHttpService,
  classifyHttpOperation,
  classifyOperationalErrorOutcome,
  ensureRequestOperationalContext,
  getChatOperationalSnapshot,
  instrumentChatOperation,
  recordChatOperation,
  recordHttpChatOperation,
  resetChatOperationalTelemetryForTests,
} = require('../utils/chatOperationalTelemetry');

resetChatOperationalTelemetryForTests();

const headers = new Map();
const req = {
  method: 'POST',
  originalUrl: '/api/messages/private/507f1f77bcf86cd799439011?token=secret',
  headers: {
    'x-request-id': 'attacker-controlled',
  },
};
const res = {
  locals: {},
  headersSent: false,
  setHeader(name, value) {
    headers.set(name, value);
  },
};

const context = ensureRequestOperationalContext(req, res);
assert.match(
  context.requestId,
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
);
assert.notEqual(context.requestId, req.headers['x-request-id']);
assert.equal(headers.get('X-Request-ID'), context.requestId);
assert.equal(res.locals.requestId, context.requestId);
assert.equal(classifyHttpService(req), 'messaging');
assert.equal(classifyHttpOperation(req), 'http_write');
assert.equal(
  classifyHttpService({
    method: 'POST',
    originalUrl: '/api/groups/507f1f77bcf86cd799439011/reports',
  }),
  'moderation'
);

recordHttpChatOperation({
  req,
  statusCode: 201,
  durationMs: 120,
});
recordHttpChatOperation({
  req: {
    ...req,
    method: 'GET',
    originalUrl: '/api/chat-sync?cursor=private',
    operationalContext: context,
  },
  statusCode: 503,
  durationMs: 900,
});
recordChatOperation({
  service: 'sockets',
  operation: 'socket_dispatch',
  outcome: 'success',
  durationMs: 40,
});
recordChatOperation({
  service: 'push',
  operation: 'push_handoff',
  outcome: 'timeout',
  durationMs: 500,
});

const snapshot = getChatOperationalSnapshot();
assert.equal(snapshot.enabled, true);
assert.equal(snapshot.production_slo_evidence, false);
assert.equal(snapshot.evidence_scope, 'single_process_bounded_diagnostic');
assert.equal(snapshot.records.length, 4);
assert.equal(
  snapshot.records.every(record => (
    record.duration_histogram.bucket_counts.reduce(
      (sum, value) => sum + value,
      record.duration_histogram.overflow_count
    ) === record.total
  )),
  true
);
assert.equal(
  snapshot.records.find(item => (
    item.service === 'messaging' && item.operation === 'http_sync'
  )).outcomes.server_error,
  1
);
assert.equal(
  snapshot.records.find(item => (
    item.service === 'messaging' && item.operation === 'http_write'
  )).latency_ms.p95,
  120
);
assert.equal(JSON.stringify(snapshot).includes('507f1f77bcf86cd799439011'), false);
assert.equal(JSON.stringify(snapshot).includes('secret'), false);
assert.throws(
  () => recordChatOperation({
    service: 'unknown',
    operation: 'http_read',
    outcome: 'success',
    durationMs: 1,
  }),
  /Unknown chat operational service/
);
assert.equal(
  classifyOperationalErrorOutcome({ statusCode: 400 }),
  'client_error'
);
assert.equal(
  classifyOperationalErrorOutcome({ code: 'PROVIDER_TIMEOUT' }),
  'timeout'
);
assert.equal(
  classifyOperationalErrorOutcome({ code: 'FCM_NOT_CONFIGURED' }),
  'unavailable'
);

const instrumentedSuccess = instrumentChatOperation(
  { service: 'messaging', operation: 'message_acceptance' },
  async value => value * 2
);
const instrumentedFailure = instrumentChatOperation(
  { service: 'messaging', operation: 'message_acceptance' },
  async () => {
    const error = new Error('invalid');
    error.status = 409;
    throw error;
  }
);
const instrumentedHandledError = instrumentChatOperation(
  {
    service: 'messaging',
    operation: 'sync_catchup',
    outcomeFromResult: result => (
      result.statusCode >= 500 ? 'server_error' : 'success'
    ),
  },
  async () => ({ statusCode: 503 })
);

Promise.resolve()
  .then(async () => {
    assert.equal(await instrumentedSuccess(3), 6);
    await assert.rejects(instrumentedFailure(), /invalid/);
    await instrumentedHandledError();
    const instrumentedSnapshot = getChatOperationalSnapshot();
    const acceptance = instrumentedSnapshot.records.find(item => (
      item.service === 'messaging'
      && item.operation === 'message_acceptance'
    ));
    assert.equal(acceptance.outcomes.success, 1);
    assert.equal(acceptance.outcomes.client_error, 1);
    assert.equal(
      instrumentedSnapshot.records.find(item => (
        item.service === 'messaging'
        && item.operation === 'sync_catchup'
      )).outcomes.server_error,
      1
    );
    console.log('phase9 request correlation, privacy-safe HTTP classification, bounded service/outcome/latency aggregation, semantic wrappers and no-identifier snapshot runtime smoke ok');
  })
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
