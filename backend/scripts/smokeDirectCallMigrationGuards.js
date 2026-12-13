#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateDirectCallFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-direct-call-foundation/);
assert.match(source, /Disable CHAT_PHASE5_DIRECT_CALL_FOUNDATION_ENABLED before execution/);
assert.match(source, /legacyCallLogsInferred: 0/);
assert.match(source, /clientStatusesTrusted: 0/);
assert.match(source, /plaintextDeviceIdsCopied: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /CallLog\.(insertMany|updateMany|deleteMany|findOneAndUpdate)/);

console.log('direct-call dry-run, confirmation, feature-off, no-client-trust, no-legacy-inference and no-deletion migration guards smoke ok');
