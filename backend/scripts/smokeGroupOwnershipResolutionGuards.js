#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'resolveGroupOwnershipConflict.js'),
  'utf8'
);

assert.match(source, /--confirm-group-ownership-resolution/);
assert.match(source, /readArg\('group-id'\)/);
assert.match(source, /readArg\('owner-id'\)/);
assert.match(source, /A valid --\$\{label\}=<object-id> is required/);
assert.match(source, /use the protected ownership-transfer API/);
assert.match(source, /selected owner must already be a current legacy group member/);
assert.match(source, /selected owner account does not exist/);
assert.match(source, /_id: targetGroupId, __v: group\.__v/);
assert.match(source, /matchedCount !== 1/);
assert.match(source, /reconcileNormalizedGroupState/);
assert.match(source, /role: 'owner'/);
assert.match(source, /transaction was rolled back/);
assert.match(source, /Disable Phase 3 normalized groups and permissions before ownership repair/);
assert.doesNotMatch(source, /members\[0\]/);

console.log('group ownership resolution guards smoke ok');
