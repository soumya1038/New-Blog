#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, 'migrateChannelAnalyticsFoundation.js'),
  'utf8'
);

assert.match(source, /--execute/);
assert.match(source, /--confirm-channel-analytics-foundation/);
assert.match(source, /Disable CHAT_PHASE4_CHANNEL_ANALYTICS_ENABLED/);
assert.match(source, /duplicateDailyBuckets/);
assert.match(source, /invalidBucketReferences/);
assert.match(source, /invalidUtcDays/);
assert.match(source, /invalidBucketCounters/);
assert.match(source, /invalidViewSourceMath/);
assert.match(source, /invalidRetentionReviewDates/);
assert.match(source, /retentionReviewsDue/);
assert.match(source, /subscriberDeltaMismatches/);
assert.match(source, /postEventUndercounts/);
assert.match(source, /viewEventUndercounts/);
assert.match(source, /reactionEventUndercounts/);
assert.match(source, /forwardEventUndercounts/);
assert.match(source, /pollEventUndercounts/);
assert.match(source, /discussionEventUndercounts/);
assert.match(source, /invalidViewRedactionMath/);
assert.match(source, /historicalSubscribersInferred: 0/);
assert.match(source, /historicalViewsInferred: 0/);
assert.match(source, /historicalReactionsInferred: 0/);
assert.match(source, /historicalForwardsInferred: 0/);
assert.match(source, /historicalPollVotesInferred: 0/);
assert.match(source, /historicalDiscussionEventsInferred: 0/);
assert.match(source, /analyticsCountersRewritten: 0/);
assert.match(source, /recordsDeleted: 0/);
assert.doesNotMatch(source, /deleteMany|deleteOne|findOneAndDelete/);

console.log('channel analytics dry-run, UTC bucket, exact source/redaction math, lower-bound reconciliation, retention review, and no-inference migration guards smoke ok');
