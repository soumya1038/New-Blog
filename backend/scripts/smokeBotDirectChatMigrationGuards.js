#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateBotDirectChatFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-bot-direct-chat-foundation/);
assert.match(source, /Disable all CHAT_PHASE7_BOT_\* flags/);
assert.match(source, /invalidConversationIdentity/);
assert.match(source, /invalidMembershipProjection/);
assert.match(source, /invalidUpdateConversationReference/);
assert.match(source, /humanDirectChatsConvertedToBotChats: 0/);
assert.match(source, /historicalMessagesExposed: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('bot direct-chat dry-run identity, conversation/member/update references, no conversion/history inference and no-delete migration guards smoke ok');
