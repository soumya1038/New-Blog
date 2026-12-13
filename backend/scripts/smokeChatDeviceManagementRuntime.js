#!/usr/bin/env node
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { once } = require('node:events');
const express = require('express');

process.env.JWT_SECRET = 'synthetic-device-management-signing-secret';
process.env.JWT_EXPIRE = '5m';
process.env.ENCRYPTION_KEY = 'synthetic-device-management-encryption-secret';
process.env.TWO_FACTOR_SECRET = 'synthetic-device-management-action-secret';
const User = require('../models/User');
const DeviceSession = require('../models/DeviceSession');
const TwoFactorChallenge = require('../models/TwoFactorChallenge');
const generateToken = require('../utils/generateToken');
const { isSensitiveActionAvailable } = require('../utils/twoFactor');
const { validateEnvironment } = require('../utils/envValidation');
const router = require('../routes/chatSyncRoutes');

const id = index => index.toString(16).padStart(24, '0');
const owner = id(101);
const other = id(102);
const action = 'revoke_chat_device';
const stored = (index, user = owner, revokedAt = null) => ({
  _id: id(index), user, revokedAt, displayName: 'Synthetic device', platform: 'web',
  createdAt: new Date(0), lastActiveAt: new Date(index * 1000),
  deviceIdHash: `private-fixture-${index}`, pushProvider: 'fcm', pushEnabledAt: new Date(0),
  pushTokenEncrypted: 'private-push-value', pushTokenHash: 'private-push-hash', pushFailureCount: 3,
});
const query = operation => {
  let fields;
  let limit = Infinity;
  const project = row => row && (typeof fields === 'string'
    ? Object.fromEntries(fields.split(' ').map(field => [field, row[field]]))
    : { deviceIdHash: row.deviceIdHash });
  const chain = {
    select: value => { fields = value; return chain; },
    read: mode => { assert.equal(mode, 'primary'); return chain; },
    sort: sort => { assert.deepEqual(sort, { lastActiveAt: -1, _id: -1 }); return chain; },
    limit: value => { limit = value; return chain; },
    lean: () => chain,
    maxTimeMS: async () => {
      const result = operation();
      return Array.isArray(result) ? result.slice(0, limit).map(project) : fields === '-password' ? result : project(result);
    },
  };
  return chain;
};

