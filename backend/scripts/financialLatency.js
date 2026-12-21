// Disposable load tests only. Retain timings by operation, never command data.
const { performance, monitorEventLoopDelay } = require('node:perf_hooks');
const os = require('node:os');

function hostTime() {
  let idle = 0, total = 0;
  for (const { times } of os.cpus()) {
    idle += times.idle;
    total += times.idle + times.user + times.nice + times.sys + times.irq;
  }
  return { idle, total };
}

module.exports = function measure(client, role) {
  const metrics = new Map();
  const delay = monitorEventLoopDelay({ resolution: 20 });
  delay.enable();
  let loop = performance.eventLoopUtilization();
  let cpu = process.cpuUsage();
  let start = performance.now();
  let host = hostTime();
  function add(name, ms) {
    if (!metrics.has(name)) metrics.set(name, []);
    metrics.get(name).push(ms);
  }
  const success = e => add(e.commandName, e.duration);
  const failure = e => add('failed', e.duration);
  const checkout = e => add('pool', e.durationMS);
  client.on('commandSucceeded', success);
  client.on('commandFailed', failure);
  client.on('connectionCheckedOut', checkout);
  function sample() {
    const now = performance.now();
    const next = performance.eventLoopUtilization();
    const usage = process.cpuUsage();
    const current = hostTime();
    const durations = {};
    for (const [key, values] of metrics) {
      values.sort((a, b) => a - b);
      const n = values.length;
      durations[key] = { n, p95: values[Math.ceil(n * .95) - 1], max: values[n - 1] };
    }
    metrics.clear();
    console.info(JSON.stringify({ role, at: Date.now(), elapsed: Math.round(now - start), durations,
      hostBusyPct: Math.round(100 * (1 - (current.idle - host.idle) / (current.total - host.total))),
      freeMiB: Math.round(os.freemem() / 1048576),
      busyPct: Math.round(100 * performance.eventLoopUtilization(next, loop).utilization),
      cpuMs: Math.round((usage.user + usage.system - cpu.user - cpu.system) / 1000),
      rssMiB: Math.ceil(process.memoryUsage().rss / 1048576), loopMaxMs: Math.ceil(delay.max / 1e6) }));
    delay.reset();
    start = now;
    host = current;
    loop = next;
    cpu = usage;
  }
  const timer = setInterval(sample, 30000).unref();
  return () => {
    clearInterval(timer);
    delay.disable();
    client.off('commandSucceeded', success);
    client.off('commandFailed', failure);
    client.off('connectionCheckedOut', checkout);
  };
};
