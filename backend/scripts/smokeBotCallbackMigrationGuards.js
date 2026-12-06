#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateBotCallbackFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-bot-callback-foundation/);
assert.match(source, /Disable all CHAT_PHASE7_BOT_\* flags/);
assert.match(source, /invalidMarkupProjection/);
assert.match(source, /invalidCallbackReference/);
assert.match(source, /invalidCallbackEncryption/);
assert.match(source, /legacyButtonsConverted: 0/);
assert.match(source, /callbackDataInferred: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('bot callback dry-run markup/query reference, encryption, state, no legacy conversion/inference and no-delete migration guards smoke ok');
