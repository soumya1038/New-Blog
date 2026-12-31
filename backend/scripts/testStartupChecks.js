const assert = require('node:assert/strict');
const { test } = require('node:test');
const { schemaOptions } = require('../utils/mongoStartup');
const { ensureSearchIndexes } = require('../utils/searchIndexBootstrap');
const { coverage } = require('../jobs/operationsMonitor');
const { boundary, interval } = require('../jobs/orderCompletion');
const { createOperationsAlerts, recordCompletionDelay } = require('../jobs/operationsAlerts');

test('configured alert forwarding sends only bounded metadata and collector failures are contained', t => {
  const sentry = require('../utils/sentry');
  t.mock.method(sentry, 'isSentryEnabled', () => true);
  const calls = [];
  t.mock.method(sentry, 'captureException', (error, context) => {
    calls.push(context);
    throw Error('collector offline');
  });
  const watch = createOperationsAlerts();
  watch({ searchIndexes: 'private failure details' }, 0);
  watch({ searchIndexes: 'unavailable' }, 185000);
  watch({ searchIndexes: 'ready' }, 190000);
  assert.deepEqual(calls, [
    { level: 'warning', tags: { check: 'searchIndexes', event: 'unhealthy' }, extras: { seconds: 185 } },
    { level: 'info', tags: { check: 'searchIndexes', event: 'recovered' }, extras: { seconds: 190 } },
  ]);
});

test('operations alerts separate sustained incidents from recovered late scans and redact data', () => {
  const events = [];
  const send = (...args) => events.push(args);
  const watch = createOperationsAlerts(send);
  const sample = (state, ms) => watch({ orderScheduler: state, secret: 'private' }, ms);
  sample('pending', 0);
  sample('ready', 179999);
  sample('unavailable', 180000);
  sample('private exception', 360000);
  sample('unavailable', 390000);
  sample('ready', 410000);
  sample('ready', 420000);
  recordCompletionDelay(new Date(0), new Date(179999), send);
  recordCompletionDelay(new Date(0), new Date(770968), send);
  assert.deepEqual(events, [
    ['orderScheduler', 'unhealthy', 180000], ['orderScheduler', 'recovered', 230000],
    ['orderCompletion', 'late_run', 770968],
  ]);
});

test('provisioned schema mode is explicit and unknown modes fail closed', () => {
  assert.deepEqual(schemaOptions({}), {});
  assert.deepEqual(schemaOptions({ MONGODB_SCHEMA_MODE: 'provisioned' }),
    { autoIndex: false, autoCreate: false });
  assert.throws(() => schemaOptions({ MONGODB_SCHEMA_MODE: 'typo' }));
});

test('read-only search checks recover after timeout without replacing a mismatched index', async t => {
  let mode = 'timeout';
  for (const name of ['Article', 'Blog']) {
    const model = require('../models/' + name);
    const [, expected] = model.schema.indexes().find(([key]) => Object.values(key).includes('text'));
    for (const action of ['dropIndex', 'createIndex']) {
      t.mock.method(model.collection, action, () => assert.fail('runtime DDL'));
    }
    t.mock.method(model.collection, 'indexes', async options => {
      assert.ok(options.maxTimeMS > 0);
      if (mode === 'timeout') throw Error('checkout timeout');
      const row = { ...expected, key: { _fts: 'text', _ftsx: 1 } };
      if (mode === 'drift' && name === 'Blog') row.weights = { ...expected.weights, title: 1 };
      if (mode === 'hidden') row.hidden = true;
      return mode === 'missing' ? [] : [row];
    });
  }
  await assert.rejects(ensureSearchIndexes(), /checkout timeout/);
  for (mode of ['drift', 'hidden', 'missing']) {
    await assert.rejects(ensureSearchIndexes(), { code: 'SEARCH_INDEX_MISMATCH' });
  }
  mode = 'healthy';
  await ensureSearchIndexes();
});

test('last successful work, not just registration, must cover the current UTC slot', () => {
  const now = boundary(Date.now()).getTime() + 15000;
  const completion = { coveredThrough: boundary(now), lastCompletedAt: new Date(now) };
  const good = { completion, oldest: now - 300000 };
  assert.deepEqual(coverage(good, now), { orderCompletion: 'ready', reconciliation: 'ready' });
  assert.deepEqual(coverage(good, now + interval), { orderCompletion: 'overdue', reconciliation: 'stale' });
  assert.equal(coverage({ ...good, oldest: null }, now).reconciliation, 'stale');
  assert.equal(coverage({ ...good, oldest: now - 600000 }, now).reconciliation, 'stale');
  assert.equal(coverage({ ...good, completion: { ...completion, flagged: 1 } }, now).orderCompletion, 'failed');
  assert.equal(coverage({ oldest: now }, now).orderCompletion, 'overdue');
});

test('the release preflight requires both probes and independently current financial storage', () => {
  const { assess } = require('./checkMarketplaceReadiness');
  const api = { status: 200, data: {
    service: 'lekhon-backend', status: 'ready', checks: { fulfillment: 'ready' },
  } };
  const operations = { status: 200, data: { status: 'ready', checks: {
    orderScheduler: 'ready', orderCompletion: 'ready', reconciliation: 'ready',
    messageRetention: 'ready', searchIndexes: 'ready',
  } } };
  const storage = { orderCompletion: 'ready', reconciliation: 'ready', openReviews: 0, overdueEvents: 0 };
  assert.equal(assess(api, operations, storage, true).ready, true);
  assert.equal(assess(api, operations, storage, false).ready, false);
  for (const state of [{ reconciliation: 'stale' }, { orderCompletion: 'overdue' },
    { openReviews: 1 }, { overdueEvents: 1 }]) {
    assert.equal(assess(api, operations, { ...storage, ...state }, true).ready, false);
  }
  assert.deepEqual(assess({ status: 0 }, { status: 0 }, storage, true).failed, ['api', 'operations']);
  operations.data.checks.orderScheduler = 'local-only';
  assert.equal(assess(api, operations, storage, true).ready, false);
  assert.deepEqual(assess(api, { status: 503, data: operations.data }, storage, true).failed,
    ['operations', 'orderScheduler']);
});

test('local completion wakes on UTC boundaries and retries without overlapping a slot', () => {
  const { nextLocalDelay } = require('../jobs/autoCompleteOrders');
  const slot = boundary(Date.UTC(2026, 11, 30, 3));
  const start = slot.getTime();
  assert.equal(nextLocalDelay(slot, false, start + 3 * 3600000), 3 * 3600000);
  assert.equal(nextLocalDelay(slot, true, start), 60000);
  assert.equal(nextLocalDelay(slot, true, start + interval - 200), 200);
  assert.equal(nextLocalDelay(slot, false, start + interval + 10), 1);
});
