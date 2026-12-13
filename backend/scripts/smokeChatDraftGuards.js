#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const controller = fs.readFileSync(path.resolve(__dirname, '../controllers/messageController.js'), 'utf8');
const routes = fs.readFileSync(path.resolve(__dirname, '../routes/messageRoutes.js'), 'utf8');
const model = fs.readFileSync(path.resolve(__dirname, '../models/ChatDraft.js'), 'utf8');

assert.match(routes, /drafts\/direct\/:receiverId.*getDirectDraft/);
assert.match(routes, /drafts\/direct\/:receiverId.*putDirectDraft/);
assert.match(controller, /isChatPhase2FeatureEnabled\('chatOrganization'\)/);
assert.match(controller, /encryptedContent: encrypt\(content\)/);
assert.match(controller, /Draft changed on another device/);
assert.match(controller, /deleteOne\(\{ owner: req\.user\._id, conversation: conversation\._id, version: existing\.version/);
assert.match(controller, /content\.length > CHAT_DRAFT_MAX_LENGTH/);
assert.match(model, /owner: 1, conversation: 1.*unique: true/);
assert.match(model, /encryptedContent:.*select: false/);

console.log('chat draft guards smoke ok');
