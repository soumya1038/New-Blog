#!/usr/bin/env node
process.env.CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED = 'true';
process.env.CHAT_PHASE3_GROUP_SCALE_ENABLED = 'true';
process.env.CHAT_ORDERED_COMMANDS_ENABLED = 'true';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const ConversationMember = require('../models/ConversationMember');

const indexByName = (model, name) => model.schema.indexes()
  .find(([, options]) => options?.name === name);
assert.ok(indexByName(
  ConversationMember,
  'conversation_member_realtime_fanout_idx'
));
assert.ok(indexByName(ChatOutboxEvent, 'chat_outbox_shared_sync_idx'));

const read = relativePath => fs.readFileSync(
  path.resolve(__dirname, '..', relativePath),
  'utf8'
);
const flags = read('utils/chatFeatureFlags.js');
const environment = read('utils/envValidation.js');
const fanout = read('services/groupRealtimeFanoutService.js');
const topicVisibility = read('services/chatTopicVisibilityService.js');
const socket = read('socket/chatSocket.js');
const commands = read('services/orderedMessageCommandService.js');
const commandGate = read('services/groupCommandGateService.js');
const outbox = read('services/chatOutboxProcessor.js');
const sync = read('controllers/chatSyncController.js');
const topics = read('services/groupTopicService.js');
const indexes = read('createIndexes.js');
const retention = read('jobs/cleanupExpiredMessages.js');
const accountCleanup = read('utils/accountCleanup.js');

assert.match(flags, /groupScale: 'CHAT_PHASE3_GROUP_SCALE_ENABLED'/);
assert.match(
  environment,
  /CHAT_PHASE3_GROUP_SCALE_ENABLED requires CHAT_PHASE3_NORMALIZED_GROUPS_ENABLED=true/
);
assert.match(fanout, /CHAT_GROUP_FANOUT_BATCH_SIZE/);
assert.match(fanout, /_id: \{ \$gt: lastId \}/);
assert.match(fanout, /\.sort\(\{ _id: 1 \}\)/);
assert.match(fanout, /\.limit\(batchSize\)/);
assert.match(fanout, /io\.to\(rooms\)/);
assert.match(fanout, /operator\.except\(String\(excludeSocketId\)\)/);
assert.match(topicVisibility, /historyStartSequence: \{ \$lte: sequence \}/);
assert.match(fanout, /historyAudience\(safeSequence\)/);
assert.doesNotMatch(fanout, /Group\.find|Group\.findById|unreadCount/);
assert.match(socket, /isChatPhase3FeatureEnabled\('groupScale'\)/);
assert.match(socket, /broadcastToActiveConversationMembers/);
assert.match(socket, /if \(!idempotentReplay\)/);
assert.match(socket, /excludeSocketId: socket\.id/);
assert.match(commands, /audienceType: 'active_conversation_members'/);
assert.match(commands, /resolveGroupOutboxAudience/);
assert.ok((commands.match(/runGroupCommandGate/g) || []).length >= 4);
assert.match(commandGate, /const localTails = new Map\(\)/);
assert.match(commandGate, /new IORedis\(process\.env\.REDIS_URL/);
assert.match(commandGate, /redis\.set\(key, token, 'PX', ttlMs, 'NX'\)/);
assert.match(commandGate, /GROUP_COMMAND_REDIS_REQUIRED/);
assert.match(commandGate, /redis\.eval\(extendScript/);
assert.match(commandGate, /redis\.eval\(releaseScript/);
assert.match(outbox, /publishSharedConversationEvent/);
assert.match(outbox, /markPublished\(event, session, \{ syncCursor: nextCursor \}\)/);
assert.match(outbox, /broadcastToActiveConversationMembers/);
assert.match(sync, /loadVisibleReplayPage\(\{ \.\.\.pageOptions, model: ChatOutboxEvent/);
assert.match(sync, /sharedVisibilityClauses/);
assert.match(topics, /encodeTopicCursor/);
assert.match(topics, /decodeTopicCursor/);
assert.match(topics, /\.limit\(safeLimit \+ 1\)/);
assert.match(topics, /nextCursor/);
assert.match(indexes, /conversation_member_realtime_fanout_idx/);
assert.match(indexes, /conversation_topic_activity_idx/);
assert.match(retention, /session\.withTransaction/);
assert.match(retention, /Topic counters diverged during message retention cleanup/);
assert.match(accountCleanup, /ConversationTopicDraft\.deleteMany\(\{ owner: userId \}\)/);
assert.match(accountCleanup, /ConversationTopicPreference\.deleteMany\(\{ user: userId \}\)/);

console.log('group scale pagination, ordered command gate, bounded fan-out, and cleanup guards smoke ok');
