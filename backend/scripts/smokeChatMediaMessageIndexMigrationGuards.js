#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateChatMediaMessageIndex.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-chat-media-message-index/);
assert.match(source, /Disable CHAT_PHASE2_MEDIA_PIPELINE_ENABLED/);
assert.match(source, /legacy_sparse/);
assert.match(source, /current_partial/);
assert.match(source, /unexpected_definition/);
assert.match(source, /duplicateLinkedMessages/);
assert.match(source, /unlinkedAssetsWithExplicitNull/);
assert.match(source, /dropIndex\(indexName\)/);
assert.match(source, /partialFilterExpression: desiredPartialFilter/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('chat media message partial-index dry-run, duplicate blocker, feature-off execution, and no-record-deletion guards smoke ok');
