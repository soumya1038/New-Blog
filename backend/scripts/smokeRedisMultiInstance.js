#!/usr/bin/env node

const assert = require('assert/strict');
const crypto = require('crypto');
const path = require('path');
const { fork } = require('child_process');
const { once } = require('node:events');
const { io: createClient } = require('socket.io-client');

const selfCheck = process.argv.includes('--self-check');
const redisUrl = process.env.CHAT_TEST_REDIS_URL;
if (process.env.NODE_ENV === 'production') throw new Error('Redis multi-instance smoke is disabled in production');
if (!selfCheck && !redisUrl) throw new Error('CHAT_TEST_REDIS_URL is required for the real Redis multi-instance smoke');

const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
const account = `qa-redis-${runId}`;
const workerPath = path.join(__dirname, 'redisMultiInstanceWorker.js');
const workers = [];
const clients = [];
const fixtureLeaseSeconds = 30;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const waitForMessage = (worker, predicate, request) => new Promise((resolve, reject) => {
  const finish = (error, message) => {
    clearTimeout(timeout);
    worker.off('message', onMessage);
    worker.off('exit', onExit);
    worker.off('error', onError);
    if (error) reject(error);
    else resolve(message);
  };
  const timeout = setTimeout(() => finish(new Error('Timed out waiting for Redis smoke worker')), 15000);
  const onExit = () => finish(new Error('Redis smoke worker exited before replying'));
  const onError = () => finish(new Error('Redis smoke worker IPC failed'));
  const onMessage = message => {
    if (message?.type === 'error' && (!request || message.requestId === request.requestId)) {
      finish(new Error(request ? 'Redis smoke worker command failed' : 'Redis smoke worker startup failed'));
    } else if (predicate(message)) {
      finish(null, message);
    }
  };
  worker.on('message', onMessage);
  worker.once('exit', onExit);
  worker.once('error', onError);
  if (!worker.connected) onExit();
  else if (request) worker.send(request, error => { if (error) onError(); });
});

const requestWorker = (worker, message) => {
  const requestId = crypto.randomUUID();
  return waitForMessage(worker, response => response?.requestId === requestId, { ...message, requestId });
};

const startWorker = async (url = redisUrl) => {
  const worker = fork(workerPath, [], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, REDIS_URL: url, NODE_ENV: 'test', CHAT_PRESENCE_TTL_SECONDS: String(fixtureLeaseSeconds), CHAT_REALTIME_REDIS_STARTUP_TIMEOUT_MS: '10000' },
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  workers.push(worker);
  const listening = await waitForMessage(worker, message => message?.type === 'listening');
  return { worker, port: listening.port };
};

const stopWorker = async worker => {
  try {
    if (worker.exitCode === null && worker.signalCode === null) {
      await requestWorker(worker, { type: 'shutdown' });
      if (worker.exitCode === null && worker.signalCode === null) {
        await once(worker, 'exit', { signal: AbortSignal.timeout(5000) });
      }
    }
    assert.equal(worker.exitCode, 0, 'Redis smoke worker did not exit cleanly');
  } catch (error) {
    if (worker.exitCode === null && worker.signalCode === null) worker.kill();
    throw error;
  }
};

const connect = ({ port, device }) => new Promise((resolve, reject) => {
  const client = createClient(`http://127.0.0.1:${port}`, {
    transports: ['websocket'], auth: { account, device }, reconnection: false, timeout: 5000,
  });
  clients.push(client);
  const finish = error => {
    clearTimeout(timeout);
    client.off('connect_error', onFailure);
    client.off('disconnect', onFailure);
    client.off('worker:ready', onReady);
    if (error) reject(error);
    else resolve(client);
  };
  const onFailure = () => finish(new Error('Redis smoke socket failed before it became ready'));
  const onReady = () => finish();
  const timeout = setTimeout(() => finish(new Error('Socket client did not become ready')), 7000);
  client.once('connect_error', onFailure);
  client.once('disconnect', onFailure);
  client.once('worker:ready', onReady);
});

const onceEvent = (client, event, timeoutMs = 7000) => new Promise((resolve, reject) => {
  const timeout = setTimeout(() => { client.off(event, onEvent); reject(new Error(`Timed out waiting for ${event}`)); }, timeoutMs);
  const onEvent = payload => { clearTimeout(timeout); resolve(payload); };
  client.once(event, onEvent);
});

const expectDelivery = (client, worker, room, event, payload) => Promise.all([
  onceEvent(client, event),
  requestWorker(worker, { type: 'emit', room, event, payload }),
]).then(([received]) => assert.deepEqual(received, payload));

const run = async () => {
  if (selfCheck) {
    await assert.rejects(() => startWorker('invalid-redis-url-fixture'), /Redis smoke worker startup failed/);
    const worker = workers[0];
    const code = worker.exitCode ?? (await once(worker, 'exit', { signal: AbortSignal.timeout(5000) }))[0];
    assert.equal(code, 1);
    console.log('Redis multi-instance harness rejected a failed child startup and observed its exit; no Redis contacted.');
    return;
  }
  const [left, right] = await Promise.all([startWorker(), startWorker()]);
  const beforeConnect = performance.now();
  const [leftClient, rightClient] = await Promise.all([
    connect({ port: left.port, device: 'device-a' }), connect({ port: right.port, device: 'device-b' }),
  ]);

  await expectDelivery(rightClient, left.worker, `user:${account}`, 'probe:account', { runId });

  let leakedToLeft = false;
  leftClient.once('probe:device', () => { leakedToLeft = true; });
  await expectDelivery(rightClient, left.worker, `device:${account}:device-b`, 'probe:device', { device: 'b' });
  await wait(250);
  assert.equal(leakedToLeft, false);

  assert.equal((await requestWorker(left.worker, { type: 'presence', account })).online, true);
  rightClient.disconnect();
  await wait(300);
  assert.equal((await requestWorker(right.worker, { type: 'presence', account })).online, true);
  await stopWorker(right.worker);
  assert.equal(leftClient.connected, true, 'Surviving client disconnected during worker replacement');
  assert.equal((await requestWorker(left.worker, { type: 'presence', account })).online, true);
  const replacement = await startWorker();
  const replacementClient = await connect({ port: replacement.port, device: 'device-b' });
  await expectDelivery(replacementClient, left.worker, `device:${account}:device-b`, 'probe:replacement', { runId });
  await expectDelivery(leftClient, replacement.worker, `device:${account}:device-a`, 'probe:survivor', { runId });
  assert.equal((await requestWorker(replacement.worker, { type: 'presence', account })).online, true);
  replacementClient.disconnect();
  leftClient.disconnect();
  const deadline = Date.now() + 5000;
  let online = true;
  while (online && Date.now() < deadline) {
    await wait(100);
    online = (await requestWorker(left.worker, { type: 'presence', account })).online;
  }
  assert.equal(online, false);
  assert.ok(performance.now() - beforeConnect < fixtureLeaseSeconds * 1000, 'Presence result could have come from lease expiry');
  assert.equal(leakedToLeft, false);
  await Promise.all([stopWorker(left.worker), stopWorker(replacement.worker)]);
  console.log('Redis multi-instance adapter, device-room isolation, worker replacement and presence cleanup passed.');
};

run()
  .catch(error => {
    console.error('[redis-multi-instance] Failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    clients.forEach(client => client.disconnect());
    await Promise.all(workers.map(worker => stopWorker(worker).catch(() => {})));
  });