const run = async () => {
  const active = Array.from({ length: 52 }, (_, index) => stored(index + 1));
  const foreign = stored(53, other);
  const alreadyRevoked = stored(54, owner, new Date());
  const rows = [...active, foreign, alreadyRevoked];
  const tokens = new Map();
  const hash = token => createHmac('sha256', process.env.TWO_FACTOR_SECRET).update(`2fa-token:${token}`).digest('hex');
  const proof = (index, method, scope = action, user = owner) => {
    const token = index.toString(16).padStart(64, '0');
    tokens.set(hash(token), { user, action: scope, method, consumed: false });
    return token;
  };
  const changed = [];
  const disconnected = [];
  const restore = [User.findById, TwoFactorChallenge.findOneAndUpdate, DeviceSession.find, DeviceSession.findOneAndUpdate];
  User.findById = _id => query(() => ({ _id, authVersion: 0, isActive: true, twoFactor: { enabled: true, authenticator: { enabled: true } } }));
  TwoFactorChallenge.findOneAndUpdate = async (filter, update) => {
    assert.ok(filter.expiresAt.$gt instanceof Date && update.$set.consumedAt instanceof Date);
    const challenge = tokens.get(filter.tokenHash);
    if (!challenge || challenge.user !== filter.user || challenge.action !== filter.action
      || challenge.consumed || !filter.method.$in.includes(challenge.method)) return null;
    challenge.consumed = true;
    return challenge;
  };
  DeviceSession.find = filter => query(() => rows.filter(row => row.user === filter.user && row.revokedAt === filter.revokedAt
    && (!filter.$or || row.lastActiveAt < filter.$or[0].lastActiveAt.$lt
      || (+row.lastActiveAt === +filter.$or[1].lastActiveAt && row._id < String(filter.$or[1]._id.$lt))))
    .sort((left, right) => right.lastActiveAt - left.lastActiveAt));
  DeviceSession.findOneAndUpdate = (filter, update, options) => query(() => {
    assert.deepEqual(options.writeConcern, { w: 'majority' });
    const row = rows.find(item => item._id === filter._id && item.user === filter.user && item.revokedAt === filter.revokedAt);
    if (!row) return null;
    changed.push(row._id);
    return Object.assign(row, update.$set);
  });

  const app = express();
  app.set('io', { local: { in: room => ({ disconnectSockets: flag => disconnected.push([room, flag]) }) } });
  app.use('/api/chat-sync', router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const path = `http://127.0.0.1:${server.address().port}/api/chat-sync/devices`;
  const token = generateToken(owner);
  const call = (suffix = '', options = {}) => fetch(path + suffix, {
    signal: AbortSignal.timeout(5000), ...options, headers: { Authorization: `Bearer ${token}`, ...options.headers },
  });
  const remove = (row, password, factor) => call(`/${row._id}`, { method: 'DELETE', headers: {
    ...(password ? { 'X-Sensitive-Action-Token': password } : {}), ...(factor ? { 'X-Two-Factor-Token': factor } : {}),
  } });
  try {
    assert.ok(validateEnvironment({ env: { CHAT_PHASE9_DEVICE_MANAGEMENT_ENABLED: 'unreviewed' } }).errors
      .includes('CHAT_PHASE9_DEVICE_MANAGEMENT_ENABLED must be true or false'));
    process.env.CHAT_PHASE9_DEVICE_MANAGEMENT_ENABLED = 'false';
    assert.equal(isSensitiveActionAvailable(action), false);
    const disabled = await call();
    assert.equal(disabled.status, 404);
    assert.equal(disabled.headers.get('Cache-Control'), 'no-store');
    await disabled.body.cancel();
    assert.equal((await remove(active[0])).status, 404);
    process.env.CHAT_PHASE9_DEVICE_MANAGEMENT_ENABLED = 'true';
    assert.equal(isSensitiveActionAvailable(action), true);
    assert.equal(isSensitiveActionAvailable('toString'), false);
    assert.equal((await call('', { headers: { Authorization: '' } })).status, 401);
    const listing = await call();
    assert.equal(listing.status, 200);
    assert.equal(listing.headers.get('Cache-Control'), 'no-store');
    const first = await listing.json();
    assert.equal(first.devices.length, 50);
    assert.deepEqual(Object.keys(first.devices[0]), ['_id', 'platform', 'displayName', 'lastActiveAt', 'createdAt']);
    const second = await (await call(`?cursor=${first.nextCursor}`)).json();
    assert.equal(second.nextCursor, null);
    assert.deepEqual([...first.devices, ...second.devices].map(item => item._id), active.map(item => item._id).reverse());
    assert.equal((await call('?cursor=bad')).status, 400);

    const target = active[0];
    const password = proof(1, 'password');
    const factor = proof(2, 'authenticator');
    assert.equal((await remove(target, password)).status, 403);
    assert.equal(tokens.get(hash(password)).consumed, false, 'Missing factor cannot spend the password proof');
    const queryOnly = await call(`/${target._id}?sensitiveActionToken=${password}&twoFactorToken=${factor}`, { method: 'DELETE' });
    assert.equal(queryOnly.status, 403);
    assert.equal((await remove(target, proof(3, 'password', 'revoke_api_key'), factor)).status, 403);
    assert.equal((await remove(target, proof(8, 'password', action, other), factor)).status, 403);
    assert.equal((await remove(foreign, proof(4, 'password'), proof(5, 'authenticator'))).status, 204);
    assert.deepEqual(changed, []);
    const attempts = await Promise.all([remove(target, password, factor), remove(target, proof(6, 'password'), proof(7, 'authenticator'))]);
    assert.ok(attempts.every(result => result.status === 204));
    assert.deepEqual(changed, [target._id]);
    assert.ok(target.revokedAt instanceof Date);
    for (const key of ['pushTokenEncrypted', 'pushTokenHash', 'pushEnabledAt']) assert.equal(target[key], null);
    assert.equal(target.pushProvider, 'none');
    assert.deepEqual(disconnected, [[`device:${owner}:${target.deviceIdHash}`, true]]);
    assert.equal((await remove(active[1], password, factor)).status, 403);
    assert.equal(foreign.revokedAt, null);
    assert.equal(active[1].revokedAt, null);
    console.log('Device management verified bearer auth, bounded owner listing, scoped single-use step-up, concurrent revoke and exact room targeting using loopback HTTP and model fixtures. No database or provider contacted.');
  } finally {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    [User.findById, TwoFactorChallenge.findOneAndUpdate, DeviceSession.find, DeviceSession.findOneAndUpdate] = restore;
  }
};

run().catch(error => { console.error(error); process.exitCode = 1; });
