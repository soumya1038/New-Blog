// Windows-only, explicitly provisioned development profile. No installer,
// database migrations, environment edits or production service control.
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const { createRequire } = require('node:module');

function validate(env) {
  const url = new URL(env.REDIS_URL);
  if (env.NODE_ENV !== 'development' || env.LOCAL_MARKETPLACE_SERVICES !== 'true' ||
      new URL(env.MONGODB_URI).pathname !== '/modern-blog' || !/^rzp_test_[a-zA-Z0-9]+$/.test(env.RAZORPAY_KEY_ID) ||
      env.OFFER_CAMPAIGNS_ENABLED !== 'false' || env.RAZORPAYX_AUTO_PAYOUTS !== 'false' ||
      env.QUEUE_ENABLED !== 'true' || env.QUEUE_START_WORKERS_IN_API !== 'false' ||
      env.FINANCIAL_MONITOR_ENABLED !== 'true' || env.FINANCIAL_RECOVERY_ENABLED !== 'true' ||
      env.OFFER_RECONCILIATION_ENABLED !== 'true' || !/^market-local-[a-zA-Z0-9-]{1,51}$/.test(env.FINANCIAL_MONITOR_SCOPE) ||
      url.protocol !== 'redis:' || url.hostname !== '127.0.0.1' || url.port !== '6389' ||
      !url.password || url.username || url.search || url.hash || url.pathname) {
    throw Error('Unexpected development profile');
  }
}

async function ensureWorker({ live, running, start, pause = wait }) {
  if (running()) {
    if (await live()) return;
  } else {
    // AOF can restore the last heartbeat of a dead process. If there is
    // no local PID, require a new beat before reusing an external worker.
    const first = await live();
    if (first) {
      for (let attempt = 0; attempt < 36; attempt++) {
        await pause(500);
        const beat = await live();
        if (!beat) break;
        if (beat !== first) return;
        if (attempt === 35) throw Error('Worker heartbeat did not advance');
      }
    }
    if (!running()) await start();
  }
  for (let attempt = 0; attempt < 60; attempt++) {
    await pause(500);
    if (await live()) return;
  }
  throw Error('No worker heartbeat');
}

async function launch(executable, args, cwd, env, log) {
  const fd = fs.openSync(log, 'a');
  try {
    const child = spawn(executable, args, { cwd, env, detached: true, windowsHide: true, stdio: ['ignore', fd, fd] });
    await once(child, 'spawn');
    child.unref();
    return child.pid;
  } finally { fs.closeSync(fd); }
}

async function start() {
  if (process.platform !== 'win32' || process.versions.node.split('.')[0] !== '24') throw Error('Expected Windows and Node 24');
  const backend = path.resolve(__dirname, '../backend');
  const load = createRequire(path.join(backend, 'package.json'));
  const home = path.join(process.env.LOCALAPPDATA, 'Lekhon', 'MarketplaceDev');
  if (fs.readFileSync(path.join(home, 'checkout.txt'), 'utf8').trim() !== backend) throw Error('Wrong checkout');
  const env = load('dotenv').parse(fs.readFileSync(path.join(backend, '.env')));
  validate(env);
  const system = { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: process.env.TEMP,
    TMP: process.env.TMP, USERPROFILE: process.env.USERPROFILE, LOCALAPPDATA: process.env.LOCALAPPDATA };
  // Do not cross worker scopes when a shell overrides the API environment.
  for (const key of Object.keys(env)) {
    if (process.env[key] !== undefined && process.env[key] !== env[key]) throw Error('Conflicting shell settings');
  }
  // The named pipe is held only while bootstrapping. Windows releases it on exit.
  const lock = net.createServer(socket => socket.destroy());
  lock.listen('\\\\.\\pipe\\lekhon-marketplace-dev-6389');
  await once(lock, 'listening');
  try {
    const socket = net.createConnection({ host: '127.0.0.1', port: 6389 });
    try { await once(socket, 'connect'); }
    catch (error) {
      if (error.code !== 'ECONNREFUSED') throw error;
      await launch(path.join(home, 'Redis-8.12.2-Windows-x64-msys2', 'redis-server.exe'),
        ['../redis.conf'], path.join(home, 'data'), system, path.join(home, 'redis-start.log'));
    } finally { socket.destroy(); }
    const Redis = load('ioredis');
    const client = new Redis(env.REDIS_URL, { connectTimeout: 2000, commandTimeout: 12000,
      retryStrategy: attempt => attempt <= 20 ? 300 : null, maxRetriesPerRequest: 20 });
    client.on('error', () => {});
    try {
      if (await client.ping() !== 'PONG') throw Error('Redis unavailable');
      const config = await client.config('GET', 'bind', 'maxmemory-policy', 'appendonly', 'protected-mode', 'appendfsync');
      const value = key => config[config.indexOf(key) + 1];
      if (value('bind') !== '127.0.0.1' || value('maxmemory-policy') !== 'noeviction' ||
          value('protected-mode') !== 'yes' || value('appendfsync') !== 'everysec' || value('appendonly') !== 'yes') throw Error('Unexpected Redis policy');
      const pidFile = path.join(home, 'worker.pid');
      await ensureWorker({
        live: async () => {
          const stamp = await client.get('bull:marketplace-jobs:fulfillment-heartbeat-' + env.FINANCIAL_MONITOR_SCOPE);
          const age = Date.now() - Number(stamp);
          return age >= -2000 && age < 15000 ? stamp : null;
        },
        running: () => {
          if (!fs.existsSync(pidFile)) return false;
          const pid = Number(fs.readFileSync(pidFile, 'utf8').trim());
          if (!Number.isSafeInteger(pid) || pid < 1) throw Error('Invalid worker PID');
          try { process.kill(pid, 0); return true; }
          catch (error) { if (error.code === 'ESRCH') return false; throw error; }
        },
        start: async () => {
          const pid = await launch(process.execPath, ['jobs/queueWorker.js'], backend, system, path.join(home, 'worker-start.log'));
          fs.writeFileSync(pidFile, String(pid));
        },
      });
    } finally { client.disconnect(); }
  } finally { lock.close(); }
  console.log('[marketplace-local] Private Redis and dedicated worker heartbeat verified.');
}

module.exports = { validate, ensureWorker };
if (require.main === module) start().catch(error => {
  console.error('[marketplace-local] Startup check failed. Check the local profile, port and worker logs.', error.code || error.name);
  process.exitCode = 1;
});
