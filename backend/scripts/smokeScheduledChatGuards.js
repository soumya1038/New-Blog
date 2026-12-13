#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const dispatcher = fs.readFileSync(path.resolve(__dirname, '../jobs/scheduledChatDispatcher.js'), 'utf8');
const controller = fs.readFileSync(path.resolve(__dirname, '../controllers/messageController.js'), 'utf8');
const service = fs.readFileSync(path.resolve(__dirname, '../services/orderedMessageCommandService.js'), 'utf8');
const routes = fs.readFileSync(path.resolve(__dirname, '../routes/messageRoutes.js'), 'utf8');

assert.match(routes, /post\('\/scheduled'.*createScheduledMessage/);
assert.match(routes, /delete\('\/scheduled\/:id'.*cancelScheduledMessage/);
assert.match(controller, /scheduledAt\.getTime\(\) < now \+ CHAT_SCHEDULE_MIN_LEAD_MS/);
assert.match(controller, /encryptedContent: encrypt\(contentValidation\.value\)/);
assert.match(controller, /status: \{ \$in: \['pending', 'failed'\] \}/);
assert.match(dispatcher, /status: 'processing', lockedAt: now/);
assert.match(dispatcher, /status: 'processing', lockedAt: \{ \$lte:/);
assert.match(dispatcher, /clientMessageId: scheduled\.clientMessageId/);
assert.match(dispatcher, /sourceMessage: result\.message\._id/);
assert.match(dispatcher, /silent: scheduled\.silent/);
assert.match(service, /silent: Boolean\(silent\)/);

console.log('scheduled chat guards smoke ok');
