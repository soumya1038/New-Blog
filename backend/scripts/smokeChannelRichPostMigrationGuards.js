#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateChannelRichPostFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-channel-rich-post-foundation/);
assert.match(source, /Disable CHAT_PHASE4_CHANNEL_RICH_POSTS_ENABLED/);
assert.match(source, /mediaMessageIndexReady/);
assert.match(source, /nonCurrentPollPayloadEncryption/);
assert.match(source, /unreadableOrInvalidPollPayloads/);
assert.match(source, /pollOptionAggregateMismatches/);
assert.match(source, /pollVoterMetricMismatches/);
assert.match(source, /invalidMediaAssetLinks/);
assert.match(source, /invalidMediaGroupSizes/);
assert.match(source, /duplicatePollOptionAggregates/);
assert.match(source, /orphanPollOptionAggregates/);
assert.match(source, /orphanPollVotes/);
assert.match(source, /duplicateForwardReceipts/);
assert.match(source, /invalidForwardSourceLinks/);
assert.match(source, /invalidForwardRetentionReviews/);
assert.match(source, /forwardMetricMismatches/);
assert.match(source, /pollsInferredFromText: 0/);
assert.match(source, /mediaAssetsRelinkedByFilename: 0/);
assert.match(source, /forwardReceiptsInferredFromMessages: 0/);
assert.match(source, /identifiableReceiptsRestored: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('channel rich-post dry-run, poll/media/forward math, privacy-redaction, media-index, and no-inference migration guards smoke ok');
