// Schedule arrivals independently of HTTP completion and the server event loop.
const { Worker, workerData, parentPort } = require('node:worker_threads');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const { deliver } = require('./localPaymentWebhook');

async function traffic({ rate, count, port, secret, template }) {
  let active = 0, peak = 0, errors = 0;
  const statusCounts = {}, jobs = [];
  const start = performance.now();
  for (let i = 0; i < count; i++) {
    const target = start + i * 1000 / rate;
    const delay = target - performance.now();
    if (delay > 0) await wait(delay);
    peak = Math.max(peak, ++active);
    const entity = { ...template, id: 'pay_' + i, order_id: 'order_' + i };
    const event = { event: 'payment.captured', payload: { payment: { entity } } };
    jobs.push(deliver(port, secret, event).catch(() => 0).then(status => {
      statusCounts[status] = (statusCounts[status] || 0) + 1;
      if (status !== 200) errors++;
      active--;
      return Math.ceil(performance.now() - target);
    }));
  }
  const samples = await Promise.all(jobs);
  return { samples, peak, errors, statusCounts, startedAt: performance.timeOrigin + start,
    elapsedMs: Math.ceil(performance.now() - start) };
}

if (parentPort && require.main === module) {
  traffic(workerData).then(stats => parentPort.postMessage(stats));
}

module.exports = async options => {
  if (process.env.FINANCIAL_SEPARATE_CLIENT !== '1') return traffic(options);
  const worker = new Worker(__filename, { workerData: options, env: { NODE_ENV: 'test' } });
  try {
    const [stats] = await once(worker, 'message', { signal: AbortSignal.timeout(1000 * options.count / options.rate + 60000) });
    return stats;
  } finally {
    await worker.terminate();
  }
};
