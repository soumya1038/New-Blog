#!/usr/bin/env node
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED = 'true';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const Channel = require('../models/Channel');
const ChannelAdministrator = require('../models/ChannelAdministrator');
const {
  CHANNEL_ADMIN_PERMISSION_KEYS,
  normalizeChannelPermissions,
} = require('../utils/channelPermissionTemplates');
const {
  isChatPhase4FeatureEnabled,
  phase4FeatureEnvironment,
} = require('../utils/chatFeatureFlags');

const read = relativePath => fs.readFileSync(
  path.resolve(__dirname, '..', relativePath),
  'utf8'
);
const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);

assert.equal(
  phase4FeatureEnvironment.channelFoundation,
  'CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED'
);
assert.equal(isChatPhase4FeatureEnabled('channelFoundation'), true);
assert.equal(isChatPhase4FeatureEnabled('unknown'), false);
assert.equal(new Set(CHANNEL_ADMIN_PERMISSION_KEYS).size, CHANNEL_ADMIN_PERMISSION_KEYS.length);
assert.equal(normalizeChannelPermissions({ template: 'owner' }).manageAdministrators, true);
assert.equal(normalizeChannelPermissions({ template: 'publisher' }).manageSubscribers, false);
assert.throws(
  () => normalizeChannelPermissions({ overrides: { unknown: true } }),
  /permissions/
);

assert.ok(indexByName(Channel, 'channel_key_unique'));
assert.ok(indexByName(Channel, 'channel_conversation_unique'));
assert.ok(indexByName(ChannelAdministrator, 'channel_administrator_unique'));
assert.ok(indexByName(ChannelAdministrator, 'channel_active_owner_unique'));

const service = read('services/channelFoundationService.js');
const routes = read('routes/channelRoutes.js');
const server = read('server.js');
const indexes = read('createIndexes.js');
const environment = read('utils/envValidation.js');
const cleanup = read('utils/accountCleanup.js');

assert.match(service, /runChannelTransaction/);
assert.match(service, /type: 'channel'/);
assert.match(service, /role: 'subscriber'/);
assert.match(service, /subscriberCount: \{ \$lt: maxSubscribers\(\) \}/);
assert.match(service, /administratorCount: \{ \$lt: maxAdministrators\(\) \}/);
assert.match(service, /CHANNEL_ADMIN_VERSION_CONFLICT/);
assert.match(service, /permissionTemplate: 'custom'/);
assert.match(service, /blankConversationPermissions/);
assert.match(service, /\$lookup: \{\s*from: 'conversations'/);
assert.doesNotMatch(service, /members:\s*\[/);
assert.match(routes, /router\.post\('\/', protect/);
assert.match(routes, /router\.get\('\/mine', protect/);
assert.match(routes, /\/:channelKey\/subscribers/);
assert.match(routes, /\/:channelKey\/administrators/);
assert.match(server, /app\.use\('\/api\/channels', realtimeLimiter, channelRoutes\)/);
assert.match(indexes, /channel_active_owner_unique/);
assert.match(
  environment,
  /CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED requires CHAT_ORDERED_COMMANDS_ENABLED=true/
);
assert.match(
  environment,
  /CHAT_PHASE4_CHANNEL_FOUNDATION_ENABLED requires CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED=true/
);
assert.match(cleanup, /assertUserOwnsNoChannels/);
assert.match(cleanup, /removeUserFromChannels/);

console.log('channel foundation schema, normalized subscribers, ACL, routes, flags, indexes, and cleanup guards smoke ok');
