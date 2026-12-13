#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateBotMediaFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-bot-media-foundation/);
assert.match(source, /Disable all CHAT_PHASE7_BOT_\* flags/);
assert.match(source, /invalidBotAssetOwnership/);
assert.match(source, /invalidBotAssetReference/);
assert.match(source, /invalidMediaActionHash/);
assert.match(source, /invalidMediaActionLinkage/);
assert.match(source, /legacyMediaReattributed: 0/);
assert.match(source, /providerObjectsMoved: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('bot media dry-run ownership, provider/reference, action hash/linkage, no attribution inference, no provider movement and no-delete migration guards smoke ok');
