#!/usr/bin/env node
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { Server } = require('socket.io');
const { io: connectSocket } = require('socket.io-client');

process.env.JWT_SECRET = 'synthetic-socket-signing-key-for-local-probe-only';
process.env.JWT_EXPIRE = '5m';
process.env.DEVICE_ID_HASH_SECRET = 'synthetic-device-hash-key-for-local-probe-only';
process.env.ENCRYPTION_KEY = 'synthetic-encryption-key-for-local-probe-only';
const User = require('../models/User');
const DeviceSession = require('../models/DeviceSession');
const chatSocket = require('../socket/chatSocket');
const generateToken = require('../utils/generateToken');
const { hashDeviceId } = require('../utils/deviceIdentity');
const { revalidateSocketSessions, SOCKET_AUTH_RECHECK_MS } = require('../services/chatSocketSessionService');

const id = n => String(n).repeat(24);
const query = result => {
  const chain = { select: () => chain, lean: () => chain, read: mode => { assert.equal(mode, 'primary'); return chain; }, maxTimeMS: async () => result() };
  return chain;
};
const signalled = () => ({ signal: AbortSignal.timeout(5000) });

const run = async () => {
  const [account, otherAccount] = [id(1), id(2)];
  const byId = user => ({ _id: String(user), authVersion: 0, isActive: true });
  const revokedId = 'synthetic-revoked-device';
  const revokedHash = hashDeviceId(revokedId);
  const revoked = [];
  const lookups = [];
  let deviceReadFailure = false;
  const match = (filter, row) => String(filter.user) === row.user && filter.deviceIdHash === row.deviceIdHash;
  const originals = [User.findById, User.find, DeviceSession.exists, DeviceSession.find];
  User.findById = user => query(() => byId(user));
  User.find = filter => query(() => filter._id.$in.map(byId));
  DeviceSession.exists = filter => query(() => revoked.find(row => match(filter, row)));
  DeviceSession.find = filter => query(() => {
    assert.deepEqual(filter.revokedAt, { $ne: null });
    lookups.push(filter.$or);
    if (deviceReadFailure) throw new Error('Synthetic device store unavailable');
    return revoked.filter(row => filter.$or.some(pair => match(pair, row)));
  });

  const servers = [];
  const clients = [];
  const start = async () => {
    const server = http.createServer();
    const io = new Server(server, { transports: ['websocket'] });
    servers.push(io);
    chatSocket(io);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening', signalled());
    return { io, url: `http://127.0.0.1:${server.address().port}` };
  };
  const open = async (instance, accountId, deviceId) => {
    const client = connectSocket(instance.url, {
      auth: { token: generateToken(accountId), deviceId }, reconnection: false, transports: ['websocket'],
    });
    clients.push(client);
    await Promise.race([
      once(client, 'connect', signalled()),
      once(client, 'connect_error', signalled()).then(([error]) => { throw error; }),
    ]);
    return client;
  };
  const expectClosed = client => {
    const result = once(client, 'disconnect', signalled());
    result.catch(() => {});
    return result;
  };

  try {
    const [left, right] = await Promise.all([start(), start()]);
    const [sameA, sameB, sameC, secondDevice, other, legacy] = await Promise.all([
      open(left, account, revokedId), open(left, account, revokedId), open(right, account, revokedId),
      open(left, account, 'synthetic-different-device'), open(right, otherAccount, revokedId), open(right, account),
    ]);
    const closures = [sameA, sameB, sameC].map(expectClosed);
    revoked.push({ user: account, deviceIdHash: revokedHash });
    await Promise.all([revalidateSocketSessions(left.io, 1000), revalidateSocketSessions(right.io, 1000)]);
    assert.deepEqual((await Promise.all(closures)).map(([reason]) => reason), Array(3).fill('io server disconnect'));
    const leftPairs = lookups.find(batch => batch.some(pair => pair.deviceIdHash === hashDeviceId('synthetic-different-device')));
    assert.equal(leftPairs.filter(pair => pair.user === account && pair.deviceIdHash === revokedHash).length, 1);
    assert.equal(left.io.sockets.adapter.rooms.has(`device:${account}:${revokedHash}`), false);
    assert.equal(right.io.sockets.adapter.rooms.has(`device:${account}:${revokedHash}`), false);
    assert.ok([secondDevice, other, legacy].every(client => client.connected));
    await assert.rejects(open(left, account, revokedId), /Chat device unavailable/);

    const otherServer = right.io.sockets.sockets.get(other.id);
    const legacyServer = right.io.sockets.sockets.get(legacy.id);
    otherServer.deviceCheckedAt -= 1000;
    legacyServer.authCheckedAt -= 1000;
    const oldDeviceTime = otherServer.deviceCheckedAt;
    const oldLegacyTime = legacyServer.authCheckedAt;
    deviceReadFailure = true;
    await assert.rejects(revalidateSocketSessions(right.io, 1000), /Synthetic device store unavailable/);
    assert.equal(otherServer.deviceCheckedAt, oldDeviceTime);
    assert.ok(legacyServer.authCheckedAt > oldLegacyTime);
    const expired = expectClosed(other);
    otherServer.deviceCheckedAt -= 2 * SOCKET_AUTH_RECHECK_MS;
    const priorLookups = lookups.length;
    await revalidateSocketSessions(right.io, 1000);
    assert.equal((await expired)[0], 'io server disconnect');
    assert.equal(lookups.length, priorLookups, 'Legacy-only node must not read the device collection');
    assert.equal(legacy.connected, true);

    deviceReadFailure = false;
    const simulated = Array.from({ length: 251 }, (_, index) => ({
      userId: account, deviceIdHash: String(index).padStart(64, '0'), authVersion: 0, connected: true,
      authExpiresAt: Date.now() + 60000, authCheckedAt: performance.now(), deviceCheckedAt: performance.now(),
      disconnect: () => assert.fail('Healthy synthetic socket was disconnected'),
    }));
    await revalidateSocketSessions({ sockets: { sockets: simulated } }, 1000);
    assert.deepEqual(lookups.slice(-2).map(batch => batch.length), [250, 1]);
    console.log('Chat device revalidation verified authenticated loopback disconnects, pair scoping, bounded batches, and failed-read expiry with model fixtures. No database or Redis contacted.');
  } finally {
    clients.forEach(client => client.disconnect());
    await Promise.all(servers.map(io => new Promise(resolve => io.close(resolve))));
    [User.findById, User.find, DeviceSession.exists, DeviceSession.find] = originals;
  }
};

run().catch(error => { console.error(error); process.exitCode = 1; });
