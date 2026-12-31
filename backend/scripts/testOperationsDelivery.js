const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { gunzipSync } = require('node:zlib');
const { once } = require('node:events');
const { createOperationsAlerts, recordCompletionDelay } = require('../jobs/operationsAlerts');

test('operations alerts reach a loopback Sentry receiver once per transition', async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  const events = [];
  const receiver = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const buffer = Buffer.concat(chunks);
    const payload = req.headers['content-encoding'] === 'gzip' ? gunzipSync(buffer) : buffer;
    for (const line of payload.toString().split('\n').filter(Boolean)) {
      const event = JSON.parse(line);
      if (event.exception) events.push(event);
    }
    res.end('{}');
  }).listen(0, '127.0.0.1');
  // Also release the port when SDK import or shutdown fails.
  t.after(() => { receiver.close(); });
  await once(receiver, 'listening');
  process.env.SENTRY_DSN = 'http://public@127.0.0.1:' + receiver.address().port + '/1';
  process.env.SENTRY_TRACES_SAMPLE_RATE = '0';
  const sdk = require('@sentry/node');
  try {
    assert.equal(require('../utils/sentry').initSentry(), true);
    const poll = createOperationsAlerts();
    const sentinel = require('node:crypto').randomUUID();
    const failed = { reconciliation: sentinel, unexpected: sentinel };
    for (const t of [0, 179999, 180000, 210000]) poll(failed, t);
    poll({ reconciliation: 'ready' }, 240000);
    recordCompletionDelay(0, 180000);
    assert.equal(await sdk.flush(5000), true);
    assert.deepEqual(events.map(e => [e.tags.check, e.tags.event, e.level]).sort(), [
      ['orderCompletion', 'late_run', 'warning'], ['reconciliation', 'recovered', 'info'],
      ['reconciliation', 'unhealthy', 'warning'],
    ]);
    assert.ok(!JSON.stringify(events).includes(sentinel));
  } finally {
    await sdk.close(2000);
  }
});
