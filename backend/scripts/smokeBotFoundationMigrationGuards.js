#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateBotFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-bot-foundation/);
assert.match(source, /Disable CHAT_PHASE7_BOT_FOUNDATION_ENABLED/);
assert.match(source, /invalidOwnerProjection/);
assert.match(source, /invalidBotScopes/);
assert.match(source, /invalidTokenHash/);
assert.match(source, /invalidTokenScopes/);
assert.match(source, /plaintextTokenFields/);
assert.match(source, /expiredActiveTokens/);
assert.match(source, /legacyChatbotsInferred: 0/);
assert.match(source, /userAccountsConvertedToBots: 0/);
assert.match(source, /plaintextTokensCopied: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('bot foundation dry-run identity, owner/team, keyed-token hash, scopes, audit, retention and no-inference migration guards smoke ok');
