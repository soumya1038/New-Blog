#!/usr/bin/env node

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, 'migrateMessageConversationLinks.js'), 'utf8');
assert.match(source, /--confirm-message-conversation-links/);
assert.match(source, /--after-conversation-id/);
assert.match(source, /--conversation-id/);
assert.match(source, /clientMessageId: `legacy:\$\{message\._id\}`/);
assert.match(source, /sort\(\{ createdAt: 1, _id: 1 \}\)/);
assert.match(source, /\$max: \{ lastSequence:/);
assert.match(source, /runTransactionWithRetry\(migrate, syncTransactionOptions\)/);
assert.match(source, /Message\.bulkWrite\(operations, \{ ordered: true, session \}\)/);
assert.match(source, /conversation: null/);
assert.doesNotMatch(source, /deleteMany|dropCollection|dropDatabase/);

console.log('message link migration guards smoke ok');
