#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateBotActionFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-bot-action-foundation/);
assert.match(source, /Disable all CHAT_PHASE7_BOT_\* flags/);
assert.match(source, /invalidBotMessageIdentity/);
assert.match(source, /invalidUserMessageBotProjection/);
assert.match(source, /invalidIdempotencyReference/);
assert.match(source, /invalidIdempotencyHash/);
assert.match(source, /humanMessagesConvertedToBotMessages: 0/);
assert.match(source, /historicalMessagesReattributed: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('bot action dry-run message author, idempotency reference/hash, no-attribution-inference and no-delete migration guards smoke ok');
