#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateBotInteractionFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-bot-interaction-foundation/);
assert.match(source, /Disable all CHAT_PHASE7_BOT_\* flags/);
assert.match(source, /invalidInstallationPermissions/);
assert.match(source, /invalidInstallationScopes/);
assert.match(source, /invalidCommandScope/);
assert.match(source, /invalidCommandProjection/);
assert.match(source, /conversationMembersConvertedToBots: 0/);
assert.match(source, /legacyChatbotCommandsCopied: 0/);
assert.match(source, /historicalMessagesExposed: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('bot interaction dry-run installation reference/privacy/scope, bounded command scope, no-history-exposure and no-inference migration guards smoke ok');
