#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const controller = fs.readFileSync(path.resolve(__dirname, '../controllers/chatOrganizationController.js'), 'utf8');
const routes = fs.readFileSync(path.resolve(__dirname, '../routes/chatOrganizationRoutes.js'), 'utf8');
const preference = fs.readFileSync(path.resolve(__dirname, '../models/ChatConversationPreference.js'), 'utf8');
const folder = fs.readFileSync(path.resolve(__dirname, '../models/ChatFolder.js'), 'utf8');

assert.match(routes, /put\('\/conversations\/:conversationId'/);
assert.match(routes, /post\('\/folders'/);
assert.match(routes, /patch\('\/folders\/:key'/);
assert.match(routes, /delete\('\/folders\/:key'/);
assert.match(controller, /ConversationMember\.exists\(\{ conversation: req\.params\.conversationId, user: req\.user\._id, status: 'active' \}\)/);
assert.match(controller, /expectedVersion !== existing\.version/);
assert.match(controller, /set\.archived = req\.body\.archived/);
assert.match(controller, /set\.pinnedAt = req\.body\.pinned \? new Date\(\) : null/);
assert.match(controller, /ChatFolder\.countDocuments\(\{ owner: req\.user\._id, key: \{ \$in: folderKeys \} \}\)/);
assert.match(controller, /\$pull: \{ folderKeys: key \}/);
assert.match(preference, /user: 1, conversation: 1.*unique: true/);
assert.match(folder, /owner: 1, key: 1.*unique: true/);

console.log('chat organization guards smoke ok');
