#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

process.env.NODE_ENV = 'development';
process.env.CHAT_PHASE5_DIRECT_CALL_RELAY_ENABLED = 'true';
process.env.TURN_STATIC_AUTH_SECRET = 'qa-turn-static-auth-secret-that-is-long-enough';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'qa-jwt-secret-that-is-at-least-thirty-two-characters';
process.env.TURN_CREDENTIAL_TTL_SECONDS = '300';
process.env.TURN_CREDENTIAL_ISSUE_LIMIT_PER_MINUTE = '2';
process.env.TURN_REGIONS_JSON = JSON.stringify([
  {
    id: 'in-primary',
    priority: 100,
    stunUrls: ['stun:turn.example.test:3478'],
    turnUrls: [
      'turn:turn.example.test:3478?transport=udp',
      'turns:turn.example.test:5349?transport=tcp',
    ],
  },
  {
    id: 'in-secondary',
    priority: 50,
    stunUrls: ['stun:turn-secondary.example.test:3478'],
    turnUrls: ['turns:turn-secondary.example.test:5349?transport=tcp'],
  },
]);

const {
  getTurnConfigurationStatus,
  issueTurnCredentials,
  loadTurnRegions,
  normalizeIceUrl,
  selectTurnRegion,
} = require('../services/turnCredentialService');

const read = relativePath => fs.readFileSync(
  path.resolve(__dirname, '..', relativePath),
  'utf8'
);

const run = async () => {
  const regions = loadTurnRegions();
  assert.deepEqual(regions.map(region => region.id), ['in-primary', 'in-secondary']);
  assert.equal(selectTurnRegion(regions, 'in-secondary').id, 'in-secondary');
  assert.throws(
    () => selectTurnRegion(regions, 'unknown'),
    error => error?.code === 'TURN_REGION_UNSUPPORTED'
  );
  assert.equal(
    normalizeIceUrl('turns:turn.example.test:5349?transport=tcp').scheme,
    'turns'
  );
  assert.throws(
    () => normalizeIceUrl('turn:user:secret@turn.example.test:3478'),
    error => error?.code === 'TURN_CONFIGURATION_INVALID'
  );
  assert.throws(
    () => normalizeIceUrl('turn:localhost:3478', { production: true }),
    error => error?.code === 'TURN_CONFIGURATION_INVALID'
  );

  const accountId = '507f1f77bcf86cd799439011';
  const first = await issueTurnCredentials({
    userId: accountId,
    requestedRegion: 'in-secondary',
  });
  assert.equal(first.region, 'in-secondary');
  assert.equal(first.iceTransportPolicy, 'all');
  assert.equal(first.iceServers.length, 2);
  assert.equal(first.iceServers[1].urls.length, 1);
  assert.match(first.iceServers[1].username, /^\d+:[a-f0-9]{24}$/);
  assert.equal(first.iceServers[1].username.includes(accountId), false);
  assert.ok(first.iceServers[1].credential.length > 20);
  assert.equal(first.quota.distributed, false);
  assert.equal(first.quota.remaining, 1);

  const second = await issueTurnCredentials({ userId: accountId });
  assert.equal(second.region, 'in-primary');
  assert.equal(second.quota.remaining, 0);
  await assert.rejects(
    () => issueTurnCredentials({ userId: accountId }),
    error => error?.code === 'TURN_CREDENTIAL_RATE_LIMITED'
      && error?.retryAfterSeconds > 0
  );

  const status = getTurnConfigurationStatus();
  assert.equal(status.configured, true);
  assert.equal(status.regions.length, 2);
  assert.equal(status.evidence.configurationValidated, true);
  assert.equal(status.evidence.relayAllocationTested, false);
  assert.equal(JSON.stringify(status).includes('turn.example.test'), false);
  assert.equal(JSON.stringify(status).includes(process.env.TURN_STATIC_AUTH_SECRET), false);

  const controller = read('controllers/callController.js');
  const routes = read('routes/callRoutes.js');
  const environment = read('utils/envValidation.js');
  const cache = read('utils/cacheStore.js');
  assert.match(controller, /Cache-Control', 'no-store, private/);
  assert.match(controller, /issueTurnCredentials/);
  assert.match(routes, /\/ice-servers\/status', adminAuth/);
  assert.match(environment, /CHAT_PHASE5_DIRECT_CALL_RELAY_ENABLED requires CHAT_PHASE5_DIRECT_CALL_FOUNDATION_ENABLED=true/);
  assert.match(environment, /required\.add\('REDIS_URL'\)/);
  assert.match(cache, /incrementCacheCounter/);

  console.log('regional TURN parsing, pseudonymous ephemeral credentials, no-store delivery, distributed-production quota gate, admin diagnostics and no-false-health-claim guards smoke ok');
};

run().catch(error => {
  console.error('[smoke-turn-credential-guards] Failed:', error);
  process.exitCode = 1;
});
