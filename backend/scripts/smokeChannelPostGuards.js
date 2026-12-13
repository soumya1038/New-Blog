#!/usr/bin/env node
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE2_SEARCH_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_POSTS_ENABLED = 'true';
process.env.CHAT_SEARCH_HMAC_SECRET = 'phase4-channel-post-guard-search-secret-value';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const Message = require('../models/Message');
const {
  isChatPhase4FeatureEnabled,
} = require('../utils/chatFeatureFlags');

const read = relativePath => fs.readFileSync(
  path.resolve(__dirname, '..', relativePath),
  'utf8'
);
const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);

assert.equal(isChatPhase4FeatureEnabled('channelPosts'), true);
assert.ok(indexByName(Message, 'message_channel_post_number_unique'));

const service = read('services/channelPostService.js');
const routes = read('routes/channelRoutes.js');
const socket = read('socket/chatSocket.js');
const push = read('services/chatPushService.js');
const environment = read('utils/envValidation.js');
const cleanup = read('utils/accountCleanup.js');
const indexes = read('createIndexes.js');

assert.match(service, /allocateConversationSequence/);
assert.match(service, /normalizeClientMessageId/);
assert.match(service, /runGroupCommandGate/);
assert.match(service, /assertChannelPermission\(\{ context, permission: 'publishPosts' \}\)/);
assert.match(service, /audienceType: 'active_conversation_members'/);
assert.match(service, /eventType: 'message\.created'/);
assert.match(service, /eventType: 'message\.updated'/);
assert.match(service, /eventType: 'message\.deleted'/);
assert.match(service, /upsertMessageSearchIndex/);
assert.match(service, /MessageRevision\.create/);
assert.match(service, /channelAuthorProfileVisible/);
assert.match(service, /\? \{ userId: message\.sender \} : \{\}/);
assert.doesNotMatch(service, /memberIds:/);
assert.match(routes, /router\.post\('\/:channelKey\/posts', protect/);
assert.match(routes, /router\.patch\('\/:channelKey\/posts\/:postNumber', protect/);
assert.match(socket, /socket\.on\('channel:post:publish'/);
assert.match(socket, /channel:post:receive/);
assert.match(socket, /channel:post:published/);
assert.match(push, /\/channels\/\$\{channelKey\}\/posts\/\$\{postNumber\}/);
assert.match(cleanup, /channelAuthorProfileVisible: false/);
assert.match(indexes, /message_channel_post_number_unique/);
assert.match(
  environment,
  /CHAT_PHASE4_CHANNEL_POSTS_ENABLED requires CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED=true/
);
assert.match(
  environment,
  /CHAT_PHASE4_CHANNEL_POSTS_ENABLED requires CHAT_PHASE2_SEARCH_ENABLED=true/
);

console.log('channel ordered posts, identity privacy, shared outbox, routes, socket, push, and cleanup guards smoke ok');
