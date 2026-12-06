#!/usr/bin/env node

const assert = require('assert/strict');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const { fork } = require('child_process');
const { once } = require('node:events');
const dotenv = require('dotenv');
const mongoose = require('mongoose');
const { io: createClient } = require('socket.io-client');

const User = require('../models/User');
const generateToken = require('../utils/generateToken');

const readPositiveInteger = (name, fallback, maximum) => {
  const value = Number(process.env[name] || fallback);
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new Error(`${name} must be an integer from 1 to ${maximum}`);
  }
  return value;
};

const getLoadTargets = (primary, secondary) => {
  const targets = [primary, ...(secondary ? [secondary] : [])].map(value => {
    let url;
    try { url = new URL(value); } catch { throw new Error('Invalid socket-load target URL'); }
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (!(url.protocol === 'https:' || (loopback && url.protocol === 'http:'))
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('Socket-load targets must be HTTPS or loopback HTTP origins without credentials');
    }
    return url.origin;
  });
  if (new Set(targets).size !== targets.length) throw new Error('Socket-load targets must be distinct');
  return targets;
};

const verifyLoadTargetsReady = (targets, requireRedis = targets.length > 1) => Promise.all(targets.map(async target => {
  let healthy;
  try {
    const endpoint = requireRedis ? '/ready' : '/health';
    const response = await fetch(`${target}${endpoint}`, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    const report = await response.json();
    healthy = response.ok && (requireRedis
      ? report.status === 'ready' && report.checks?.realtime === 'redis_ready'
      : report.status === 'ok');
  } catch {}
  if (!healthy) throw new Error(requireRedis ? 'Expected each backend to report ready with Redis' : 'Target backend health check failed');
}));

const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
const syntheticUsers = [];
let managedBackendProcess;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const requestManagedMemory = (collectGarbage = false) => new Promise((resolve, reject) => {
  if (!managedBackendProcess?.connected) return resolve(null);
  const requestId = crypto.randomUUID();
  const timeout = setTimeout(() => reject(new Error('Managed backend memory request timed out')), 10000);
  const handleMessage = message => {
    if (message?.type !== 'chat-load:memory-result' || message.requestId !== requestId) return;
    clearTimeout(timeout);
    managedBackendProcess.off('message', handleMessage);
    resolve(message);
  };
  managedBackendProcess.on('message', handleMessage);
  managedBackendProcess.send({ type: 'chat-load:memory', requestId, collectGarbage });
});

const startManagedBackend = async (targetUrl, fixtureUri) => {
  managedBackendProcess = fork(path.join(__dirname, 'socketLoadBackendWorker.js'), [], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      PORT: new URL(targetUrl).port,
      MONGODB_URI: fixtureUri,
      NODE_ENV: 'development',
      CHAT_SOCKET_LOAD_WORKER: 'true',
    },
    execArgv: ['--expose-gc'],
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (managedBackendProcess.exitCode !== null) {
      throw new Error(`Managed backend exited with code ${managedBackendProcess.exitCode}`);
    }
    try {
      const health = await fetch(`${targetUrl}/health`, { redirect: 'error', signal: AbortSignal.timeout(3000) }).then(response => response.json());
      if (health.status === 'ok') return;
    } catch {}
    await wait(500);
  }
  throw new Error('Managed backend did not become healthy');
};

const connectSocket = (target, { token, userId, deviceId }, timeoutMs, sockets) => new Promise((resolve, reject) => {
  const start = performance.now();
  const socket = createClient(target, {
    transports: ['websocket'],
    auth: { token, deviceId },
    reconnection: false,
    timeout: timeoutMs,
    followRedirects: false,
  });
  sockets.add(socket);
  socket.once('disconnect', () => sockets.delete(socket));
  const fail = error => {
    clearTimeout(timeout);
    socket.disconnect();
    sockets.delete(socket);
    reject(error);
  };
  const timeout = setTimeout(() => fail(new Error('Socket did not complete presence setup')), timeoutMs);
  socket.once('connect_error', () => fail(new Error('Socket connection failed')));
  socket.once('connect', () => socket.emit('user:online', userId));
  socket.once('users:online', ids => {
    if (!Array.isArray(ids) || ids.length !== 1 || ids[0] !== userId) {
      return fail(new Error('Socket acknowledged the wrong presence audience'));
    }
    clearTimeout(timeout);
    resolve({ socket, setupMs: performance.now() - start });
  });
});

