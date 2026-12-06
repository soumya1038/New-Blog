#!/usr/bin/env node
const assert = require('node:assert/strict');
const { fork, spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { mkdir, mkdtemp, stat } = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const mongoose = require('mongoose');
const { prepareChatFixtureIndexes } = require('./prepareChatCiDatabase');

const loopback = '127.0.0.1';
const fixtureOutboxLeaseMs = 5000;
const databaseOptions = {
  autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 18000, socketTimeoutMS: 10000,
  writeConcern: { w: 'majority', journal: true, wtimeoutMS: 5000 },
};

const runHttpWorker = async () => {
  const uri = process.env.CHAT_FIXTURE_REPLICA_URI;
  assert.ok(process.send && process.env.NODE_ENV === 'test'
    && /^mongodb:\/\/(?:localhost:\d+,){2}localhost:\d+\/chat_failover\?replicaSet=chat_[a-f0-9]{12}$/.test(uri),
  'Only the parent-owned loopback replica set is allowed');
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/messages', require('../routes/messageRoutes'));
  app.use('/api/chat-sync', require('../routes/chatSyncRoutes'));
  await mongoose.connect(uri, databaseOptions);
  const server = app.listen(0, loopback);
  await once(server, 'listening');
  const { startChatOutboxProcessor, stopChatOutboxProcessor } = require('../services/chatOutboxProcessor');
  const ChatOutboxEvent = require('../models/ChatOutboxEvent');
  process.once('message', ({ pauseAfterClaim }) => {
    const findOneAndUpdate = ChatOutboxEvent.findOneAndUpdate;
    ChatOutboxEvent.findOneAndUpdate = function (...args) {
      ChatOutboxEvent.findOneAndUpdate = findOneAndUpdate;
      const query = findOneAndUpdate.apply(this, args);
      const exec = query.exec;
      query.exec = async function (...execArgs) {
        const event = await exec.apply(this, execArgs);
        process.send({ firstPollClaimed: Boolean(event) });
        // Pause only after the real claim write, so killing this process leaves a lease in MongoDB.
        if (pauseAfterClaim && event) await new Promise(() => {});
        return event;
      };
      return query;
    };
    startChatOutboxProcessor();
  });
  process.once('disconnect', () => {
    stopChatOutboxProcessor();
    server.close();
    mongoose.disconnect().catch(() => { process.exitCode = 1; });
  });
  process.send({ port: server.address().port });
};

const until = async (check, message) => {
  const deadline = performance.now() + 25000;
  while (performance.now() < deadline) {
    const result = await check();
    if (result) return result;
    await wait(200);
  }
  throw new Error(typeof message === 'function' ? message() : message);
};

const reservePorts = async () => {
  const servers = Array.from({ length: 3 }, () => net.createServer().listen(0, loopback));
  try {
    await Promise.all(servers.map(server => once(server, 'listening')));
    return servers.map(server => server.address().port);
  } finally {
    await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
  }
};

const run = async () => {
  const binary = process.env.CHAT_TEST_MONGOD_BIN;
  if (process.env.NODE_ENV === 'production' || !process.argv.includes('--confirm-local')
    || !binary || !path.isAbsolute(binary) || !(await stat(binary)).isFile()) {
    throw new Error('Pass --confirm-local and set CHAT_TEST_MONGOD_BIN to a verified local mongod binary');
  }
  process.env.NODE_ENV = 'test';
  process.env.ENCRYPTION_KEY = randomBytes(32).toString('hex');
  process.env.DEVICE_ID_HASH_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRE = '1h';
  process.env.CHAT_PHASE2_PUSH_ENABLED = 'false';
  process.env.CHAT_PHASE9_OPERATIONAL_TELEMETRY_ENABLED = 'false';
  process.env.CHAT_PHASE9_SYNC_COMPLETION_EVIDENCE_ENABLED = 'false';
  const User = require('../models/User');
  const Message = require('../models/Message');
  const ChatOutboxEvent = require('../models/ChatOutboxEvent');
  const SyncEvent = require('../models/SyncEvent');
  const DeviceSession = require('../models/DeviceSession');
  const { sendDirectTextCommand } = require('../services/orderedMessageCommandService');
  const generateToken = require('../utils/generateToken');

  const root = await mkdtemp(path.join(os.tmpdir(), 'lekhon-chat-failover-'));
  const replica = `chat_${randomBytes(6).toString('hex')}`;
  const members = [];
  const httpWorkers = [];
  const stop = async member => {
    if (!member.exited) {
      member.child.kill('SIGKILL');
      await until(() => member.exited, 'Owned fixture process did not exit');
    }
  };
  const startHttp = async uri => {
    const child = fork(__filename, ['--http-worker'], {
      cwd: root, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      env: {
        SystemRoot: process.env.SystemRoot, NODE_ENV: 'test', CHAT_FIXTURE_REPLICA_URI: uri,
        JWT_SECRET: process.env.JWT_SECRET, ENCRYPTION_KEY: process.env.ENCRYPTION_KEY,
        DEVICE_ID_HASH_SECRET: process.env.DEVICE_ID_HASH_SECRET, CHAT_ORDERED_COMMANDS_ENABLED: 'true',
        EMAIL_NOTIFY_NEW_MESSAGES: 'false', CHAT_PHASE2_PUSH_ENABLED: 'false',
        CHAT_OUTBOX_LOCK_MS: String(fixtureOutboxLeaseMs), CHAT_OUTBOX_INTERVAL_MS: '1000',
      },
    });
    const worker = { child, exited: false };
    httpWorkers.push(worker);
    child.once('exit', () => { worker.exited = true; });
    child.once('error', () => { worker.exited = true; });
    const [{ port }] = await once(child, 'message', { signal: AbortSignal.timeout(15000) });
    assert.ok(Number.isInteger(port));
    worker.origin = `http://${loopback}:${port}`;
    return worker;
  };
  const start = async (member, initialized = false) => {
    assert.equal(member.exited, true);
    await member.client?.close();
    const { directory, port } = member;
    member.child = spawn(binary, [
      '--dbpath', directory, '--logpath', path.join(directory, 'mongod.log'), '--logappend', '--bind_ip', loopback,
      '--port', String(port), '--replSet', replica, '--oplogSize', '64',
      '--setParameter', 'diagnosticDataCollectionEnabled=false',
    ], { stdio: 'ignore', windowsHide: true });
    member.error = null;
    member.exited = false;
    member.child.once('error', error => { member.error = error; member.exited = true; });
    member.child.once('exit', () => { member.exited = true; });
    member.client = new mongoose.mongo.MongoClient(`mongodb://${loopback}:${port}/admin?directConnection=true`, {
      serverSelectionTimeoutMS: 800, socketTimeoutMS: 3000,
    });
    let connectError;
    await until(async () => {
      if (member.exited) throw member.error || new Error('MongoDB fixture stopped during startup');
      let hello;
      try {
        await member.client.connect();
        hello = await member.client.db('admin').command({ hello: 1 });
      } catch (error) {
        connectError = error.message;
        return false;
      }
      const status = await member.client.db('admin').command({ serverStatus: 1 });
      assert.equal(Number(status.pid), member.child.pid, 'Refusing to initialize an unowned database');
      assert.equal(hello.setName, initialized ? replica : undefined);
      if (!initialized) assert.equal(hello.isreplicaset, true);
      return true;
    }, () => `MongoDB fixture connection failed: ${connectError || 'no ready response'}`);
  };
  console.log(`Disposable fixture logs: ${root}`);
  try {
    for (const [index, port] of (await reservePorts()).entries()) {
      const directory = path.join(root, `member-${index}`);
      await mkdir(directory);
      members.push({ directory, port, host: `localhost:${port}`, exited: true });
    }
    await Promise.all(members.map(member => start(member)));
    await members[0].client.db('admin').command({ replSetInitiate: {
      _id: replica, members: members.map((member, _id) => ({ _id, host: member.host })),
    } });
    const readStates = () => Promise.all(members.filter(member => !member.exited).map(async member => {
      const hello = await member.client.db('admin').command({ hello: 1 });
      return { member, primary: hello.setName === replica && hello.isWritablePrimary === true,
        secondary: hello.setName === replica && hello.secondary === true };
    }));
    await until(async () => (await readStates()).filter(state => state.primary || state.secondary).length === 3,
      'Replica fixture did not become healthy');
    console.log('Three owned replica-set members became healthy');
    const uri = `mongodb://${members.map(member => member.host).join(',')}/chat_failover?replicaSet=${replica}`;
    await mongoose.connect(uri, databaseOptions);
    await prepareChatFixtureIndexes();
    const [sender, recipient] = Array.from({ length: 2 }, () => new mongoose.Types.ObjectId());
    await User.collection.insertMany([
      { _id: sender, username: 'qa_failover_sender', authVersion: 0, isActive: true },
      { _id: recipient, username: 'qa_failover_recipient', authVersion: 0, isActive: true },
    ]);
    const [source, survivor] = await Promise.all([startHttp(uri), startHttp(uri)]);
    assert.notEqual(source.child.pid, survivor.child.pid);
    assert.notEqual(source.origin, survivor.origin);
    const deviceId = 'qa-replica-failover-device';
    const senderToken = generateToken(sender);
    const recipientToken = generateToken(recipient);
    const request = async (worker, endpoint, { token = recipientToken, method = 'GET', body, status = 200 } = {}) => {
      const response = await fetch(`${worker.origin}${endpoint}`, {
        method, signal: AbortSignal.timeout(5000), redirect: 'error',
        headers: { authorization: `Bearer ${token}`, 'X-Chat-Device-ID': deviceId, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      assert.equal(response.status, status, `${method} ${endpoint} returned an unexpected status`);
      return response.json();
    };
    const feed = cursor => request(survivor, `/api/chat-sync?cursor=${cursor}&limit=10`);
    const acknowledge = cursor => request(survivor, '/api/chat-sync/cursor', { method: 'PUT', body: { cursor } });
    const send = clientMessageId => sendDirectTextCommand({
      senderId: sender, receiverId: recipient, clientMessageId, content: 'Synthetic replica recovery message',
    });
    const findOutbox = message => ChatOutboxEvent.findOne({ aggregateId: message._id, eventType: 'message.created' }).lean();
    const waitForPublication = message => until(async () => {
      const event = await findOutbox(message);
      return event?.status === 'published' && event;
    }, 'Scheduled outbox worker did not publish the event');
    const firstPoll = async (worker, pauseAfterClaim) => {
      const reply = once(worker.child, 'message', { signal: AbortSignal.timeout(5000) });
      worker.child.send({ pauseAfterClaim });
      return (await reply)[0].firstPollClaimed;
    };
    await request(source, '/api/chat-sync/device', { method: 'POST', body: { deviceId } });
    assert.deepEqual((await feed(0)).events, []);
    const payload = { receiverId: String(recipient), clientMessageId: 'qa-failover:before', content: 'Synthetic replica recovery message' };
    const sendHttp = (worker, status) => request(worker, '/api/messages', { token: senderToken, method: 'POST', body: payload, status });
    const { data: firstMessage } = await sendHttp(source, 201);
    assert.equal(firstMessage.clientMessageId, payload.clientMessageId);
    assert.equal(await firstPoll(source, true), true);
    const claim = await findOutbox(firstMessage);
    assert.equal(claim.status, 'processing');
    assert.equal(claim.attempts, 1);
    assert.equal(await firstPoll(survivor, false), false, 'Survivor must not steal the live lease');
    assert.deepEqual((await feed(0)).events, [], 'The claimed event is not yet visible in replay');
    const crashedAt = performance.now();
    await stop(source);
    const published = await waitForPublication(firstMessage);
    const outboxTakeoverMs = Math.round(performance.now() - crashedAt);
    assert.equal(published.attempts, 2);
    assert.ok(published.publishedAt.getTime() - claim.lockedAt.getTime() >= fixtureOutboxLeaseMs);
    assert.equal(await SyncEvent.countDocuments({ sourceOutboxEvent: claim._id }), 2);
    const [before] = (await feed(0)).events;
    assert.equal(String(before.entityId), firstMessage._id);
    assert.equal((await acknowledge(before.cursor)).cursor, before.cursor);

    const primary = (await readStates()).find(state => state.primary)?.member;
    assert.ok(primary && !primary.exited);
    const startedAt = performance.now();
    await stop(primary);
    const interrupted = Promise.allSettled([send('qa-failover:before'), send('qa-failover:during')]);
    const replacement = await until(async () => (await readStates()).find(state => state.primary)?.member,
      'Surviving MongoDB members did not elect a primary');
    const electionMs = Math.round(performance.now() - startedAt);
    assert.notEqual(replacement, primary);
    const attempted = await interrupted;
    const retried = await send('qa-failover:before');
    const fresh = await send('qa-failover:during');
    assert.equal(retried.idempotentReplay, true);
    assert.equal(String(retried.message._id), firstMessage._id);
    const retriedOnSurvivor = await sendHttp(survivor, 200);
    assert.equal(retriedOnSurvivor.idempotentReplay, true);
    assert.equal(retriedOnSurvivor.data._id, firstMessage._id);
    assert.equal((await DeviceSession.findOne({ user: recipient }).select('syncCursor').lean()).syncCursor, before.cursor);
    for (const [index, expected] of [retried, fresh].entries()) {
      if (attempted[index].status === 'fulfilled') assert.equal(String(attempted[index].value.message._id), String(expected.message._id));
    }
    await waitForPublication(fresh.message);
    const recovered = (await feed(0)).events;
    assert.deepEqual(recovered.map(event => String(event.entityId)), [firstMessage._id, String(fresh.message._id)]);
    assert.equal(recovered[0].cursor, before.cursor);
    const second = (await feed(before.cursor)).events;
    assert.equal(second.length, 1);
    assert.equal(second[0].cursor, recovered[1].cursor);
    assert.ok(second[0].cursor > before.cursor);
    assert.equal((await acknowledge(second[0].cursor)).cursor, second[0].cursor);
    assert.deepEqual((await feed(second[0].cursor)).events, []);

    const remainingSecondary = (await readStates()).find(state => state.secondary)?.member;
    assert.ok(remainingSecondary && remainingSecondary !== replacement);
    await stop(remainingSecondary);
    await until(async () => {
      const states = await readStates();
      return states.length === 1 && states[0].member === replacement && states[0].secondary && !states[0].primary;
    }, 'Expected the lone MongoDB member to step down without a majority');
    console.log('MongoDB quorum lost; checking that a new send is not acknowledged');
    const rejectedSendStartedAt = performance.now();
    const noQuorumError = await send('qa-failover:no-quorum').then(() => {
      assert.fail('A send was acknowledged with no writable primary');
    }, error => error);
    const noQuorumFailure = noQuorumError.name === 'MongooseError'
      && /buffering timed out after \d+ms\b/.test(noQuorumError.message)
      ? 'mongoose_buffer_timeout' : noQuorumError.name === 'MongoServerSelectionError' ? 'mongo_server_selection_timeout' : null;
    assert.ok(noQuorumFailure, `Unexpected no-quorum failure: ${noQuorumError.name}: ${noQuorumError.message}`);
    const noQuorumFailureMs = Math.round(performance.now() - rejectedSendStartedAt);

    const restoreStartedAt = performance.now();
    await start(remainingSecondary, true);
    await until(async () => (await readStates()).some(state => state.primary), 'No primary after restoring the second member');
    const quorumRestoreMs = Math.round(performance.now() - restoreStartedAt);
    const afterQuorum = await send('qa-failover:no-quorum');
    assert.equal(afterQuorum.idempotentReplay, false);
    await waitForPublication(afterQuorum.message);
    const [last] = (await feed(second[0].cursor)).events;
    assert.equal(String(last.entityId), String(afterQuorum.message._id));
    assert.ok(last.cursor > second[0].cursor);
    assert.equal((await acknowledge(last.cursor)).cursor, last.cursor);
    assert.deepEqual((await feed(last.cursor)).events, []);
    const finalFeed = (await feed(0)).events;
    assert.deepEqual(finalFeed.map(event => event.cursor), [...recovered.map(event => event.cursor), last.cursor]);
    assert.deepEqual(finalFeed.map(event => String(event.entityId)),
      [...recovered.map(event => String(event.entityId)), String(afterQuorum.message._id)]);
    const scope = { conversation: firstMessage.conversation };
    const messages = await Message.find(scope).select('sequence').sort({ sequence: 1 }).lean();
    assert.deepEqual(messages.map(message => message.sequence), [1, 2, 3]);
    assert.equal(await ChatOutboxEvent.countDocuments(scope), 3);
    assert.equal(await SyncEvent.countDocuments(scope), 6);
    return { result: 'local HTTP, scheduled outbox and three-member MongoDB recovery passed', httpWorkers: httpWorkers.length, outboxTakeoverMs, electionMs,
      sendAttemptsStartedAfterStop: attempted.length, returnedOnFirstAttempt: attempted.filter(result => result.status === 'fulfilled').length,
      noQuorumFailure, noQuorumFailureMs, quorumRestoreMs, messages: 3, outboxEvents: 3, replayRows: 6 };
  } finally {
    await Promise.all(httpWorkers.map(stop));
    await Promise.allSettled([mongoose.disconnect(), ...members.map(member => member.client?.close())]);
    await Promise.all(members.map(stop));
  }
};

const isWorker = process.argv.includes('--http-worker');
(isWorker ? runHttpWorker() : run().then(report => console.log(JSON.stringify(report)))).catch(error => {
  console.error('[chat-local-failover] Failed:', error.message);
  if (isWorker) process.exit(1);
  process.exitCode = 1;
});
