#!/usr/bin/env node
process.env.CHAT_PHASE4_CHANNEL_ACCESS_ENABLED = 'true';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const ChannelJoinRequest = require('../models/ChannelJoinRequest');

const read = relativePath => fs.readFileSync(
  path.resolve(__dirname, '..', relativePath),
  'utf8'
);
const indexByName = name => ChannelJoinRequest.schema.indexes()
  .find(([, options]) => options?.name === name);

assert.equal(
  ChannelJoinRequest.schema.path('encryptedMessage')?.options?.select,
  false
);
assert.equal(
  ChannelJoinRequest.schema.path('encryptedDecisionReason')?.options?.select,
  false
);
assert.ok(indexByName('channel_join_request_pending_unique'));
assert.equal(indexByName('channel_join_request_pending_unique')[1].unique, true);
assert.ok(indexByName('channel_join_request_admin_queue_idx'));
assert.ok(indexByName('channel_join_request_user_idx'));
assert.ok(indexByName('channel_join_request_expiry_idx'));

const service = read('services/channelAccessService.js');
const routes = read('routes/channelRoutes.js');
const environment = read('utils/envValidation.js');
const indexes = read('createIndexes.js');
const cleanup = read('utils/accountCleanup.js');
const server = read('server.js');

assert.match(service, /ConversationPublicIdentity/);
assert.match(service, /usernameSkeleton/);
assert.match(service, /tokenHash/);
assert.match(service, /crypto\.randomBytes\(32\)/);
assert.match(service, /inviteAvailabilityQuery/);
assert.match(service, /historyVisibility === 'new_members'/);
assert.match(service, /subscriberCount: \{ \$lt: maxSubscribers\(\) \}/);
assert.match(service, /encryptedMessage: safeMessage \? encrypt/);
assert.match(service, /encryptedDecisionReason: safeReason \? encrypt/);
assert.match(service, /expireDueChannelJoinRequests/);
assert.match(service, /accessMaintenanceRunning/);
assert.match(service, /Only the channel owner can change public access/);
assert.match(service, /Public channels must use request or open access/);
assert.doesNotMatch(service, /tokenHash:\s*invite\.tokenHash/);
assert.match(routes, /\/discover\/search/);
assert.match(routes, /\/public\/:username/);
assert.match(routes, /\/invite\/:token/);
assert.match(routes, /\/:channelKey\/invites/);
assert.match(routes, /\/:channelKey\/join-requests/);
assert.match(
  environment,
  /CHAT_PHASE4_CHANNEL_ACCESS_ENABLED requires CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED=true/
);
assert.match(indexes, /channel_join_request_pending_unique/);
assert.match(cleanup, /removeUserChannelAccessData/);
assert.match(server, /startChannelAccessMaintenance\(\)/);

console.log('channel public identity, discovery, hashed invites, encrypted join requests, bounded membership, routes, flags, indexes, and cleanup guards smoke ok');
