#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateChannelPostFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-channel-post-foundation/);
assert.match(source, /Disable CHAT_PHASE4_CHANNEL_POSTS_ENABLED/);
assert.match(source, /channelsMissingPostDefaults/);
assert.match(source, /channelPostCounterMismatches/);
assert.match(source, /channelLastPublishedAtMismatches/);
assert.match(source, /partialChannelPosts/);
assert.match(source, /invalidChannelPostLinks/);
assert.match(source, /duplicateChannelPostNumbers/);
assert.match(source, /channelPostSequenceMismatches/);
assert.match(source, /invalidChannelIdentityProjections/);
assert.match(source, /nonCurrentChannelAuthorEncryption/);
assert.match(source, /channelPostsMissingCreatedOutbox/);
assert.match(source, /activeChannelPostsMissingSearchIndex/);
assert.match(source, /deletedChannelPostsWithSearchIndex/);
assert.match(source, /channelPostingIdentitiesInferred: 0/);
assert.match(source, /channelPostNumbersInferred: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('channel post dry-run, identity, ordering, outbox, search, and no-inference migration guards smoke ok');
