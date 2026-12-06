#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateBotInlineModeFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-bot-inline-mode-foundation/);
assert.match(source, /Disable all CHAT_PHASE7_BOT_\* flags/);
assert.match(source, /invalidInlineQueryReference/);
assert.match(source, /invalidInlineQueryEncryption/);
assert.match(source, /invalidViaBotMessageProjection/);
assert.match(source, /legacyInlineResultsConverted: 0/);
assert.match(source, /historicalSelectionsCreated: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('bot inline-mode dry-run query/result/via-message reference, encryption, state, no conversion/selection inference and no-delete migration guards smoke ok');
