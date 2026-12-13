#!/usr/bin/env node

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, 'migrateConversationFoundation.js'), 'utf8');

assert.match(source, /--execute/);
assert.match(source, /--confirm-conversation-foundation/);
assert.match(source, /if \(execute && !hasFlag\(CONFIRM_FLAG\)\)/);
assert.match(source, /autoIndex: false/);
assert.match(source, /--after-pair/);
assert.match(source, /--after-group-id/);
assert.match(source, /Conversation\.createIndexes\(\)/);
assert.match(source, /ensureDirectConversation/);
assert.match(source, /ensureGroupConversation/);
assert.match(source, /Message linking and sequence backfill are intentionally not performed/);
assert.doesNotMatch(source, /deleteMany|dropCollection|dropDatabase/);

console.log('conversation migration guards smoke ok');
