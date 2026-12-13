#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const service = fs.readFileSync(path.resolve(__dirname, '../services/orderedMessageCommandService.js'), 'utf8');
const controller = fs.readFileSync(path.resolve(__dirname, '../controllers/messageController.js'), 'utf8');
const routes = fs.readFileSync(path.resolve(__dirname, '../routes/messageRoutes.js'), 'utf8');

assert.match(routes, /post\('\/saved'.*sendSavedMessage/);
assert.match(routes, /get\('\/saved'.*getSavedMessages/);
assert.match(service, /ensureSavedConversation\(\{ userId: safeUserId, session \}\)/);
assert.match(service, /receiver: null, type: 'text'/);
assert.match(service, /audienceUserIds: \[safeUserId\]/);
assert.match(service, /clientMessageId: safeClientMessageId/);
assert.match(controller, /conversation: conversation\._id, sender: req\.user\._id, deletedBy:/);
assert.match(controller, /requireActiveConversationMember\(\{ conversationId: conversation\._id, userId: req\.user\._id \}\)/);
assert.match(controller, /isChatPhase2FeatureEnabled\('chatOrganization'\)/);

console.log('saved messages guards smoke ok');
