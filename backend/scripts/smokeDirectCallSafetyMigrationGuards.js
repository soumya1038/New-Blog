#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateDirectCallSafetyFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-direct-call-safety-foundation/);
assert.match(source, /Disable CHAT_PHASE5_DIRECT_CALL_SAFETY_ENABLED before execution/);
assert.match(source, /legacyCallLogsInferred: 0/);
assert.match(source, /legacyDurationsTrusted: 0/);
assert.match(source, /diagnosticsInferredFromLogs: 0/);
assert.match(source, /consentInferred: 0/);
assert.match(source, /plaintextEvidenceCopied: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /CallLog\.(insertMany|updateMany|deleteMany|findOneAndUpdate)/);

console.log('direct-call safety dry-run, confirmation, feature-off, no-report/consent/diagnostic inference, encryption audit and no-deletion migration guards smoke ok');
