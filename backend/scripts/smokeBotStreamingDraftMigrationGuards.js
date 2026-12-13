#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateBotStreamingDraftFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-bot-streaming-draft-foundation/);
assert.match(source, /Disable all CHAT_PHASE7_BOT_\* flags/);
assert.match(source, /invalidDraftIdentity/);
assert.match(source, /invalidDraftEncryption/);
assert.match(source, /invalidDraftReference/);
assert.match(source, /invalidMutationReference/);
assert.match(source, /historicalDraftsSynthesized: 0/);
assert.match(source, /expiredDraftsMaterialized: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('bot streaming-draft dry-run identity, encryption, direct reference, mutation linkage, no historical synthesis/expiry mutation and no-delete migration guards smoke ok');
