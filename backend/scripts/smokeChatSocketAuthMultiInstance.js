#!/usr/bin/env node
require('dotenv').config();

const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { fork } = require('node:child_process');
const mongoose = require('mongoose');
const { Server } = require('socket.io');
const { io: connectSocket } = require('socket.io-client');
const User = require('../models/User');
const generateToken = require('../utils/generateToken');
const chatSocket = require('../socket/chatSocket');
const { changeAccountPassword, SOCKET_AUTH_RECHECK_MS } = require('../services/chatSocketSessionService');

const connectDatabase = () => {
  if (!process.env.MONGODB_URI || process.env.NODE_ENV === 'production') throw new Error('An isolated non-production MongoDB is required');
  return mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
};
const fixtureName = id => `qa_socket_auth_${id}`;
const deadline = milliseconds => ({ signal: AbortSignal.timeout(milliseconds) });

const runWorker = async (accountId) => {
  assert.ok(process.send && mongoose.isValidObjectId(accountId));
  await connectDatabase();
  assert.ok(await User.exists({ _id: accountId, username: fixtureName(accountId) }));
  const server = http.createServer();
  const io = new Server(server, { transports: ['websocket'] });
  chatSocket(io);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening', deadline(10000));
  const find = User.find;
  process.on('message', async (action) => {
    try {
      if (action === 'disable-rechecks') {
        User.find = function (filter, ...args) {
          if (filter?._id?.$in) throw new Error('Synthetic recheck read failure');
          return find.call(this, filter, ...args);
        };
      } else if (action === 'rotate-twice') {
        const rotate = () => changeAccountPassword({ userId: accountId, passwordHash: 'synthetic-not-a-login-password', io });
        await Promise.all([rotate(), rotate()]);
      } else if (action === 'stop') {
        User.find = find;
        await new Promise(resolve => io.close(resolve));
        await mongoose.disconnect();
        process.disconnect();
        return;
      } else {
        throw new Error('Unknown test action');
      }
      process.send({ action });
    } catch {
      process.send({ action, failed: true });
    }
  });
  process.send({ port: server.address().port });
};

const run = async () => {
  await connectDatabase();
  const [account, control] = Array.from({ length: 2 }, () => new mongoose.Types.ObjectId());
  const users = [account, control];
  const children = [];
  const sockets = [];

  const start = async () => {
    const child = fork(__filename, ['--worker', String(account)], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    const exit = once(child, 'exit');
    children.push({ child, exit });
    const [{ port }] = await once(child, 'message', deadline(15000));
    assert.ok(Number.isInteger(port));
    return { child, port };
  };
  const request = async (worker, action) => {
    const completed = once(worker.child, 'message', deadline(10000));
    worker.child.send(action);
    assert.deepEqual((await completed)[0], { action });
  };
  const open = async (worker, userId, version = 0) => {
    const socket = connectSocket(`http://127.0.0.1:${worker.port}`, {
      auth: { token: generateToken(userId, version) }, reconnection: false, transports: ['websocket'],
    });
    sockets.push(socket);
    const result = await Promise.race([
      once(socket, 'connect', deadline(10000)).then(() => null),
      once(socket, 'connect_error', deadline(10000)).then(([error]) => error),
    ]);
    if (result) throw result;
    return socket;
  };
  const timeUntilClosed = (socket, startedAt, timeoutMs) => {
    const result = once(socket, 'disconnect', deadline(timeoutMs)).then(([reason]) => {
      assert.equal(reason, 'io server disconnect');
      return performance.now() - startedAt;
    });
    result.catch(() => {});
    return result;
  };

  try {
    await User.collection.insertMany(users.map(_id => ({ _id, username: fixtureName(_id), isActive: true, authVersion: 0 })));
    const [left, right] = await Promise.all([start(), start()]);
    assert.notEqual(left.child.pid, right.child.pid);
    const [leftOld, rightOld, leftControl, rightControl] = await Promise.all([
      open(left, account), open(right, account), open(left, control), open(right, control),
    ]);
    const startTime = performance.now();
    const grace = 2 * SOCKET_AUTH_RECHECK_MS;
    const localClosed = timeUntilClosed(leftOld, startTime, 10000);
    const remoteClosed = timeUntilClosed(rightOld, startTime, SOCKET_AUTH_RECHECK_MS + 12000);
    const unverifiedClosed = timeUntilClosed(leftControl, startTime, grace + 10000);
    await request(left, 'disable-rechecks');
    await request(left, 'rotate-twice');
    const localMs = await localClosed;
    assert.equal(leftControl.connected, true);
    await assert.rejects(() => open(right, account, 0), /Session expired/);
    const fresh = await open(right, account, 2);
    const remoteMs = await remoteClosed;
    const unverifiedMs = await unverifiedClosed;
    assert.ok(unverifiedMs >= grace - 5000);
    assert.equal(rightControl.connected, true);
    assert.equal(fresh.connected, true);
    console.log(`Two-process socket auth passed: local close ${Math.round(localMs)} ms, scheduled close ${Math.round(remoteMs)} ms, failed-recheck close ${Math.round(unverifiedMs)} ms.`);
  } finally {
    sockets.forEach(socket => socket.disconnect());
    try {
      await Promise.all(children.map(async ({ child, exit }) => {
        if (child.connected) child.send('stop', () => {});
        const timeout = setTimeout(() => child.kill(), 5000);
        try { await exit; } finally { clearTimeout(timeout); }
      }));
    } finally {
      try { await User.deleteMany({ _id: { $in: users }, username: { $in: users.map(fixtureName) } }); }
      finally { await mongoose.disconnect(); }
    }
  }
};

const [mode, accountId] = process.argv.slice(2);
(mode === '--worker' ? runWorker(accountId) : run()).catch(error => {
  console.error('[chat-socket-auth-multi-instance] Failed:', error.message);
  if (mode === '--worker') process.exit(1);
  process.exitCode = 1;
});
