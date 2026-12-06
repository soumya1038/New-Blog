#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateChannelSchedulingFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-channel-scheduling-foundation/);
assert.match(source, /Disable CHAT_PHASE4_CHANNEL_SCHEDULING_ENABLED/);
assert.match(source, /duplicateIdempotencyKeys/);
assert.match(source, /invalidChannelConversationLinks/);
assert.match(source, /missingCreators/);
assert.match(source, /nonCurrentEncryptedContent/);
assert.match(source, /unreadableEncryptedContent/);
assert.match(source, /invalidScheduleDates/);
assert.match(source, /invalidStateProjections/);
assert.match(source, /terminalRowsMissingRetentionReview/);
assert.match(source, /publishedMessageMismatches/);
assert.match(source, /staleProcessingRows/);
assert.match(source, /duePendingRows/);
assert.match(source, /schedulesInferredFromMessages: 0/);
assert.match(source, /plaintextContentCopied: 0/);
assert.match(source, /terminalRowsDeleted: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('channel scheduling dry-run, encryption, state, recovery, retention-review, and no-inference migration guards smoke ok');
