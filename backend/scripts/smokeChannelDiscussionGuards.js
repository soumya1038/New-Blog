#!/usr/bin/env node
process.env.CHAT_PHASE4_CHANNEL_DISCUSSIONS_ENABLED = 'true';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const ChannelDiscussionComment = require('../models/ChannelDiscussionComment');
const ChannelDiscussionCommentRevision = require('../models/ChannelDiscussionCommentRevision');
const ChannelDiscussionLink = require('../models/ChannelDiscussionLink');
const ChannelPostDiscussionThread = require('../models/ChannelPostDiscussionThread');

const read = relativePath => fs.readFileSync(
  path.resolve(__dirname, '..', relativePath),
  'utf8'
);
const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);

assert.ok(indexByName(ChannelDiscussionLink, 'channel_active_discussion_unique'));
assert.ok(indexByName(ChannelDiscussionLink, 'group_active_channel_discussion_unique'));
assert.ok(indexByName(ChannelPostDiscussionThread, 'channel_discussion_thread_key_unique'));
assert.ok(indexByName(ChannelPostDiscussionThread, 'channel_post_discussion_thread_unique'));
assert.ok(indexByName(ChannelDiscussionComment, 'channel_discussion_comment_sequence_unique'));
assert.ok(indexByName(ChannelDiscussionComment, 'channel_discussion_comment_group_sequence_unique'));
assert.ok(indexByName(ChannelDiscussionCommentRevision, 'channel_discussion_comment_revision_unique'));
assert.equal(
  ChannelDiscussionComment.schema.path('encryptedContent')?.options?.select,
  false
);

const service = read('services/channelDiscussionService.js');
const routes = read('routes/channelRoutes.js');
const environment = read('utils/envValidation.js');
const indexes = read('createIndexes.js');
const cleanup = read('utils/accountCleanup.js');
const retention = read('jobs/cleanupExpiredMessages.js');
const postService = read('services/channelPostService.js');

assert.match(service, /permission: 'manageDiscussion'/);
assert.match(service, /permission: 'manageConversation'/);
assert.match(service, /permission: 'sendMessages'/);
assert.match(service, /permission: 'manageMessages'/);
assert.match(service, /allocateConversationSequence/);
assert.match(service, /audienceType: 'active_conversation_members'/);
assert.match(service, /ChannelDiscussionCommentRevision\.create/);
assert.match(service, /Existing discussion history can only be re-linked/);
assert.doesNotMatch(service, /memberIds:/);
assert.match(routes, /\/:channelKey\/discussion/);
assert.match(routes, /\/:channelKey\/posts\/:postNumber\/discussion/);
assert.match(routes, /\/:channelKey\/posts\/:postNumber\/comments/);
assert.match(
  environment,
  /CHAT_PHASE4_CHANNEL_DISCUSSIONS_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true/
);
assert.match(indexes, /channel_discussion_comment_group_sequence_unique/);
assert.match(cleanup, /removeUserChannelDiscussionData/);
assert.match(retention, /ChannelDiscussionCommentRevision\.deleteMany/);
assert.match(retention, /ChannelPostDiscussionThread\.deleteMany/);
assert.match(postService, /ChannelPostDiscussionThread\.updateMany/);

console.log('channel discussion link identity, group authorization, stable threads, ordered encrypted comments, shared sync, revisions, retention, and cleanup guards smoke ok');
