#!/usr/bin/env node
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED = 'true';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationAttention = require('../models/ConversationAttention');
const ConversationPin = require('../models/ConversationPin');
const Message = require('../models/Message');
const {
  GROUP_ADMIN_ACTION_TYPES,
  GROUP_SERVICE_EVENT_TYPES,
} = require('../utils/groupAuditTypes');

const objectId = () => new mongoose.Types.ObjectId();
const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);

async function main() {
  const attention = new ConversationAttention({
    conversation: objectId(),
    message: objectId(),
    user: objectId(),
    kind: 'mention',
    sequence: 12,
  });
  await attention.validate();
  assert.ok(indexByName(
    ConversationAttention,
    'conversation_attention_message_user_kind_unique'
  ));
  assert.ok(indexByName(
    ConversationAttention,
    'conversation_attention_unread_counter_idx'
  ));
  assert.ok(indexByName(ConversationPin, 'conversation_pin_shared_message_unique'));
  assert.ok(indexByName(Message, 'message_group_shared_media_idx'));
  assert.equal(Conversation.schema.path('groupPinsVersion').options.default, 0);
  assert.equal(Conversation.schema.path('groupPinsCount').options.default, 0);
  assert.equal(Message.schema.path('mentionedUsers').options.validate.validator([
    objectId(),
    objectId(),
  ]), true);
  assert.ok(GROUP_ADMIN_ACTION_TYPES.includes('message_pinned'));
  assert.ok(GROUP_SERVICE_EVENT_TYPES.includes('message_unpinned'));

  const service = fs.readFileSync(
    path.resolve(__dirname, '..', 'services', 'groupExperienceService.js'),
    'utf8'
  );
  const routes = fs.readFileSync(
    path.resolve(__dirname, '..', 'routes', 'groupExperienceRoutes.js'),
    'utf8'
  );
  const commands = fs.readFileSync(
    path.resolve(__dirname, '..', 'services', 'orderedMessageCommandService.js'),
    'utf8'
  );
  const socket = fs.readFileSync(
    path.resolve(__dirname, '..', 'socket', 'chatSocket.js'),
    'utf8'
  );
  const server = fs.readFileSync(
    path.resolve(__dirname, '..', 'server.js'),
    'utf8'
  );
  const flags = fs.readFileSync(
    path.resolve(__dirname, '..', 'utils', 'chatFeatureFlags.js'),
    'utf8'
  );
  const environment = fs.readFileSync(
    path.resolve(__dirname, '..', 'utils', 'envValidation.js'),
    'utf8'
  );

  assert.match(flags, /groupExperience: 'CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED'/);
  assert.match(
    environment,
    /CHAT_PHASE3_GROUP_EXPERIENCE_ENABLED requires CHAT_PHASE3_GROUP_PERMISSIONS_ENABLED=true/
  );
  assert.match(service, /prepareGroupAttention/);
  assert.match(service, /Every mentioned account must be an active group member/);
  assert.match(service, /ConversationAttention\.countDocuments/);
  assert.match(service, /historyStartSequence/);
  assert.match(service, /viewOnce: \{ \$ne: true \}/);
  assert.match(service, /permission: 'pinMessages'/);
  assert.match(service, /groupPinsVersion: expectedVersion/);
  assert.match(service, /tombstoneGroupMessageForEveryone/);
  assert.match(service, /ConversationAttention\.deleteMany/);
  assert.match(service, /PIN_COUNTER_DIVERGENCE/);
  assert.match(service, /contentProtected: actor\.conversation\.contentProtectionEnabled === true/);
  assert.match(routes, /attention-counts', protect/);
  assert.match(routes, /members\/search', protect/);
  assert.match(routes, /shared-media', protect/);
  assert.match(routes, /pins\/:messageId', protect/);
  assert.match(commands, /writeGroupAttentionRecords/);
  assert.match(commands, /mentionedUsers: attention\.mentionUserIds/);
  assert.match(socket, /'group:presence:start'/);
  assert.match(socket, /'group:presence:stop'/);
  assert.match(socket, /expiresInMs: 10000/);
  assert.match(socket, /socket\.groupPresenceStates\.clear\(\)/);
  assert.doesNotMatch(socket, /GroupPresence\.create|groupPresence\.save/);
  assert.match(
    server,
    /app\.use\('\/api\/groups', realtimeLimiter, groupExperienceRoutes\)/
  );

  console.log('group presence, attention, member search, media, and pins guards smoke ok');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
