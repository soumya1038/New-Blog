#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateGroupInviteFoundation.js'),
  'utf8'
);

assert.match(source, /--confirm-group-invite-foundation/);
assert.match(source, /Disable CHAT_PHASE3_GROUP_INVITES_ENABLED before migration execution/);
assert.match(source, /Execution blocked: resolve structural invite and join-request inconsistencies/);
assert.match(source, /plaintextTokenFields/);
assert.match(source, /duplicateTokenHashes/);
assert.match(source, /duplicatePendingRequests/);
assert.match(source, /orphanInvites/);
assert.match(source, /orphanRequests/);
assert.match(source, /approvedMissingMembership/);
assert.match(source, /expiredPendingRequests/);
assert.match(source, /status: 'expired'/);
assert.match(source, /expiredRequestsMigrated/);
assert.doesNotMatch(source, /\$unset: \{ token:/);

console.log('group invite migration guards smoke ok');
