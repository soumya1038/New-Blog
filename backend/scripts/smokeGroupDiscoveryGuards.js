#!/usr/bin/env node
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_DISCOVERY_ENABLED = 'true';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ConversationPublicIdentity = require('../models/ConversationPublicIdentity');
const Group = require('../models/Group');
const {
  normalizeExpectedVersion,
  normalizePublicUsername,
  usernameSkeleton,
} = require('../services/groupDiscoveryService');

const objectId = () => new mongoose.Types.ObjectId();
const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);

assert.deepEqual(
  normalizePublicUsername('Phase_3_Group'),
  { username: 'phase_3_group', skeleton: 'phaseegroup' }
);
assert.throws(
  () => normalizePublicUsername('support'),
  error => error.code === 'USERNAME_RESERVED'
);
assert.throws(
  () => normalizePublicUsername('bad__name'),
  error => error.code === 'INVALID_PUBLIC_USERNAME'
);
assert.equal(usernameSkeleton('he11o'), usernameSkeleton('heli0'));
assert.equal(normalizeExpectedVersion('2'), 2);
assert.throws(() => normalizeExpectedVersion(-1));

async function main() {
  const identity = new ConversationPublicIdentity({
    conversation: objectId(),
    username: 'phase_3_group',
    skeleton: 'phase3group',
    claimedBy: objectId(),
  });
  await identity.validate();
  assert.ok(indexByName(ConversationPublicIdentity, 'conversation_public_username_unique'));
  assert.ok(indexByName(
    ConversationPublicIdentity,
    'conversation_public_username_skeleton_unique'
  ));
  assert.ok(indexByName(
    ConversationPublicIdentity,
    'conversation_public_active_identity_unique'
  ));
  assert.ok(indexByName(Conversation, 'conversation_public_discovery_idx'));
  assert.ok(indexByName(Group, 'group_public_username_projection_unique'));
  assert.ok(ConversationMember.schema.path('historyStartSequence'));

  const service = fs.readFileSync(
    path.resolve(__dirname, '..', 'services', 'groupDiscoveryService.js'),
    'utf8'
  );
  const membership = fs.readFileSync(
    path.resolve(__dirname, '..', 'services', 'groupMembershipFoundationService.js'),
    'utf8'
  );
  const conversationFoundation = fs.readFileSync(
    path.resolve(__dirname, '..', 'services', 'conversationFoundationService.js'),
    'utf8'
  );
  const routes = fs.readFileSync(
    path.resolve(__dirname, '..', 'routes', 'groupDiscoveryRoutes.js'),
    'utf8'
  );
  const controller = fs.readFileSync(
    path.resolve(__dirname, '..', 'controllers', 'messageController.js'),
    'utf8'
  );
  const fileRoutes = fs.readFileSync(
    path.resolve(__dirname, '..', 'routes', 'fileRoutes.js'),
    'utf8'
  );
  const flags = fs.readFileSync(
    path.resolve(__dirname, '..', 'utils', 'chatFeatureFlags.js'),
    'utf8'
  );
  const environment = fs.readFileSync(
    path.resolve(__dirname, '..', 'utils', 'envValidation.js'),
    'utf8'
  );
  const server = fs.readFileSync(
    path.resolve(__dirname, '..', 'server.js'),
    'utf8'
  );

  assert.match(flags, /groupDiscovery: 'CHAT_PHASE3_GROUP_DISCOVERY_ENABLED'/);
  assert.match(
    environment,
    /CHAT_PHASE3_GROUP_DISCOVERY_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true/
  );
  assert.match(service, /roles: \['owner'\]/);
  assert.match(service, /Public identity migration is required/);
  assert.match(service, /confusingly similar username is unavailable/);
  assert.match(service, /status: 'redirect'/);
  assert.match(service, /expiresAt: \{ \$gt: now \}/);
  assert.match(service, /visibility: 'public'/);
  assert.match(service, /assertGroupJoinAllowed/);
  assert.match(service, /reconcileNormalizedGroupState/);
  assert.match(service, /Forwarding is disabled for this protected group/);
  assert.match(membership, /historyStartSequence/);
  assert.match(membership, /conversation\.historyVisibility === 'new_members'/);
  assert.match(conversationFoundation, /repairMemberships = true/);
  assert.match(routes, /router\.get\('\/discovery'/);
  assert.match(routes, /router\.get\('\/public\/:username'/);
  assert.match(routes, /router\.post\('\/public\/:username\/join', protect/);
  assert.match(routes, /router\.put\('\/:groupId\/discovery-settings', protect/);
  assert.match(controller, /sequence: \{ \$gte: historyAccess\.historyStartSequence \}/);
  assert.match(controller, /await loadForwardableTextSource/);
  assert.match(fileRoutes, /contentProtectionEnabled/);
  assert.match(fileRoutes, /attachment: asset\.kind === 'document' && downloadAllowed/);
  assert.ok(
    server.indexOf("app.use('/api/groups', realtimeLimiter, groupDiscoveryRoutes)")
      < server.indexOf("app.use('/api/groups', realtimeLimiter, groupRoutes)"),
    'static discovery route must be mounted before the legacy /:groupId route'
  );

  console.log('group discovery identity, history, protection, route, and flag guards smoke ok');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
