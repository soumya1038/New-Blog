#!/usr/bin/env node
process.env.CHAT_PHASE4_CHANNEL_RICH_POSTS_ENABLED = 'true';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const ChannelPollOptionAggregate = require('../models/ChannelPollOptionAggregate');
const ChannelPostForward = require('../models/ChannelPostForward');

const read = relativePath => fs.readFileSync(
  path.resolve(__dirname, '..', relativePath),
  'utf8'
);
const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);

assert.ok(indexByName(
  ChannelPollOptionAggregate,
  'channel_poll_option_aggregate_unique'
));
assert.ok(indexByName(ChannelPostForward, 'channel_post_forward_destination_unique'));
assert.ok(indexByName(ChannelPostForward, 'channel_post_forward_retention_review_idx'));
assert.equal(ChannelPostForward.schema.path('forwardedBy')?.options?.select, false);

const service = read('services/channelRichPostService.js');
const postService = read('services/channelPostService.js');
const routes = read('routes/channelRoutes.js');
const fileRoutes = read('routes/fileRoutes.js');
const messageController = read('controllers/messageController.js');
const environment = read('utils/envValidation.js');
const indexes = read('createIndexes.js');
const retention = read('jobs/cleanupExpiredMessages.js');
const accountCleanup = read('utils/accountCleanup.js');

assert.match(service, /validateRichMessage\('poll'/);
assert.match(service, /ChannelPollOptionAggregate\.updateOne/);
assert.match(service, /MessagePollVote\.findOneAndUpdate/);
assert.match(service, /publishChannelMediaAlbum/);
assert.match(service, /status: 'ready'/);
assert.match(service, /message: null/);
assert.match(service, /context\.conversation\.contentProtectionEnabled/);
assert.match(service, /ChannelPostForward\.create/);
assert.match(service, /message\.forward_updated/);
assert.match(service, /audienceType: 'active_conversation_members'/);
assert.doesNotMatch(service, /memberIds:/);
assert.doesNotMatch(service, /actorUserId:/);
assert.match(postService, /createChannelPostRecord/);
assert.match(postService, /IDEMPOTENCY_CONFLICT/);
assert.match(routes, /\/:channelKey\/polls/);
assert.match(routes, /\/:channelKey\/media-albums/);
assert.match(routes, /\/:channelKey\/posts\/:postNumber\/poll/);
assert.match(fileRoutes, /channelKey/);
assert.match(fileRoutes, /assertChannelPermission/);
assert.match(messageController, /recordChannelPostForward/);
assert.match(
  environment,
  /CHAT_PHASE4_CHANNEL_RICH_POSTS_ENABLED requires CHAT_PHASE2_MEDIA_PIPELINE_ENABLED=true/
);
assert.match(indexes, /channel_poll_option_aggregate_unique/);
assert.match(indexes, /channel_post_forward_destination_unique/);
assert.match(retention, /ChannelPollOptionAggregate\.deleteMany/);
assert.match(retention, /ChannelPostForward\.deleteMany/);
assert.match(accountCleanup, /removeUserChannelRichPostData/);

console.log('channel polls, secure albums, protected forwarding, aggregate-only sync, indexes, flags, retention, and cleanup guards smoke ok');
