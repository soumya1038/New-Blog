#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const {
  buildGroupMembershipPlan,
  legacyRoleFor,
  permissionsForRole,
} = require('../services/groupMembershipFoundationService');

const service = fs.readFileSync(
  path.resolve(__dirname, '..', 'services', 'groupMembershipFoundationService.js'),
  'utf8'
);
const routes = fs.readFileSync(
  path.resolve(__dirname, '..', 'routes', 'groupRoutes.js'),
  'utf8'
);
const integration = fs.readFileSync(
  path.resolve(__dirname, 'smokeGroupMembershipFoundationIntegration.js'),
  'utf8'
);
const accountCleanup = fs.readFileSync(
  path.resolve(__dirname, '..', 'utils', 'accountCleanup.js'),
  'utf8'
);

const ownerId = '64b000000000000000000001';
const adminId = '64b000000000000000000002';
const memberId = '64b000000000000000000003';
const group = {
  createdBy: ownerId,
  admins: [ownerId],
  coAdmins: [adminId],
  members: [ownerId, adminId, memberId],
  unreadCount: [
    { user: ownerId, count: 0 },
    { user: adminId, count: 3 },
    { user: memberId, count: 99 },
  ],
};

assert.equal(legacyRoleFor(group, ownerId), 'owner');
assert.equal(legacyRoleFor(group, adminId), 'admin');
assert.equal(legacyRoleFor(group, memberId), 'member');
assert.equal(permissionsForRole('member').manageMembers, false);
assert.equal(permissionsForRole('admin').manageMembers, true);
assert.deepEqual(
  buildGroupMembershipPlan({ group, lastSequence: 8 }).map(item => ({
    userId: item.userId,
    role: item.role,
    deliveredSequence: item.deliveredSequence,
    readSequence: item.readSequence,
  })),
  [
    { userId: ownerId, role: 'owner', deliveredSequence: 8, readSequence: 8 },
    { userId: adminId, role: 'admin', deliveredSequence: 8, readSequence: 5 },
    { userId: memberId, role: 'member', deliveredSequence: 8, readSequence: 0 },
  ]
);

assert.match(service, /isChatPhase3FeatureEnabled\('normalizedGroups'\)/);
assert.match(service, /status: ACTIVE_STATUS,[\s\S]*user: \{ \$nin: activeMemberIds \}/);
assert.match(service, /status: 'removed',[\s\S]*leftAt:/);
assert.match(service, /topicKey: ROOT_TOPIC_KEY/);
assert.match(service, /\$max:[\s\S]*deliveredSequence:[\s\S]*readSequence:/);
assert.match(service, /mongoose\.connection\.transaction/);
assert.match(service, /Normalized group state is not ready/);
assert.match(service, /const removeUserFromGroups/);
assert.match(service, /ACCOUNT_CLEANUP_CHUNK_SIZE/);
assert.doesNotMatch(service, /req\.body[\s\S]{0,100}role/);

assert.match(routes, /runGroupMembershipTransaction/);
assert.match(routes, /reconcileNormalizedGroupState/);
assert.match(routes, /markNormalizedGroupRead/);
assert.match(integration, /throw rollbackMarker/);
assert.match(integration, /persistedGroup/);
assert.match(integration, /persistedConversation/);
assert.match(accountCleanup, /removeUserFromGroups\(\{ userId \}\)/);
assert.doesNotMatch(accountCleanup, /Group\.updateMany\([\s\S]{0,250}members: userId/);

console.log('group membership foundation guards smoke ok');
