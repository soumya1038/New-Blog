#!/usr/bin/env node

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { parseNonNegativeCursor } = require('../controllers/chatSyncController');
const { getAudienceUserIds } = require('../services/chatOutboxProcessor');
const { outboxStateFilters } = require('../utils/chatOutboxState');

assert.equal(parseNonNegativeCursor(undefined), 0);
assert.equal(parseNonNegativeCursor('0'), 0);
assert.equal(parseNonNegativeCursor('42'), 42);
assert.equal(parseNonNegativeCursor('-1'), null);
assert.equal(parseNonNegativeCursor('1.5'), null);
assert.equal(parseNonNegativeCursor('unsafe'), null);

assert.deepEqual(
  getAudienceUserIds({ payload: { senderId: 'a', receiverIds: ['b', 'a'], memberIds: ['c'] } }),
  ['a', 'b', 'c']
);

const processorSource = fs.readFileSync(path.join(__dirname, '..', 'services', 'chatOutboxProcessor.js'), 'utf8');
const controllerSource = fs.readFileSync(path.join(__dirname, '..', 'controllers', 'chatSyncController.js'), 'utf8');
const visibilitySource = fs.readFileSync(path.join(__dirname, '..', 'services', 'chatTopicVisibilityService.js'), 'utf8');
const serverSource = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

assert.match(processorSource, /status: 'processing'/);
assert.match(processorSource, /outboxStateFilters\(now\)\.ready/);
assert.deepEqual(outboxStateFilters().expiredFinalClaim.$or[0], { lockedAt: null });
assert.ok(outboxStateFilters().expiredFinalClaim.$or[1].lockedAt.$lte instanceof Date);
assert.match(processorSource, /sourceOutboxEvent: event\._id/);
assert.match(processorSource, /chat:sync:available/);
assert.match(processorSource, /2 \*\* Math\.min\(event\.attempts, 8\)/);
assert.match(controllerSource, /user: req\.user\._id/);
assert.match(controllerSource, /cursor: \{ \$gt: cursor \}/);
assert.match(controllerSource, /loadVisibleReplayPage/);
assert.match(visibilitySource, /\$match: \{ \$or: accepted \}[\s\S]*\$limit: limit \+ 1/);
assert.match(controllerSource, /registerChatDevice/);
assert.match(controllerSource, /acknowledgeSyncCursor/);
assert.match(controllerSource, /trackSyncCatchupPage/);
assert.match(controllerSource, /completeSyncCatchup/);
assert.match(controllerSource, /updateConversationReadCursor/);
assert.match(controllerSource, /\$max: \{ deliveredSequence: sequence, readSequence: sequence \}/);
assert.match(serverSource, /app\.use\('\/api\/chat-sync'/);
assert.match(serverSource, /startChatOutboxProcessor\(io\)/);

console.log('chat sync and outbox guards smoke ok');
