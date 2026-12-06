#!/usr/bin/env node
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const {
  assertMembershipPermission,
  isBanActive,
  isRestrictionActive,
  normalizeExpectedVersion,
  normalizeRestrictedActions,
  resolveUntil,
} = require('../services/groupModerationService');
const { resolveGroupPermissions } = require('../utils/groupPermissionTemplates');

const member = {
  status: 'active',
  role: 'member',
  permissions: resolveGroupPermissions({ template: 'member' }),
  restrictedActions: [],
  restrictedUntil: null,
};
assert.equal(
  assertMembershipPermission({ membership: member, permission: 'sendMessages' }),
  member
);
assert.throws(
  () => assertMembershipPermission({ membership: member, permission: 'banMembers' }),
  error => error.code === 'PERMISSION_DENIED'
);

const restricted = {
  ...member,
  restrictedActions: ['sendMessages'],
  restrictedUntil: new Date(Date.now() + 60_000),
};
assert.equal(isRestrictionActive(restricted), true);
assert.throws(
  () => assertMembershipPermission({ membership: restricted, permission: 'sendMessages' }),
  error => error.code === 'MEMBER_RESTRICTED'
);
assert.equal(
  isRestrictionActive({
    ...restricted,
    restrictedUntil: new Date(Date.now() - 1_000),
  }),
  false
);
assert.equal(isBanActive({ status: 'banned', banUntil: null }), true);
assert.equal(
  isBanActive({ status: 'banned', banUntil: new Date(Date.now() - 1_000) }),
  false
);
assert.deepEqual(
  normalizeRestrictedActions(['sendMessages', 'sendMessages', 'sendMedia']),
  ['sendMessages', 'sendMedia']
);
assert.throws(() => normalizeRestrictedActions(['injectedPermission']));
assert.equal(normalizeExpectedVersion('3'), 3);
assert.throws(() => normalizeExpectedVersion(-1));
assert.ok(resolveUntil({ durationSeconds: 60 }) > new Date());
assert.equal(resolveUntil({ durationSeconds: null }), null);
assert.throws(() => resolveUntil({ durationSeconds: 1 }));

const service = fs.readFileSync(
  path.resolve(__dirname, '..', 'services', 'groupModerationService.js'),
  'utf8'
);
const routes = fs.readFileSync(
  path.resolve(__dirname, '..', 'routes', 'groupModerationRoutes.js'),
  'utf8'
);
const groupRoutes = fs.readFileSync(
  path.resolve(__dirname, '..', 'routes', 'groupRoutes.js'),
  'utf8'
);
const ordered = fs.readFileSync(
  path.resolve(__dirname, '..', 'services', 'orderedMessageCommandService.js'),
  'utf8'
);
const voice = fs.readFileSync(
  path.resolve(__dirname, '..', 'routes', 'voiceRoutes.js'),
  'utf8'
);
const messageController = fs.readFileSync(
  path.resolve(__dirname, '..', 'controllers', 'messageController.js'),
  'utf8'
);
const chatSocket = fs.readFileSync(
  path.resolve(__dirname, '..', 'socket', 'chatSocket.js'),
  'utf8'
);
const accountCleanup = fs.readFileSync(
  path.resolve(__dirname, '..', 'utils', 'accountCleanup.js'),
  'utf8'
);
const twoFactor = fs.readFileSync(
  path.resolve(__dirname, '..', 'utils', 'twoFactor.js'),
  'utf8'
);
const integration = fs.readFileSync(
  path.resolve(__dirname, 'smokeGroupModerationIntegration.js'),
  'utf8'
);

assert.match(service, /isChatPhase3FeatureEnabled\('groupPermissions'\)/);
assert.match(service, /Transfer ownership before moderating the owner/);
assert.match(service, /moderationVersion: expectedVersion/);
assert.match(service, /permissionVersion: expectedVersion/);
assert.match(service, /server permission/);
assert.match(service, /banUntil: \{ \$lte: new Date\(\) \}/);
assert.match(service, /roles: \['owner'\]/);
assert.doesNotMatch(service, /req\.body[\s\S]{0,100}role/);

assert.match(routes, /requireSensitiveActionToken\(ownershipAction\)/);
assert.match(routes, /requireTwoFactorForAction\(ownershipAction\)/);
assert.match(routes, /expectedOwnerPermissionVersion/);
assert.match(routes, /expectedModerationVersion/);
assert.match(twoFactor, /transfer_group_ownership: 'transfer this group ownership'/);

assert.match(groupRoutes, /assertGroupJoinAllowed/);
assert.match(groupRoutes, /assertMemberCanLeave/);
assert.match(groupRoutes, /assertCanRemoveMember/);
assert.match(groupRoutes, /permission: 'manageInvites'/);
assert.match(groupRoutes, /!groupPermissionsEnabled\(\) && !isGroupAdmin/);
assert.match(ordered, /assertMembershipPermission\(\{ membership, permission: 'sendMessages' \}\)/);
assert.match(voice, /permission: 'sendMedia'/);
assert.match(messageController, /permission: 'sendMessages'/);
assert.match(messageController, /\.select\('members admins coAdmins settings'\)/);
assert.match(messageController, /status >= 400 && status < 500/);
assert.match(messageController, /error\.code \? \{ code: error\.code \} : \{\}/);
assert.match(chatSocket, /permission: 'sendMessages'/);
assert.match(chatSocket, /'_id members admins coAdmins settings'/);
assert.match(chatSocket, /status >= 400 && status < 500/);
assert.match(chatSocket, /code: error\?\.code \|\| null/);
assert.match(accountCleanup, /assertUserOwnsNoGroups\(\{ userId \}\)/);
assert.match(integration, /ConversationAdminTemplate\.deleteMany/);
assert.match(integration, /Group\.deleteMany\(\{ _id: groupId \}\)/);

console.log('group moderation permission matrix and route guards smoke ok');
