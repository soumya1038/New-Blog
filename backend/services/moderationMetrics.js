// Per-process, bounded samples. Never store case IDs, answers, addresses or names here.
const mongoose = require('mongoose');
const series = new Map();
let busy = 0;
function record(name, ms, failed = false, bytes = 0) {
  if (!series.has(name)) series.set(name, { count: 0, failures: 0, bytes: 0, samples: [] });
  const entry = series.get(name);
  entry.samples[entry.count++ % 512] = Math.round(ms);
  if (failed) entry.failures++;
  entry.bytes += bytes;
}
function timing(req, res, next) {
  const start = performance.now();
  busy++;
  res.once('close', () => {
    busy--;
    const route = req.route?.path;
    if (typeof route === 'string')
      record(req.method + ' ' + route, performance.now() - start, !res.writableFinished || res.statusCode >= 500);
  });
  next();
}
function snapshot() {
  const pool = mongoose.connection.client?.options;
  return {
    busy,
    poolLimit: pool?.maxPoolSize,
    rss: process.memoryUsage().rss,
    operations: Array.from(series, ([name, entry]) => {
      const sorted = [...entry.samples].sort((a, b) => a - b);
      return {
        name,
        count: entry.count,
        errors: entry.failures,
        bytes: entry.bytes,
        p95ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
      };
    }),
  };
}
module.exports = { timing, record, snapshot };
