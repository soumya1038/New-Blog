#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateGroupPermissionFoundation.js'),
  'utf8'
);

assert.match(source, /--confirm-group-permission-foundation/);
assert.match(source, /Disable CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED before migration execution/);
assert.match(source, /Execution blocked: one or more groups have no legacy owner member/);
assert.match(source, /explicit ownership-resolution workflow/);
assert.match(source, /reconcileNormalizedGroupState\(\{ groupId: group\._id, session, force: true \}\)/);
assert.match(source, /missingLegacyOwners/);
assert.match(source, /conversationOwnerMismatches/);
assert.match(source, /ownerRoleMismatches/);
assert.match(source, /templateMismatches/);
assert.match(source, /permissionMismatches/);
assert.match(source, /activeBanLegacyMemberships/);
assert.match(source, /expiredRestrictions/);

console.log('group permission migration guards smoke ok');
