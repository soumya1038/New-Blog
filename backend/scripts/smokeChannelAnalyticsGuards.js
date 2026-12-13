#!/usr/bin/env node
process.env.CHAT_PHASE4_CHANNEL_ANALYTICS_ENABLED = 'true';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const ChannelAnalyticsDailyBucket = require('../models/ChannelAnalyticsDailyBucket');
const ChannelPostMetric = require('../models/ChannelPostMetric');

const read = relativePath => fs.readFileSync(
  path.resolve(__dirname, '..', relativePath),
  'utf8'
);
const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);

assert.ok(indexByName(ChannelAnalyticsDailyBucket, 'channel_analytics_daily_unique'));
assert.ok(indexByName(
  ChannelAnalyticsDailyBucket,
  'channel_analytics_conversation_timeline_idx'
));
assert.ok(indexByName(
  ChannelAnalyticsDailyBucket,
  'channel_analytics_retention_review_idx'
));
assert.ok(ChannelPostMetric.schema.path('redactedAuthenticatedViewCount'));

const counterService = read('services/channelAnalyticsCounterService.js');
const readService = read('services/channelAnalyticsService.js');
const foundation = read('services/channelFoundationService.js');
const access = read('services/channelAccessService.js');
const post = read('services/channelPostService.js');
const engagement = read('services/channelEngagementService.js');
const rich = read('services/channelRichPostService.js');
const discussion = read('services/channelDiscussionService.js');
const routes = read('routes/channelRoutes.js');
const environment = read('utils/envValidation.js');
const indexes = read('createIndexes.js');

assert.match(counterService, /Date\.UTC/);
assert.match(counterService, /\$setOnInsert/);
assert.match(counterService, /retentionReviewAt/);
assert.match(readService, /permission: 'viewAnalytics'/);
assert.match(readService, /timeZone: 'UTC'/);
assert.match(readService, /authenticatedView: 'One first-view receipt/);
assert.match(readService, /privacyRedactions/);
assert.match(foundation, /subscriberJoins/);
assert.match(foundation, /subscriberLeaves/);
assert.match(access, /subscriberJoins/);
assert.match(post, /postsPublished/);
assert.match(engagement, /authenticatedViews/);
assert.match(engagement, /reactionsAdded/);
assert.match(engagement, /reactionsRemoved/);
assert.match(engagement, /reactionsChanged/);
assert.match(engagement, /redactedAuthenticatedViewCount/);
assert.match(rich, /forwardsRecorded/);
assert.match(rich, /pollVotersAdded/);
assert.match(rich, /pollVotesChanged/);
assert.match(discussion, /discussionCommentsCreated/);
assert.match(discussion, /discussionCommentsEdited/);
assert.match(discussion, /discussionCommentsDeleted/);
assert.match(routes, /\/:channelKey\/analytics/);
assert.match(
  environment,
  /CHAT_PHASE4_CHANNEL_ANALYTICS_ENABLED requires \$\{dependency\}=true/
);
assert.match(indexes, /channel_analytics_daily_unique/);
assert.doesNotMatch(counterService, /userId|viewer|forwardedBy|memberIds/);

console.log('channel UTC aggregate analytics, transactional source hooks, admin permission, redaction math, explicit definitions, retention review, and indexes guards smoke ok');
