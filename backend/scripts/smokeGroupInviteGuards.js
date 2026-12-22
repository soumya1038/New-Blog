#!/usr/bin/env node
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_INVITES_ENABLED = 'true';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const ConversationInviteLink = require('../models/ConversationInviteLink');
const GroupJoinRequest = require('../models/GroupJoinRequest');
const {
  inviteIsAvailable,
  normalizeExpectedVersion,
  normalizeToken,
} = require('../services/groupInviteService');

const objectId = () => new mongoose.Types.ObjectId();
const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);

async function main() {
  const invite = new ConversationInviteLink({
    conversation: objectId(),
    tokenHash: 'a'.repeat(64),
    fingerprint: '12345678',
    createdBy: objectId(),
    approvalRequired: true,
    maxUses: 2,
  });
  await invite.validate();
  assert.equal(ConversationInviteLink.schema.path('tokenHash').options.select, false);
  assert.equal(ConversationInviteLink.schema.path('token'), undefined);
  assert.ok(indexByName(ConversationInviteLink, 'conversation_invite_token_hash_unique'));
  assert.ok(indexByName(ConversationInviteLink, 'conversation_invite_admin_list_idx'));

  const request = new GroupJoinRequest({
    conversation: invite.conversation,
    inviteLink: invite._id,
    user: objectId(),
    requestExpiresAt: new Date(Date.now() + 60_000),
  });
  await request.validate();
  assert.ok(indexByName(GroupJoinRequest, 'group_join_request_pending_unique'));
  assert.ok(indexByName(GroupJoinRequest, 'group_join_request_admin_queue_idx'));

  assert.equal(
    normalizeToken(`lkh_${'A'.repeat(43)}`),
    `lkh_${'A'.repeat(43)}`
  );
  assert.throws(
    () => normalizeToken('plain-or-short-token'),
    error => error.code === 'INVITE_UNAVAILABLE'
  );
  assert.equal(normalizeExpectedVersion('4'), 4);
  assert.throws(() => normalizeExpectedVersion(-1));
  assert.equal(inviteIsAvailable({ status: 'active', useCount: 1, maxUses: 2 }), true);
  assert.equal(inviteIsAvailable({ status: 'active', useCount: 2, maxUses: 2 }), false);
  assert.equal(inviteIsAvailable({
    status: 'active',
    expiresAt: new Date(Date.now() - 1_000),
  }), false);
  assert.equal(inviteIsAvailable({ status: 'revoked' }), false);

  const service = fs.readFileSync(
    path.resolve(__dirname, '..', 'services', 'groupInviteService.js'),
    'utf8'
  );
  const routes = fs.readFileSync(
    path.resolve(__dirname, '..', 'routes', 'groupInviteRoutes.js'),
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
  const indexes = fs.readFileSync(
    path.resolve(__dirname, '..', 'createIndexes.js'),
    'utf8'
  );
  const legacyRoutes = fs.readFileSync(
    path.resolve(__dirname, '..', 'routes', 'groupRoutes.js'),
    'utf8'
  );

  assert.match(flags, /groupInvites: 'CHAT_PHASE3_GROUP_INVITES_ENABLED'/);
  assert.match(
    environment,
    /CHAT_PHASE3_GROUP_INVITES_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true/
  );
  assert.match(service, /crypto\.randomBytes\(32\)\.toString\('base64url'\)/);
  assert.match(service, /createHash\('sha256'\)/);
  assert.match(service, /\$expr: \{ \$lt: \['\$useCount', '\$maxUses'\] \}/);
  assert.match(service, /runGroupMembershipTransaction/);
  assert.match(service, /assertGroupJoinAllowed/);
  assert.match(service, /reconcileNormalizedGroupState/);
  assert.match(service, /permission: 'manageInvites'/);
  assert.match(service, /permission: 'addMembers'/);
  assert.match(service, /error\?\.code !== 11000/);
  assert.doesNotMatch(service, /tokenHash: token[,}]/);
  assert.match(routes, /router\.post\('\/:groupId\/invite-links', protect/);
  assert.match(routes, /router\.post\('\/invite-links\/:token\/join', protect/);
  assert.match(routes, /router\.put\('\/:groupId\/join-requests\/:requestId', protect/);
  assert.match(indexes, /conversation_invite_token_hash_unique/);
  assert.match(indexes, /group_join_request_pending_unique/);
  assert.match(
    legacyRoutes,
    /router\.post\('\/join\/:inviteCode'[\s\S]+assertGroupJoinAllowed\(\{[\s\S]+userId: req\.user\._id/
  );

  console.log('group invite schema, security, route, and flag guards smoke ok');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