const runSocketLoadWave = async (targets, fixtures, { concurrency, timeoutMs, sockets }) => {
  const start = performance.now();
  const results = [];
  for (let index = 0; index < fixtures.length; index += concurrency) {
    const batch = await Promise.allSettled(fixtures.slice(index, index + concurrency).map(fixture => (
      connectSocket(targets[fixture.targetIndex], fixture, timeoutMs, sockets)
        .then(result => ({ ...result, fixture }))
    )));
    const failures = batch.filter(result => result.status === 'rejected');
    if (failures.length) throw new Error(`${failures.length} sockets failed in connection batch: ${failures[0].reason.message}`);
    results.push(...batch.map(result => result.value));
  }
  const elapsedMs = performance.now() - start;
  const stats = targets.map((_, index) => {
    const timings = results.filter(({ fixture }) => fixture.targetIndex === index).map(result => result.setupMs).sort((a, b) => a - b);
    const percentile = fraction => timings.length ? Number(timings[Math.ceil(timings.length * fraction) - 1].toFixed(2)) : null;
    return { sockets: timings.length, p50Ms: percentile(0.5), p95Ms: percentile(0.95), p99Ms: percentile(0.99) };
  });
  return { results, stats, elapsedMs };
};

const runReconnectWave = async (targets, initial, options) => {
  const reconnect = [];
  const surviving = [];
  for (const { socket, fixture } of initial.results) {
    if (fixture.targetIndex === 0) {
      socket.disconnect();
      reconnect.push({ ...fixture, targetIndex: 1 });
    } else surviving.push(socket);
  }
  const wave = await runSocketLoadWave(targets, reconnect, options);
  assert.ok([...surviving, ...wave.results.map(result => result.socket)].every(socket => socket.connected), 'Sockets dropped during the reconnect wave');
  return wave;
};

