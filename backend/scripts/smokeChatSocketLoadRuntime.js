#!/usr/bin/env node
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { once } = require('node:events');
const http = require('node:http');
const path = require('node:path');
const { Server } = require('socket.io');
const { getLoadTargets, verifyLoadTargetsReady, runSocketLoadWave, runReconnectWave } = require('./loadChatSockets');

const startFixture = async ({ wrongAudience = false } = {}) => {
  const server = http.createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(request.url === '/ready'
      ? { status: 'ready', checks: { realtime: wrongAudience ? 'development_memory' : 'redis_ready' } }
      : { status: 'ok' }));
  });
  const io = new Server(server, { transports: ['websocket'] });
  const devices = [];
  io.on('connection', socket => socket.once('user:online', userId => {
    devices.push(socket.handshake.auth.deviceId);
    socket.emit('users:online', wrongAudience ? ['other-fixture-user'] : [userId]);
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { io, url: `http://127.0.0.1:${server.address().port}`, devices };
};

const run = async () => {
  const invoke = (...args) => spawnSync(process.execPath, [path.join(__dirname, 'loadChatSockets.js'), ...args], {
    env: { ...process.env, NODE_ENV: 'test', CHAT_SOCKET_LOAD_MONGODB_URI: '', MONGODB_URI: 'mongodb://127.0.0.1:1/unused' },
    encoding: 'utf8', timeout: 10000,
  });
  const requireConfirmation = invoke();
  assert.equal(requireConfirmation.status, 1);
  assert.match(requireConfirmation.stderr, /--confirm-isolated/);
  const requireFixtureUri = invoke('--confirm-isolated');
  assert.equal(requireFixtureUri.status, 1);
  assert.match(requireFixtureUri.stderr, /CHAT_SOCKET_LOAD_MONGODB_URI/);
  assert.throws(() => getLoadTargets('http://stage.test'), /HTTPS or loopback/);
  assert.throws(() => getLoadTargets('https://fixture@stage.test'), /without credentials/);
  assert.throws(() => getLoadTargets('https://stage.test', 'https://stage.test:443/'), /must be distinct/);

  const [left, right, denied] = await Promise.all([startFixture(), startFixture(), startFixture({ wrongAudience: true })]);
  const sockets = new Set();
  const options = { concurrency: 2, timeoutMs: 3000, sockets };
  const fixtures = Array.from({ length: 5 }, (_, index) => ({
    targetIndex: index % 2,
    userId: `fixture-user-${index % 3}`,
    token: 'synthetic-token',
    deviceId: `fixture-device-${index}`,
  }));
  try {
    const targets = getLoadTargets(left.url, right.url);
    await verifyLoadTargetsReady(targets);
    await assert.rejects(verifyLoadTargetsReady([left.url, denied.url]), /ready with Redis/);
    const initial = await runSocketLoadWave(targets, fixtures, options);
    assert.deepEqual(initial.stats.map(target => target.sockets), [3, 2]);
    assert.ok(initial.stats.every(target => target.p50Ms >= 0 && target.p50Ms <= target.p95Ms && target.p95Ms <= target.p99Ms));
    assert.equal(sockets.size, 5);
    const survivorIds = initial.results.filter(result => result.fixture.targetIndex === 1).map(result => result.socket.id);
    const recovered = await runReconnectWave(targets, initial, options);
    assert.deepEqual(recovered.stats.map(target => target.sockets), [0, 3]);
    assert.equal(recovered.stats[0].p95Ms, null);
    assert.ok(survivorIds.every(id => [...sockets].some(socket => socket.id === id && socket.connected)));
    assert.equal(sockets.size, 5);
    assert.deepEqual(left.devices.sort(), ['fixture-device-0', 'fixture-device-2', 'fixture-device-4']);
    assert.deepEqual(right.devices.sort(), fixtures.map(fixture => fixture.deviceId).sort());
    await assert.rejects(runSocketLoadWave([denied.url], fixtures.slice(0, 1), options), /wrong presence audience/);
    assert.equal(sockets.size, 5);
    console.log('Chat socket load fixture: Redis-ready guard, per-target timing, reconnect wave, survivor sessions, and presence audience passed. No Redis or MongoDB contacted.');
  } finally {
    sockets.forEach(socket => socket.disconnect());
    await Promise.all([left, right, denied].map(fixture => new Promise(resolve => fixture.io.close(resolve))));
    assert.equal(sockets.size, 0);
  }
};

run().catch(error => { console.error(error); process.exitCode = 1; });
