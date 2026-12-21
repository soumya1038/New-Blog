const assert = require('node:assert/strict');
const { test } = require('node:test');
const measure = require('./financialJobTimings');

function run(fields) {
  const jobs = { toKey: String };
  const client = { pipeline: () => ({ hmget() {}, exec: async () => [[null, fields]] }) };
  return measure({ jobs, client }, [{ _id: 'sample' }], 10, 1000);
}
test('BullMQ can prepare the fetch timestamp before the producer queues the job', async () => {
  const [window] = await run(['1100', '1099', '2200', '1']);
  assert.equal(window.total, 1200);
  assert.equal(window.waiting, 1100);
  assert.equal(window.processing, 1100);
  assert.equal(window.earlyStarts, 1);
});
test('complete observations retain the scheduled arrival and separate worker time', async () => {
  const [window] = await run(['1100', '1200', '1450', '1']);
  assert.equal(window.total, 450);
  assert.equal(window.waiting, 100);
  assert.equal(window.processing, 250);
});
test('missing, backward completion or unattempted job data fails closed', async () => {
  for (const fields of [[1100, null, 1600, 1], [1100, 900, 1050, 1],
    [1100, 1700, 1600, 1], [1100, 1200, 1600, 0]]) {
    await assert.rejects(run(fields), /Invalid job timestamps/);
  }
});

test('rolling timings survive eviction and cover every scheduled arrival exactly once', async () => {
  const rows = Array.from({ length: 10001 }, (_, _id) => ({ _id }));
  const seen = new Set(), observations = [];
  const redis = { jobs: { toKey: String }, client: { pipeline() {
    const page = [];
    return { hmget(key) {
      assert.ok(!seen.has(key));
      seen.add(key);
      const start = 1000 + Number(key.slice('fulfill-order-'.length)) * 10;
      page.push([null, [start, start + 1, start + 5, 1]]);
    }, exec: async () => page };
  } } };
  await measure.collect(redis, rows, observations, 205);
  assert.equal(observations.length, 205);
  await measure.collect(redis, rows, observations, 9941);
  const windows = await measure(redis, rows, 100, 1000, observations);
  assert.equal(seen.size, rows.length);
  assert.deepEqual(windows.map(w => w.total), [5, 5, 5, 5]);
});

test('a truncated timing page never counts as successful monitoring', async () => {
  const redis = { jobs: { toKey: String }, client: { pipeline: () => ({ hmget() {}, exec: async () => [] }) } };
  await assert.rejects(measure.collect(redis, [{ _id: 'x' }], [], 1), /Incomplete Redis timing page/);
});
