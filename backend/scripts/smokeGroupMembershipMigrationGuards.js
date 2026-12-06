#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const source = fs.readFileSync(path.resolve(__dirname, 'migrateGroupMembershipFoundation.js'), 'utf8');
const flags = fs.readFileSync(path.resolve(__dirname, '..', 'utils', 'chatFeatureFlags.js'), 'utf8');
assert.match(source, /--confirm-group-membership-foundation/);
assert.match(source, /reconcileNormalizedGroupState/);
assert.match(source, /force: true/);
assert.match(source, /topicKey: ''/);
assert.match(source, /missingActiveMemberships/);
assert.match(source, /staleActiveMemberships/);
assert.match(source, /roleMismatches/);
assert.match(source, /templateMismatches/);
assert.match(source, /permissionMismatches/);
assert.match(source, /missingReadCursors/);
assert.match(source, /laggingReadCursors/);
assert.match(flags, /CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED/);
console.log('group membership migration guards smoke ok');
