#!/usr/bin/env node
process.env.CHAT_PHASE4_CHANNEL_SCHEDULING_ENABLED = 'true';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const ScheduledChannelPost = require('../models/ScheduledChannelPost');

const read = relativePath => fs.readFileSync(
  path.resolve(__dirname, '..', relativePath),
  'utf8'
);
const indexByName = name => ScheduledChannelPost.schema.indexes()
  .find(([, options]) => options?.name === name);

assert.equal(
  ScheduledChannelPost.schema.path('encryptedContent')?.options?.select,
  false
);
assert.equal(ScheduledChannelPost.schema.path('content'), undefined);
assert.ok(indexByName('scheduled_channel_post_idempotency_unique'));
assert.equal(
  indexByName('scheduled_channel_post_idempotency_unique')[1].unique,
  true
);
assert.ok(indexByName('scheduled_channel_post_due_idx'));
assert.ok(indexByName('scheduled_channel_post_list_idx'));
assert.ok(indexByName('scheduled_channel_post_creator_idx'));
assert.ok(indexByName('scheduled_channel_post_retention_review_idx'));

const service = read('services/channelSchedulingService.js');
const routes = read('routes/channelRoutes.js');
const server = read('server.js');
const environment = read('utils/envValidation.js');
const indexes = read('createIndexes.js');
const cleanup = read('utils/accountCleanup.js');

assert.match(service, /encryptedContent: encrypt\(validation\.value\)/);
assert.match(service, /publishChannelTextPost\(\{/);
assert.match(service, /clientMessageId: claimed\.clientMessageId/);
assert.match(service, /lockedAt: \{ \$lte:/);
assert.match(service, /idempotentReplay/);
assert.match(service, /dispatchRunning/);
assert.match(routes, /\/:channelKey\/scheduled-posts/);
assert.match(routes, /\/:channelKey\/scheduled-posts\/:scheduledPostId/);
assert.match(server, /startScheduledChannelPostDispatcher\(io\)/);
assert.match(
  environment,
  /CHAT_PHASE4_CHANNEL_SCHEDULING_ENABLED requires CHAT_PHASE4_CHANNEL_POSTS_ENABLED=true/
);
assert.match(indexes, /scheduled_channel_post_idempotency_unique/);
assert.match(indexes, /scheduled_channel_post_creator_idx/);
assert.match(indexes, /scheduled_channel_post_retention_review_idx/);
assert.match(cleanup, /ScheduledChannelPost\.deleteMany\(\{ createdBy: userId \}\)/);

console.log('channel scheduling encryption, idempotency, crash recovery, routes, worker, indexes, flags, and account cleanup guards smoke ok');
