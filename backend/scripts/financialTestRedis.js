// Only spawn a disposable Redis. Never consume an existing URL or clear a shared DB.
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const { mkdtempSync, rmdirSync, statSync } = require('node:fs');
const { join, isAbsolute } = require('node:path');
const { tmpdir } = require('node:os');
const assert = require('node:assert/strict');
const Redis = require('ioredis');
const { Queue } = require('bullmq');

async function withRedis(queues, run) {
  const bin = process.env.FINANCIAL_TEST_REDIS_BIN;
  assert.equal(process.env.NODE_ENV, 'test', 'Disposable Redis requires NODE_ENV=test');
  assert.ok(bin && isAbsolute(bin) && statSync(bin, { throwIfNoEntry: false })?.isFile(),
    'Set FINANCIAL_TEST_REDIS_BIN to an absolute redis-server executable path');
  const probe = require('node:net').createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const password = randomBytes(32).toString('hex');
  const dir = mkdtempSync(join(tmpdir(), 'lekhon-redis-'));
  let server, done;
  function launch() {
    server = spawn(bin, ['-'], { windowsHide: true, cwd: dir,
      env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: dir, TMP: dir },
      stdio: ['pipe', 'ignore', 'ignore'] });
    done = once(server, 'exit').catch(() => {});
    server.stdin.on('error', () => {});
    server.stdin.end(['bind 127.0.0.1', 'port ' + port, 'protected-mode yes',
      'requirepass ' + password, 'appendonly no', 'save ""', 'maxmemory-policy noeviction', ''].join('\n'));
  }
  launch();
  const url = 'redis://:' + password + '@127.0.0.1:' + port;
  const client = new Redis(url, { maxRetriesPerRequest: 1, connectTimeout: 1000 });
  client.on('error', () => {});
  let jobs;
  async function ready() {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (server.exitCode !== null) throw Error('Disposable Redis exited during startup');
      if (client.status === 'ready' && await client.ping() === 'PONG') return;
      await wait(100);
    }
    throw Error('Disposable Redis unavailable');
  }
  async function restart(whileOffline) {
    server.kill();
    await done;
    try { await whileOffline(); }
    finally {
      launch();
      await ready();
    }
  }
  try {
    await ready();
    assert.equal(await client.dbsize(), 0);
    process.env.REDIS_URL = url;
    process.env.QUEUE_ENABLED = 'true';
    const local = process.env.FINANCIAL_SPLIT_WORKER !== '1';
    process.env.QUEUE_START_WORKERS_IN_API = String(local);
    await queues.initializeBackgroundQueues({ startWorkers: local });
    const state = queues.getBackgroundQueueStatus();
    assert.ok(state.ready && state.enabled && state.workersStarted === local);
    jobs = new Queue('marketplace-jobs', { connection: client });
    await run({ jobs, client, restart });
  } finally {
    try {
      await queues.shutdownBackgroundQueues();
      await jobs?.close();
    } finally {
      client.disconnect();
      server.kill();
      await done;
      // The empty temp directory may already be gone. Preserve failures
      // for unexpected contents or permissions and never remove recursively.
      try { rmdirSync(dir); } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }
}
module.exports = { withRedis };
