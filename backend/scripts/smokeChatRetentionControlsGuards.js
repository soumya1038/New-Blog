#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const controller = fs.readFileSync(path.resolve(__dirname, '../controllers/chatRetentionController.js'), 'utf8');
const conversation = fs.readFileSync(path.resolve(__dirname, '../models/Conversation.js'), 'utf8');
const routes = fs.readFileSync(path.resolve(__dirname, '../routes/chatRetentionRoutes.js'), 'utf8');
assert.match(controller, /isChatPhase2FeatureEnabled\('retentionControls'\)/);
assert.match(controller, /ConversationMember\.exists\(\{ conversation: req\.params\.conversationId, user: req\.user\._id, status: 'active' \}\)/);
assert.match(controller, /appliesTo: 'new_messages_only'/);
assert.match(controller, /allowedSeconds = new Set\(\[86400, 604800, 2592000, 7776000, 31536000\]\)/);
assert.match(controller, /'retention\.version': expectedVersion/);
assert.match(controller, /conversation\.retention_changed/);
assert.doesNotMatch(controller, /updateMany\([\s\S]*expiresAt/);
assert.match(conversation, /updatedBy:[\s\S]*ref: 'User'/);
assert.match(routes, /router\.put\('\/:conversationId', protect, trackActivity, putRetention\)/);
console.log('chat retention controls guards smoke ok');