const run = async sockets => {
  if (process.env.NODE_ENV === 'production') throw new Error('Synthetic socket load is disabled in production');
  if (!process.argv.includes('--confirm-isolated')) throw new Error('Confirm isolated fixture database and backend targets with --confirm-isolated');
  const fixtureUri = process.env.CHAT_SOCKET_LOAD_MONGODB_URI;
  if (!fixtureUri) throw new Error('CHAT_SOCKET_LOAD_MONGODB_URI must identify the isolated fixture database');
  if (!process.env.JWT_SECRET || !process.env.JWT_EXPIRE) throw new Error('Set JWT_SECRET and JWT_EXPIRE for the isolated backend');
  const socketCount = readPositiveInteger('CHAT_SOCKET_LOAD_COUNT', 50, 5000);
  const accountCount = readPositiveInteger('CHAT_SOCKET_LOAD_ACCOUNT_COUNT', 1, socketCount);
  const concurrency = readPositiveInteger('CHAT_SOCKET_LOAD_CONCURRENCY', 10, 250);
  const timeoutMs = readPositiveInteger('CHAT_SOCKET_LOAD_CONNECT_TIMEOUT_MS', 15000, 60000);
  const settleMs = readPositiveInteger('CHAT_SOCKET_LOAD_SETTLE_MS', 10000, 60000);
  const managedBackend = process.env.CHAT_SOCKET_LOAD_MANAGED_BACKEND === 'true';
  const secondTarget = process.env.CHAT_SOCKET_LOAD_SECOND_URL;
  const reconnect = process.argv.includes('--reconnect-wave');
  if (managedBackend && secondTarget) throw new Error('Multi-instance loads require two separately started backends');
  if (secondTarget && socketCount < 2) throw new Error('Multi-instance loads need at least two sockets');
  if (reconnect && !secondTarget) throw new Error('The reconnect wave requires a second backend');
  const primaryTarget = managedBackend
    ? `http://127.0.0.1:${readPositiveInteger('CHAT_SOCKET_LOAD_MANAGED_PORT', 5105, 65535)}`
    : (process.env.CHAT_SOCKET_LOAD_URL || 'http://127.0.0.1:5000');
  const targets = getLoadTargets(primaryTarget, secondTarget);
  if (managedBackend) await startManagedBackend(targets[0], fixtureUri);
  await verifyLoadTargetsReady(targets);
  const baselineMemory = await requestManagedMemory(true);
  try {
    await mongoose.connect(fixtureUri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  } catch {
    throw new Error('Could not connect to the isolated socket-load database');
  }
  const password = await bcrypt.hash(crypto.randomUUID(), 10);
  const now = new Date();
  syntheticUsers.push(...Array.from({ length: accountCount }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(), username: `qa_socket_${runId}_${index}`,
    password, isActive: true, authVersion: 0, blockedUsers: [], createdAt: now, updatedAt: now,
  })));
  try { await User.collection.insertMany(syntheticUsers, { ordered: true }); }
  catch { throw new Error('Could not seed isolated socket-load accounts'); }
  const accounts = syntheticUsers.map(user => ({ userId: String(user._id), token: generateToken(user) }));
  const fixtures = Array.from({ length: socketCount }, (_, index) => ({
    ...accounts[index % accountCount], deviceId: `load-${runId}-${index}`, targetIndex: index % targets.length,
  }));
  const options = { concurrency, timeoutMs, sockets };
  const initial = await runSocketLoadWave(targets, fixtures, options);
  await wait(500);
  assert.equal([...sockets].filter(socket => socket.connected).length, socketCount, 'Initial socket cohort did not stay connected');
  const recovered = reconnect ? await runReconnectWave(targets, initial, options) : null;
  assert.equal([...sockets].filter(socket => socket.connected).length, socketCount);
  const disconnectStartedAt = performance.now();
  sockets.forEach(socket => socket.disconnect());
  const disconnectElapsedMs = performance.now() - disconnectStartedAt;
  assert.equal(sockets.size, 0);
  await wait(settleMs);
  const settledMemory = await requestManagedMemory(false);
  const postGcMemory = await requestManagedMemory(true);
  return {
    result: 'chat socket load probe ok', socketCount, accountCount, concurrency,
    connectElapsedMs: Number(initial.elapsedMs.toFixed(2)),
    connectionsPerSecond: Number((socketCount / (initial.elapsedMs / 1000)).toFixed(2)),
    connectByTarget: initial.stats,
    reconnect: recovered ? { elapsedMs: Number(recovered.elapsedMs.toFixed(2)), connectByTarget: recovered.stats } : undefined,
    disconnectElapsedMs: Number(disconnectElapsedMs.toFixed(2)),
    managedBackendMemory: managedBackend ? {
      baseline: baselineMemory?.memory,
      settled: settledMemory?.memory,
      postGc: postGcMemory?.memory,
      garbageCollectionAvailable: postGcMemory?.garbageCollectionAvailable,
    } : undefined,
  };
};

if (require.main === module) {
  dotenv.config({ path: path.resolve(__dirname, '..', '.env'), quiet: true });
  const sockets = new Set();
  let report;
  run(sockets)
    .then(result => { report = result; })
    .catch(error => {
      console.error('[chat-socket-load] Failed:', error.message);
      process.exitCode = 1;
    })
    .finally(async () => {
      sockets.forEach(socket => socket.disconnect());
      if (syntheticUsers.length) {
        await wait(500);
        const scope = { _id: { $in: syntheticUsers.map(user => user._id) }, username: new RegExp(`^qa_socket_${runId}_`) };
        try {
          await User.deleteMany(scope).maxTimeMS(5000);
          assert.equal(await User.countDocuments(scope).maxTimeMS(5000), 0);
        } catch {
          console.error('[chat-socket-load] Could not verify fixture account cleanup');
          process.exitCode = 1;
        }
      }
      await mongoose.disconnect().catch(() => {});
      if (managedBackendProcess && managedBackendProcess.exitCode === null && managedBackendProcess.signalCode === null) {
        managedBackendProcess.kill();
        await once(managedBackendProcess, 'exit', { signal: AbortSignal.timeout(5000) }).catch(() => { process.exitCode = 1; });
      }
      if (!process.exitCode) console.log(JSON.stringify(report, null, 2));
    });
}

module.exports = { getLoadTargets, verifyLoadTargetsReady, runSocketLoadWave, runReconnectWave };
