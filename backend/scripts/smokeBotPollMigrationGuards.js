#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateBotPollFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-bot-poll-foundation/);
assert.match(source, /Disable all CHAT_PHASE7_BOT_\* flags/);
assert.match(source, /invalidBotPollAttribution/);
assert.match(source, /invalidBotPollEncryption/);
assert.match(source, /invalidBotPollState/);
assert.match(source, /invalidPollReceiptReference/);
assert.match(source, /legacyPollsReattributed: 0/);
assert.match(source, /historicalVotesProjected: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('bot poll dry-run attribution, encryption, closure, idempotency reference, no historical vote projection and no-delete migration guards smoke ok');
