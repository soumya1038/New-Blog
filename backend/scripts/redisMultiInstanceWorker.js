#!/usr/bin/env node

const http = require('http');
const { Server } = require('socket.io');
const { initializeRealtimeInfrastructure, closeRealtimeInfrastructure } = require('../services/realtimeInfrastructure');

let httpServer;
let io;
let presenceStore;

const send = message => process.send?.(message);

const shutdown = async () => {
  await new Promise(resolve => io?.close(() => resolve()));
  await new Promise(resolve => httpServer?.close(() => resolve()));
  await closeRealtimeInfrastructure();
};

const run = async () => {
  if (!process.send || process.env.NODE_ENV !== 'test') throw new Error('Redis smoke worker requires a test parent');
  if (!process.env.REDIS_URL) throw new Error('REDIS_URL is required');
  httpServer = http.createServer();
  io = new Server(httpServer, { cors: { origin: '*' }, transports: ['websocket'] });
  const infrastructure = await initializeRealtimeInfrastructure(io);
  if (infrastructure.mode !== 'redis') throw new Error('Redis adapter did not initialize');
  presenceStore = infrastructure.presenceStore;
  io.on('connection', socket => {
    const account = String(socket.handshake.auth?.account || '');
    const device = String(socket.handshake.auth?.device || '');
    if (!account || !device) return socket.disconnect(true);
    socket.join(`user:${account}`);
    socket.join(`device:${account}:${device}`);
    presenceStore.markOnline(account, socket.id).then(online => {
      if (!online) return socket.disconnect(true);
      socket.emit('worker:ready', { account, device });
    }).catch(() => socket.disconnect(true));
    socket.on('disconnect', () => presenceStore.markOffline(account, socket.id).catch(() => {}));
  });
  process.on('message', async message => {
    try {
      if (message?.type === 'emit') {
        io.to(message.room).emit(message.event, message.payload);
        send({ type: 'emitted', requestId: message.requestId });
      } else if (message?.type === 'presence') {
        send({ type: 'presence', requestId: message.requestId, online: await presenceStore.isOnline(message.account) });
      } else if (message?.type === 'shutdown') {
        await shutdown();
        process.send({ type: 'shutdown', requestId: message.requestId }, () => process.exit(0));
      }
    } catch {
      send({ type: 'error', requestId: message?.requestId });
    }
  });
  await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
  send({ type: 'listening', port: httpServer.address().port });
};

run().catch(() => {
  process.exitCode = 1;
  if (process.send) process.send({ type: 'error' }, () => process.exit(1));
});
