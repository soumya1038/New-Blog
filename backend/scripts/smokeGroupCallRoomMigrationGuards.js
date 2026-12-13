#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateGroupCallRoomFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-group-call-room-foundation/);
assert.match(source, /Disable CHAT_PHASE6_GROUP_CALL_FOUNDATION_ENABLED before execution/);
assert.match(source, /legacyCallsInferred: 0/);
assert.match(source, /embeddedParticipantsCopied: 0/);
assert.match(source, /clientRoomNamesTrusted: 0/);
assert.match(source, /providerTokensCopied: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(
  source,
  /GroupCall\.(insertMany|updateMany|deleteMany|findOneAndUpdate)/
);

console.log('group-call dry-run, confirmation, feature-off, no-client-trust, no-legacy-inference and no-deletion migration guards smoke ok');
