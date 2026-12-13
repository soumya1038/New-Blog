#!/usr/bin/env node
process.env.CHAT_PHASE4_CHANNEL_ENGAGEMENT_ENABLED = 'true';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const ChannelPostMetric = require('../models/ChannelPostMetric');
const ChannelPostReactionAggregate = require('../models/ChannelPostReactionAggregate');
const ChannelPostView = require('../models/ChannelPostView');

const read = relativePath => fs.readFileSync(
  path.resolve(__dirname, '..', relativePath),
  'utf8'
);
const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);

assert.ok(indexByName(ChannelPostMetric, 'channel_post_metric_message_unique'));
assert.ok(indexByName(ChannelPostMetric, 'channel_post_metric_number_unique'));
assert.ok(indexByName(ChannelPostView, 'channel_post_view_unique'));
assert.ok(indexByName(ChannelPostView, 'channel_post_view_retention_review_idx'));
assert.ok(indexByName(
  ChannelPostReactionAggregate,
  'channel_post_reaction_aggregate_unique'
));

const service = read('services/channelEngagementService.js');
const routes = read('routes/channelRoutes.js');
const environment = read('utils/envValidation.js');
const indexes = read('createIndexes.js');
const cleanup = read('utils/accountCleanup.js');

assert.match(service, /MessageReaction\.findOneAndUpdate/);
assert.match(service, /ChannelPostReactionAggregate\.findOneAndUpdate/);
assert.match(service, /ChannelPostView\.create/);
assert.match(service, /authenticatedViewCount: 1/);
assert.match(service, /audienceType: 'active_conversation_members'/);
assert.match(service, /eventType: 'message\.reaction_updated'/);
assert.doesNotMatch(service, /reactions:\s*\[/);
assert.doesNotMatch(service, /actorUserId,\s*\n\s*\}/);
assert.match(routes, /\/:channelKey\/posts\/:postNumber\/view/);
assert.match(routes, /\/:channelKey\/posts\/:postNumber\/engagement/);
assert.match(routes, /\/:channelKey\/posts\/:postNumber\/reaction/);
assert.match(
  environment,
  /CHAT_PHASE4_CHANNEL_ENGAGEMENT_ENABLED requires CHAT_PHASE4_CHANNEL_POSTS_ENABLED=true/
);
assert.match(indexes, /channel_post_view_unique/);
assert.match(indexes, /channel_post_reaction_aggregate_unique/);
assert.match(cleanup, /removeUserChannelEngagement/);

console.log('channel bounded view receipts, aggregate-only reactions, privacy, routes, flags, indexes, and cleanup guards smoke ok');
