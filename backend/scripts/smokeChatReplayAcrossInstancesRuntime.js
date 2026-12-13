#!/usr/bin/env node

const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { Server } = require('socket.io');
const { runChatReplayDrill } = require('./drillChatReplayAcrossInstances');

const fixtureId = digit => digit.repeat(24);
const senderToken = 'fixture-sender';
const recipientToken = 'fixture-recipient';
const state = {};
const socketServers = new Map();
const reset = (mode = 'ok') => Object.assign(state, { mode, accepted: null, deviceId: null, paused: false, reads: [], writes: 0, receipts: [] });

const respond = async (node, req, res) => {
  const url = new URL(req.url, 'http://fixture.test');
  const { pathname } = url;
  const send = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  assert.ok(!(state.paused && node === 'source'), 'Source must not be consulted after the pause');
  if (pathname === '/ready') return send(200, { status: 'ready', checks: { realtime: 'redis_ready' } });
  const token = req.headers.authorization;
  assert.ok([`Bearer ${senderToken}`, `Bearer ${recipientToken}`].includes(token));
  const sender = token === `Bearer ${senderToken}`;
  if (pathname === '/api/auth/me') {
    return send(200, { user: {
      _id: fixtureId(sender ? '1' : '2'), username: state.mode === 'wrong-account' && !sender ? 'regular_account' : `qa_replay_${sender ? 'alice' : 'bob'}`,
      emailNotifications: { newMessage: false }, linkedProviders: { telegram: false },
    } });
  }
  if (['POST', 'PUT'].includes(req.method)) state.writes += 1;
  if (pathname === '/api/chat-sync/device') {
    assert.equal(node, 'source');
    assert.equal(sender, false);
    assert.equal(req.method, 'POST');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    state.deviceId = JSON.parse(Buffer.concat(chunks)).deviceId;
    return send(200, { device: { _id: fixtureId('3') } });
  }
  if (pathname === '/api/messages') {
    assert.equal(sender, true);
    assert.equal(req.method, 'POST');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    assert.equal(body.receiverId, fixtureId('2'));
    if (node === 'source') {
      assert.equal(state.accepted, null);
      state.accepted = { ...body, _id: fixtureId('4'), sequence: 1, conversation: fixtureId('5') };
      for (const [name, io] of socketServers) {
        if (!io.of('/').sockets.size) continue;
        const cursor = state.mode === 'wrong-hint' && name === 'recovery' ? 102 : 101;
        state.receipts.push(new Promise((resolve, reject) => {
          io.timeout(1000).emit('chat:sync:available', { cursor }, (error, responses) => error ? reject(error) : resolve(responses));
        }));
      }
      return send(201, { data: state.accepted });
    }
    assert.ok(state.paused);
    assert.equal(body.clientMessageId, state.accepted.clientMessageId);
    assert.equal(body.content, state.accepted.content);
    return send(200, { idempotentReplay: true, data: { ...state.accepted, _id: state.mode === 'wrong-retry' ? fixtureId('6') : state.accepted._id } });
  }
  assert.equal(sender, false);
  assert.equal(req.headers['x-chat-device-id'], state.deviceId);
  if (pathname === '/api/chat-sync/cursor') {
    assert.equal(node, 'recovery');
    assert.equal(req.method, 'PUT');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    assert.deepEqual(JSON.parse(Buffer.concat(chunks)), { cursor: 101, catchupComplete: true });
    return send(200, { cursor: 101 });
  }
  assert.equal(pathname, '/api/chat-sync');
  const cursor = Number(url.searchParams.get('cursor'));
  assert.equal(url.searchParams.get('limit'), '2');
  state.reads.push([node, cursor]);
  const events = [];
  if (node === 'recovery' && cursor === 0 && (state.mode !== 'ok' || state.reads.length > 2)) {
    events.push({ cursor: 101, type: 'message.created', entityId: state.accepted._id, conversationId: state.accepted.conversation });
    if (state.mode === 'duplicate') events.push({ ...events[0], cursor: 102 });
  }
  return send(200, { events, pagination: { cursor, nextCursor: events.at(-1)?.cursor ?? cursor, hasMore: false } });
};

const start = async node => {
  const errors = [];
  const server = http.createServer((req, res) => respond(node, req, res).catch(error => {
    errors.push(error);
    res.writeHead(500).end();
  }));
  const io = new Server(server, { transports: ['websocket'] });
  socketServers.set(node, io);
  io.use((socket, next) => {
    const auth = socket.handshake.auth;
    next(auth.token === recipientToken && auth.deviceId === state.deviceId ? undefined : new Error('Unexpected fixture socket'));
  });
  io.on('connection', socket => socket.on('user:online', user => {
    socket.emit('users:online', user === fixtureId('2') ? [user] : []);
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { url: `http://127.0.0.1:${server.address().port}`, server, io, errors };
};

const run = async () => {
  const [source, recovery] = await Promise.all([start('source'), start('recovery')]);
  const invoke = (verifyRealtime = false) => runChatReplayDrill({
    sourceUrl: source.url, recoveryUrl: recovery.url, senderToken, recipientToken,
    verifyRealtime,
    afterAccept: async () => { assert.ok(state.accepted); state.paused = true; },
  });
  try {
    reset();
    const report = await invoke();
    assert.equal(report.recoveredMessages, 1);
    assert.deepEqual(state.reads, [['source', 0], ['recovery', 0], ['recovery', 0], ['recovery', 0], ['recovery', 101]]);
    assert.equal(state.writes, 4);
    for (const privateValue of [senderToken, recipientToken, state.deviceId, state.accepted._id, source.url]) {
      assert.ok(!JSON.stringify(report).includes(privateValue));
    }
    reset('wrong-retry');
    await assert.rejects(invoke(), /did not return the original ordered message/);
    reset('duplicate');
    await assert.rejects(invoke(), /single matching event/);
    reset('wrong-account');
    await assert.rejects(invoke(), /disposable qa_replay_/);
    assert.equal(state.writes, 0);
    reset();
    const realtime = await invoke(true);
    assert.equal(realtime.matchingSocketHints, 2);
    assert.ok(Number.isFinite(realtime.sendRequestToLastHintMs));
    assert.deepEqual(await Promise.all(state.receipts), [[{ status: 'received' }], [{ status: 'received' }]]);
    reset('wrong-hint');
    await assert.rejects(() => invoke(true), /Both realtime sockets must receive the matching durable replay hint/);
    assert.deepEqual(await Promise.all(state.receipts), [[{ status: 'received' }], [{ status: 'received' }]]);
    assert.equal(state.writes, 3, 'A mismatched realtime hint must not finish the acknowledgement check');
    assert.deepEqual([...source.errors, ...recovery.errors], []);
    console.log('Cross-instance replay drill checked idempotent retry, replay acknowledgement, and matching realtime hints on two loopback sockets; mismatched hints were refused. No database, broker or provider contacted.');
  } finally {
    await Promise.all([source, recovery].map(({ server, io }) => new Promise(resolve => {
      io.close(resolve);
      server.closeAllConnections();
    })));
  }
};

run().catch(error => { console.error(error); process.exitCode = 1; });
