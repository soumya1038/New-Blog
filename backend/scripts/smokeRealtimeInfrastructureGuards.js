#!/usr/bin/env node

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { getChatLastSeenBucket } = require('../services/chatPresenceService');
const { isSocketSessionFresh, SOCKET_AUTH_RECHECK_MS } = require('../services/chatSocketSessionService');

const infrastructureSource = fs.readFileSync(
  path.join(__dirname, '..', 'services', 'realtimeInfrastructure.js'),
  'utf8'
);
const socketSource = fs.readFileSync(path.join(__dirname, '..', 'socket', 'chatSocket.js'), 'utf8');
const serverSource = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

assert.match(infrastructureSource, /@socket\.io\/redis-adapter/);
assert.match(infrastructureSource, /io\.adapter\(createRealtimeAdapter\(pubClient, subClient\)\)/);
assert.match(infrastructureSource, /const factory = createAdapter\(pubClient, \{/);
assert.match(infrastructureSource, /REDIS_URL is required for production realtime scaling/);
assert.match(infrastructureSource, /multi\(\)[\s\S]*zAdd\(socketSetKey, \[\{ score: expiresAt, value: String\(socketId\) \}\]\)[\s\S]*expire\(socketSetKey, PRESENCE_TTL_SECONDS \+ 5\)[\s\S]*exec\(\)/);
assert.match(infrastructureSource, /zCount\(key, Date\.now\(\) \+ 1, '\+inf'\)/);
assert.doesNotMatch(infrastructureSource, /PRESENCE_PREFIX\}:users|getOnlineUserIds/);
assert.doesNotMatch(infrastructureSource, /\.keys\(/);
assert.match(infrastructureSource, /zRemRangeByScore/);
assert.match(socketSource, /io\.to\(`user:\$\{String\(userId\)\}`\)\.emit/);
assert.match(socketSource, /presenceStore\.refreshIntervalMs/);
assert.match(socketSource, /presenceStore\?\.markOffline/);
assert.match(socketSource, /'presence:lookup': \{ limit: 12/);
assert.match(socketSource, /socket\.emit\('users:online', \[authenticatedUserId\]\)/);
assert.doesNotMatch(socketSource, /io\.emit\('(?:user:status|users:online)'/);
assert.match(socketSource, /device:\$\{socket\.userId\}:\$\{socket\.deviceIdHash\}/);
assert.match(socketSource, /socket\.conn\?\.writeBuffer\?\.length/);
assert.match(socketSource, /pendingPackets > SOCKET_MAX_WRITE_BUFFER_PACKETS/);
assert.match(socketSource, /startSharedSocketMonitors\(io, presenceStore\)/);
assert.match(socketSource, /io\.sockets\.sockets\.values\(\)/);
assert.match(socketSource, /SOCKET_PRESENCE_REFRESH_CONCURRENCY/);
assert.match(socketSource, /presenceRefreshRunning/);
assert.doesNotMatch(socketSource, /socket\.backpressureMonitor\s*=\s*setInterval/);
assert.doesNotMatch(socketSource, /socket\.presenceHeartbeat\s*=\s*setInterval/);
assert.match(socketSource, /socket\.disconnect\(true\)/);
assert.match(socketSource, /backpressureMonitor\.unref\?\.\(\)/);
assert.match(socketSource, /presenceRefreshMonitor\.unref\?\.\(\)/);
assert.match(socketSource, /authRecheckMonitor\.unref\?\.\(\)/);
assert.match(socketSource, /socket\.join\(socketAuthVersionRoom\(socket\.userId, socket\.authVersion\)\)/);
assert.match(socketSource, /socket\.use\(\(_packet, next\)/);
assert.match(serverSource, /initializeRealtimeInfrastructure\(io\)/);
assert.match(serverSource, /metrics\.database === 'connected' && queue\.ready && realtime\.ready/);
assert.match(serverSource, /realtime: realtime\.status/);
assert.match(serverSource, /chatSocket\(io, onlineUsers, presenceStore\)/);
assert.match(serverSource, /maxHttpBufferSize: toPositiveInt\(process\.env\.SOCKET_MAX_HTTP_BUFFER_BYTES/);
assert.match(serverSource, /CHAT_SOCKET_LOAD_WORKER === 'true' && process\.env\.NODE_ENV !== 'production'/);

const bucketAt = Date.parse('2026-11-19T23:30:00Z');
for (const [input, bucket] of [
  ['2026-11-17T00:00:00Z', 'recently'],
  ['2026-11-16T23:59:59Z', 'within_week'],
  ['2026-11-12T23:59:59Z', 'within_month'],
  ['2026-10-20T23:59:59Z', 'long_ago'],
  ['2026-11-20T00:00:00Z', null],
  ['invalid', null],
]) assert.equal(getChatLastSeenBucket(new Date(input), bucketAt), bucket);
assert.equal(getChatLastSeenBucket(null, bucketAt), null);

assert.equal(isSocketSessionFresh({
  authExpiresAt: Date.now() + 60000,
  authCheckedAt: performance.now() - 2 * SOCKET_AUTH_RECHECK_MS,
}, Date.now() - 600000), false, 'Clock rollback must not extend the recheck window');

console.log('realtime infrastructure guards smoke ok');
