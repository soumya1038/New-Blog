// Capture only timestamps and attempts. Long rehearsals must sample the
// completed prefix before the 10,000-job Redis retention limit evicts it.
const assert = require('node:assert/strict');
const p95 = values => values.sort((a, b) => a - b)[Math.ceil(values.length * .95) - 1];

async function collect({ jobs, client }, rows, observations, end) {
  for (let offset = observations.length; offset < end; offset += 200) {
    const batch = client.pipeline();
    const page = rows.slice(offset, Math.min(end, offset + 200));
    for (const row of page) {
      batch.hmget(jobs.toKey('fulfill-order-' + row._id), 'timestamp', 'processedOn', 'finishedOn', 'atm');
    }
    const results = await batch.exec();
    assert.equal(results.length, page.length, 'Incomplete Redis timing page');
    for (const [error, fields] of results) {
      assert.ifError(error);
      const [queued, active, done, attempts] = fields.map(Number);
      assert.ok([queued, active, done, attempts].every(value => Number.isSafeInteger(value) && value > 0)
        && done >= active && done >= queued, 'Invalid job timestamps at sample ' + observations.length);
      observations.push({ queued, active, done, attempts });
    }
  }
}

module.exports = async function jobTimings(redis, rows, rate, startedAt, observations = []) {
  await collect(redis, rows, observations, rows.length);
  assert.equal(observations.length, rows.length);
  const timings = observations.map(({ queued, active, done, attempts }, i) => {
    const arrival = startedAt + i * 1000 / rate;
    // BullMQ can prepare its fetch timestamp before enqueue. Preserve the
    // actual total and bound the two component times in this case.
    const earlyStart = active < queued;
    return { dispatch: Math.ceil(queued - arrival), earlyStart,
      waiting: earlyStart ? done - queued : active - queued,
      processing: earlyStart ? done - queued : done - active, total: Math.ceil(done - arrival), attempts };
  });
  const windows = [];
  for (let i = 0; i < timings.length; i += rate * 30) {
    const window = timings.slice(i, i + rate * 30);
    windows.push({ earlyStarts: window.filter(t => t.earlyStart).length,
      ...Object.fromEntries(['dispatch', 'waiting', 'processing', 'total']
        .map(name => [name, p95(window.map(t => t[name]))])) });
  }
  console.log(JSON.stringify({ jobWindowsMs: windows, observedJobs: timings.length, retries: timings.filter(t => t.attempts > 1).length,
    firstSecondWaitP95: p95(timings.slice(0, rate).map(t => t.waiting)),
    lastSecondWaitP95: p95(timings.slice(-rate).map(t => t.waiting)) }));
  return windows;
};
module.exports.collect = collect;
