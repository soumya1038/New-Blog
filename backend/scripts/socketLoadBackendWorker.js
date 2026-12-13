#!/usr/bin/env node

if (process.env.NODE_ENV === 'production') {
  throw new Error('Socket load backend worker is disabled in production');
}

const snapshotMemory = () => {
  const usage = process.memoryUsage();
  return Object.fromEntries(Object.entries(usage).map(([key, bytes]) => [
    `${key}MB`,
    Number((bytes / 1024 / 1024).toFixed(2)),
  ]));
};

process.on('message', message => {
  if (!message || message.type !== 'chat-load:memory') return;
  if (message.collectGarbage && typeof global.gc === 'function') {
    for (let attempt = 0; attempt < 3; attempt += 1) global.gc();
  }
  process.send?.({
    type: 'chat-load:memory-result',
    requestId: message.requestId,
    garbageCollectionAvailable: typeof global.gc === 'function',
    memory: snapshotMemory(),
  });
});

require('../server');
