#!/usr/bin/env node

const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const { EventEmitter, once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { Server } = require('socket.io');
const { io: connectSocket } = require('socket.io-client');
const {
  closeRealtimeInfrastructure, createRealtimeAdapter, createRealtimePublisher, getRealtimeInfrastructureStatus, initializeRealtimeInfrastructure,
  presenceStore, PRESENCE_IN_FLIGHT_LIMIT, REALTIME_PUBLISH_QUEUE_LIMIT,
} = require('../services/realtimeInfrastructure');

const waitUntil = async (predicate, message) => {
  const deadline = performance.now() + 5000;
  while (!predicate()) {
    assert.ok(performance.now() < deadline, message);
    await sleep(20);
  }
};

const run = async () => {
  process.env.NODE_ENV = 'test';
  delete process.env.REDIS_URL;
  const io = new Server();
  const memoryAdapter = io.sockets.adapter;
  assert.equal((await initializeRealtimeInfrastructure(io)).mode, 'memory');
  assert.deepEqual(getRealtimeInfrastructureStatus(), { ready: true, status: 'development_memory' });
  process.env.NODE_ENV = 'production';
  assert.equal(getRealtimeInfrastructureStatus().ready, false);
  await assert.rejects(() => initializeRealtimeInfrastructure(io), /REDIS_URL is required/);
  process.env.REDIS_URL = 'not-a-redis-url-fixture';
  await assert.rejects(() => initializeRealtimeInfrastructure(io), {
    code: 'REALTIME_REDIS_STARTUP_FAILED', message: 'Realtime Redis startup failed',
  });

  // This fixture acknowledges Redis commands but does not deliver Pub/Sub events.
  const sockets = new Set();
  let accepted = 0;
  let respondToHandshake = false;
  let subscriptionMode = 'ack';
  let subscriberTransport;
  const heldSubscriptions = [];
  const releaseSubscriptions = () => heldSubscriptions.splice(0).forEach(reply => reply());
  let stallPublications = false;
  let publicationCount = 0;
  let pingCount = 0;
  let stalledTransport;
  let publisher;
  const server = net.createServer(socket => {
    accepted += 1;
    sockets.add(socket);
    socket.on('error', () => {});
    socket.once('close', () => sockets.delete(socket));
    let pending = '';
    socket.on('data', data => {
      if (!respondToHandshake) return;
      pending += data.toString('ascii');
      while (pending) {
        const parts = pending.split('\r\n');
        const fields = Number(parts[0].slice(1)) * 2 + 1;
        if (!Number.isSafeInteger(fields) || fields < 3 || parts.length <= fields) return;
        pending = parts.slice(fields).join('\r\n');
        const command = parts[2].toUpperCase();
        if (command === 'PUBLISH') {
          publicationCount += 1;
          if (!stallPublications && socket !== stalledTransport) socket.write(':1\r\n');
        } else if (command === 'PING') {
          pingCount += 1;
          if (socket !== stalledTransport) socket.write('+PONG\r\n');
        } else if (/^(P?SUBSCRIBE|P?UNSUBSCRIBE)$/.test(command)) {
          subscriberTransport = socket;
          if (subscriptionMode === 'deny') {
            socket.write('-NOPERM synthetic subscription denial\r\n');
            continue;
          }
          const verb = command.toLowerCase();
          let reply = '';
          for (let i = 4; i < fields; i += 2) {
            const channel = parts[i];
            reply += `>3\r\n$${verb.length}\r\n${verb}\r\n$${channel.length}\r\n${channel}\r\n:1\r\n`;
          }
          if (subscriptionMode === 'hold') heldSubscriptions.push(() => socket.write(reply));
          else socket.write(reply);
        } else {
          socket.write(command === 'HELLO' ? '%1\r\n+proto\r\n:3\r\n' : '+OK\r\n');
        }
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  process.env.REDIS_URL = `redis://127.0.0.1:${server.address().port}`;
  process.env.CHAT_REALTIME_REDIS_STARTUP_TIMEOUT_MS = '1000';

  try {
    const start = performance.now();
    await assert.rejects(() => initializeRealtimeInfrastructure(io), { code: 'REALTIME_REDIS_STARTUP_TIMEOUT' });
    assert.ok(performance.now() - start < 5000, 'Stalled handshakes exceeded the bounded startup window');
    assert.equal(accepted, 3);
    assert.equal(io.sockets.adapter, memoryAdapter);
    assert.equal(getRealtimeInfrastructureStatus().ready, false);
    await waitUntil(() => sockets.size === 0, 'Stalled startup sockets were not cleaned up');

    respondToHandshake = true;
    subscriptionMode = 'deny';
    await assert.rejects(() => initializeRealtimeInfrastructure(new Server()), {
      code: 'REALTIME_REDIS_STARTUP_FAILED', message: 'Realtime Redis startup failed',
    });
    assert.equal(getRealtimeInfrastructureStatus().ready, false);
    await waitUntil(() => sockets.size === 0, 'Denied subscription sockets were not cleaned up');

    subscriptionMode = 'hold';
    await assert.rejects(() => initializeRealtimeInfrastructure(new Server()), { code: 'REALTIME_REDIS_STARTUP_TIMEOUT' });
    assert.equal(heldSubscriptions.splice(0).length, 2, 'The deadline did not cover both sent subscription commands');
    assert.equal(getRealtimeInfrastructureStatus().ready, false);
    await waitUntil(() => sockets.size === 0, 'Stalled subscription sockets were not cleaned up');

    process.env.CHAT_REALTIME_REDIS_STARTUP_TIMEOUT_MS = '5000';
    const starting = initializeRealtimeInfrastructure(io);
    starting.catch(() => {});
    await waitUntil(() => heldSubscriptions.length === 2, 'Both initial Redis subscription commands did not reach the broker');
    assert.equal(getRealtimeInfrastructureStatus().ready, false);
    heldSubscriptions.shift()();
    await sleep(30);
    assert.equal(getRealtimeInfrastructureStatus().ready, false, 'A single subscription acknowledgment enabled readiness');
    releaseSubscriptions();
    assert.equal((await starting).mode, 'redis');
    assert.deepEqual(getRealtimeInfrastructureStatus(), { ready: true, status: 'redis_ready' });
    const installedAdapter = io.sockets.adapter;
    subscriberTransport.destroy();
    await waitUntil(() => !getRealtimeInfrastructureStatus().ready, 'A lost Redis connection did not revoke readiness');
    await waitUntil(() => heldSubscriptions.length === 2, 'Redis client did not reissue subscriptions after disconnect');
    assert.equal(getRealtimeInfrastructureStatus().ready, false, 'Readiness returned before resubscription acknowledgments');
    subscriptionMode = 'ack';
    releaseSubscriptions();
    await waitUntil(() => getRealtimeInfrastructureStatus().ready, 'Connections did not restore transport readiness');
    assert.equal(io.sockets.adapter, installedAdapter);
    await closeRealtimeInfrastructure();
    assert.deepEqual(getRealtimeInfrastructureStatus(), { ready: false, status: 'redis_unavailable' });
    console.log('Realtime Redis startup deadline, denied and delayed subscriptions, socket cleanup, and subscription recovery passed with a loopback wire fixture.');

    await waitUntil(() => sockets.size === 0, 'Initial fixture connections did not close');
    publisher = createRealtimePublisher({ url: process.env.REDIS_URL });
    publisher.on('error', () => {});
    await publisher.connect();
    const transport = sockets.values().next().value;
    stallPublications = true;
    const batch = Array.from({ length: REALTIME_PUBLISH_QUEUE_LIMIT + 20 }, () => publisher.publish('fixture', 'synthetic'));
    assert.ok((await Promise.all(batch.slice(REALTIME_PUBLISH_QUEUE_LIMIT))).every(value => value === 0));
    await waitUntil(() => publicationCount === REALTIME_PUBLISH_QUEUE_LIMIT, 'Unexpected number of commands reached the stalled broker');
    transport.write(':1\r\n'.repeat(REALTIME_PUBLISH_QUEUE_LIMIT));
    assert.ok((await Promise.all(batch.slice(0, REALTIME_PUBLISH_QUEUE_LIMIT))).every(value => value === 1));

    const interrupted = publisher.publish('fixture', 'before-disconnect');
    await waitUntil(() => publicationCount === REALTIME_PUBLISH_QUEUE_LIMIT + 1, 'Pending publication did not reach the broker');
    respondToHandshake = false;
    transport.destroy();
    await waitUntil(() => !publisher.isReady, 'Publisher remained ready after socket loss');
    assert.equal(await interrupted, 0);
    assert.ok((await Promise.all(Array.from({ length: 100 }, () => publisher.publish('fixture', 'offline')))).every(value => value === 0));
    const subscriber = new EventEmitter();
    for (const method of ['pSubscribe', 'subscribe']) subscriber[method] = async () => {};
    for (const method of ['pUnsubscribe', 'unsubscribe']) subscriber[method] = async () => { throw new Error('Synthetic unsubscribe failure'); };
    const localServer = http.createServer();
    const channels = new Server(localServer, { transports: ['websocket'] });
    channels.adapter(createRealtimeAdapter(publisher, subscriber));
    localServer.listen(0, '127.0.0.1');
    await once(localServer, 'listening');
    const client = connectSocket(`http://127.0.0.1:${localServer.address().port}`, { reconnection: false, transports: ['websocket'] });
    try {
      await once(client, 'connect', { signal: AbortSignal.timeout(5000) });
      let receivedLocally = false;
      client.on('fixture:receipt', (payload, acknowledge) => {
        receivedLocally = payload === 'synthetic';
        acknowledge('received');
      });
      await assert.rejects(() => channels.timeout(200).emitWithAck('fixture:receipt', 'synthetic'), /timed out/);
      assert.equal(receivedLocally, true);
    } finally {
      client.disconnect();
      await new Promise(resolve => channels.close(resolve));
    }
    respondToHandshake = true;
    stallPublications = false;
    sockets.forEach(socket => socket.destroy());
    await waitUntil(() => publisher.isReady, 'Publisher did not recover after socket loss');
    assert.equal(await publisher.publish('fixture', 'after-reconnect'), 1);
    assert.equal(publicationCount, REALTIME_PUBLISH_QUEUE_LIMIT + 2, 'An offline publication was replayed');
    console.log('Publisher admitted only its queue limit, handled dropped replies, and did not replay offline publications.');

    publisher.destroy();
    await waitUntil(() => sockets.size === 0, 'Publisher connection from the saturation test remained open');
    publisher = createRealtimePublisher({ url: process.env.REDIS_URL, pingInterval: 150, socket: { socketTimeout: 700 } });
    publisher.on('error', () => {});
    await publisher.connect();
    const healthyTransport = sockets.values().next().value;
    const beforePings = pingCount;
    await waitUntil(() => pingCount >= beforePings + 6, 'Idle publisher did not send heartbeats');
    assert.ok(sockets.has(healthyTransport) && publisher.isReady, 'Healthy idle publisher disconnected');

    stalledTransport = healthyTransport;
    let wasUnready = false;
    publisher.once('reconnecting', () => { wasUnready = !publisher.isReady; });
    const beforeStall = publicationCount;
    const stalled = publisher.publish('fixture', 'without-reply');
    await waitUntil(() => publicationCount === beforeStall + 1, 'Stalled publication did not reach the old transport');
    await waitUntil(() => !sockets.has(stalledTransport), 'Silent publisher connection was not closed by the client');
    assert.equal(await stalled, 0);
    await waitUntil(() => publisher.isReady, 'Client did not replace the silent publisher connection');
    assert.equal(wasUnready, true);
    assert.equal(await publisher.publish('fixture', 'after-stall'), 1);
    assert.equal(publicationCount, beforeStall + 2, 'The stalled publish was replayed after reconnection');
    console.log('Redis publisher kept a healthy idle socket and recovered a silent open connection without replay.');

    const heldReads = [];
    presenceStore.setClient({ isReady: true, zCount: () => new Promise(resolve => heldReads.push(resolve)) });
    const presence = Array.from({ length: PRESENCE_IN_FLIGHT_LIMIT + 10 }, () => presenceStore.isOnline('fixture'));
    assert.equal(heldReads.length, PRESENCE_IN_FLIGHT_LIMIT);
    assert.ok((await Promise.all(presence.slice(PRESENCE_IN_FLIGHT_LIMIT))).every(value => value === null));
    heldReads.forEach(resolve => resolve(1));
    assert.ok((await Promise.all(presence.slice(0, PRESENCE_IN_FLIGHT_LIMIT))).every(Boolean));
    presenceStore.setClient({ isReady: true, zCount: async () => 0 });
    assert.equal(await presenceStore.isOnline('fixture'), false);
    console.log('Presence saturation returned unknown without queuing extra Redis operations.');
  } finally {
    if (publisher?.isOpen) publisher.destroy();
    respondToHandshake = true;
    await closeRealtimeInfrastructure();
    sockets.forEach(socket => socket.destroy());
    await new Promise(resolve => server.close(resolve));
  }
};

run().catch(error => {
  console.error('[smoke-realtime-redis] Failed:', error.message);
  process.exitCode = 1;
});
