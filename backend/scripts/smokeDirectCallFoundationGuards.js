#!/usr/bin/env node
process.env.CHAT_PHASE5_DIRECT_CALL_FOUNDATION_ENABLED = 'true';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const DirectCallLeg = require('../models/DirectCallLeg');
const DirectCallParticipantLease = require('../models/DirectCallParticipantLease');
const DirectCallSession = require('../models/DirectCallSession');
const DirectCallTransition = require('../models/DirectCallTransition');

const read = relativePath => fs.readFileSync(
  path.resolve(__dirname, '..', relativePath),
  'utf8'
);
const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);

for (const [model, names] of [
  [DirectCallSession, [
    'direct_call_id_unique',
    'direct_call_caller_client_id_unique',
    'direct_call_conversation_timeline_idx',
    'direct_call_caller_timeline_idx',
    'direct_call_receiver_timeline_idx',
    'direct_call_ringing_expiry_idx',
    'direct_call_retention_review_idx',
  ]],
  [DirectCallLeg, [
    'direct_call_leg_id_unique',
    'direct_call_leg_device_unique',
    'direct_call_single_accepted_receiver_leg_unique',
  ]],
  [DirectCallParticipantLease, [
    'direct_call_participant_lease_unique',
    'direct_call_session_participant_lease_unique',
    'direct_call_participant_lease_expiry_idx',
  ]],
  [DirectCallTransition, [
    'direct_call_transition_id_unique',
    'direct_call_transition_sequence_unique',
    'direct_call_transition_timeline_idx',
  ]],
]) {
  names.forEach(name => assert.ok(indexByName(model, name), name));
}

for (const [model, fields] of [
  [DirectCallSession, [
    'initiatedByDeviceHash',
    'acceptedByDeviceHash',
    'endedBy',
    'endedByDeviceHash',
    'deletedBy',
  ]],
  [DirectCallLeg, ['deviceIdHash']],
  [DirectCallTransition, ['actor', 'actorDeviceIdHash']],
]) {
  fields.forEach(field => assert.equal(model.schema.path(field)?.options?.select, false));
}

assert.equal(DirectCallSession.schema.indexes().some(([, options]) => options?.expireAfterSeconds !== undefined), false);

const service = read('services/directCallSessionService.js');
const socket = read('socket/chatSocket.js');
const routes = read('routes/callRoutes.js');
const environment = read('utils/envValidation.js');
const indexes = read('createIndexes.js');
const cleanup = read('utils/accountCleanup.js');
const worker = read('jobs/directCallExpiryWorker.js');
const migration = read('scripts/migrateDirectCallFoundation.js');

assert.match(service, /runTransactionWithRetry/);
assert.match(service, /CALL_VERSION_CONFLICT/);
assert.match(service, /CALL_IDEMPOTENCY_CONFLICT/);
assert.match(service, /participant_busy/);
assert.match(service, /receiver_offline/);
assert.match(service, /Only the accepting device can/);
assert.match(service, /durationSeconds/);
assert.match(service, /DirectCallParticipantLease\.deleteMany/);
assert.match(service, /incrementCacheCounter/);
assert.match(service, /CALL_INITIATION_RATE_LIMITED/);
assert.match(service, /CALL_QUOTA_UNAVAILABLE/);
assert.match(service, /listDirectCallDeviceState/);
assert.match(socket, /getOnlineCallDeviceTargets/);
assert.match(socket, /call:answered-elsewhere/);
assert.match(socket, /authorizeDirectCallSignaling/);
assert.match(socket, /call:sync/);
assert.match(socket, /call:reconnect/);
assert.match(socket, /isChatPhase5FeatureEnabled\('directCallFoundation'\)/);
assert.match(routes, /\/v2\/sessions\/:callId\/accept/);
assert.match(routes, /\/v2\/sessions\/:callId\/connected/);
assert.match(routes, /\/v2\/sessions\/:callId\/reconnect/);
assert.match(environment, /CHAT_PHASE5_DIRECT_CALL_FOUNDATION_ENABLED requires CHAT_ORDERED_COMMANDS_ENABLED=true/);
assert.match(indexes, /direct_call_single_accepted_receiver_leg_unique/);
assert.match(cleanup, /removeUserDirectCallData/);
assert.match(worker, /expireDueDirectCalls/);
assert.match(migration, /Legacy CallLog rows are intentionally not inferred/);
assert.match(migration, /legacyCallLogsInferred: 0/);
assert.match(migration, /recordsDeleted: 0/);

console.log('durable direct-call IDs, device legs, participant leases, versioned transitions, timeout recovery, signaling authorization, cleanup, migration and indexes guards smoke ok');
