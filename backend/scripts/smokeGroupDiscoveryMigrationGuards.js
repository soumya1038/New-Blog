#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateGroupDiscoveryFoundation.js'),
  'utf8'
);

assert.match(source, /--confirm-group-discovery-foundation/);
assert.match(source, /Disable CHAT_PHASE3_GROUP_DISCOVERY_ENABLED before migration execution/);
assert.match(source, /Execution blocked: resolve structural public-discovery inconsistencies/);
assert.match(source, /groupsMissingDiscoveryDefaults/);
assert.match(source, /conversationsMissingDiscoveryDefaults/);
assert.match(source, /projectionMismatches/);
assert.match(source, /publicGroupsMissingUsername/);
assert.match(source, /privateGroupsWithUsername/);
assert.match(source, /activeIdentityMismatches/);
assert.match(source, /duplicateUsernames/);
assert.match(source, /duplicateSkeletons/);
assert.match(source, /membershipsMissingHistoryBoundary/);
assert.match(source, /invalidHistoryBoundaries/);
assert.match(source, /expiredRedirectsDeleted/);
assert.match(source, /\$ifNull: \['\$visibility', 'private'\]/);
assert.doesNotMatch(source, /Group\.updateMany\(\s*\{\},/);

console.log('group discovery migration guards smoke ok');
