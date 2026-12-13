#!/usr/bin/env node
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const command = fs.readFileSync(path.resolve(__dirname, '../services/orderedMessageCommandService.js'), 'utf8');
const access = fs.readFileSync(path.resolve(__dirname, '../routes/fileRoutes.js'), 'utf8');
const cleanup = fs.readFileSync(path.resolve(__dirname, '../jobs/cleanupExpiredMessages.js'), 'utf8');
const controller = fs.readFileSync(path.resolve(__dirname, '../controllers/messageController.js'), 'utf8');
assert.match(command, /viewOnce && assetIds\.length !== 1/);
assert.match(command, /\['image', 'video', 'video_note'\]\.includes\(messageType\)/);
assert.match(command, /allowDownload: viewOnce \? false : Boolean\(allowDownload\)/);
assert.match(access, /ChatMediaViewReceipt\.create\(\{ message: activeMessage\._id, viewer: req\.user\._id/);
assert.match(access, /if \(error\.code === 11000\) return res\.status\(404\)/);
assert.match(access, /Math\.min\(30, messageMediaUrlTtlSeconds\)/);
assert.match(access, /activeMessage\.allowDownload !== false[\s\S]+!activeMessage\.viewOnce[\s\S]+!contentProtectionEnabled/);
assert.match(access, /attachment: asset\.kind === 'document' && downloadAllowed/);
assert.match(access, /getMediaGrant\(\{ expiresAt: activeMessage\.expiresAt, maxSeconds: accessTtl \}\)/);
assert.match(controller, /hydrateViewOnceStates/);
assert.match(cleanup, /ChatMediaViewReceipt\.deleteMany\(\{ message: claimed\._id \}\)/);
console.log('chat ephemeral media guards smoke ok');
