#!/usr/bin/env node

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Message = require('../models/Message');
const { decodeCursor, buildDescendingCursorFilter, extractNextCursor } = require('../utils/cursorPagination');

const createdAt = new Date('2026-01-01T00:00:00.000Z');
const items = Array.from({ length: 3 }, () => ({ _id: new mongoose.Types.ObjectId(), createdAt }))
  .sort((left, right) => String(right._id).localeCompare(String(left._id)));
const page = extractNextCursor(items, 2);
assert.equal(page.pageItems.length, 2);
assert.equal(page.hasMore, true);
const decoded = decodeCursor(page.nextCursor);
assert.equal(decoded.createdAt.toISOString(), createdAt.toISOString());
assert.equal(decoded.id, String(page.pageItems[1]._id));
const filter = buildDescendingCursorFilter(decoded);
assert.equal(String(filter.$or[1]._id.$lt), decoded.id);
assert.equal(decodeCursor('not-a-valid-cursor'), null);

const indexes = Message.schema.indexes().map(([keys]) => keys);
assert.ok(indexes.some(keys => keys.sender === 1 && keys.receiver === 1 && keys.createdAt === -1 && keys._id === -1));
assert.ok(indexes.some(keys => keys.group === 1 && keys.createdAt === -1 && keys._id === -1));

const source = fs.readFileSync(path.join(__dirname, '..', 'controllers', 'messageController.js'), 'utf8');
const directStart = source.indexOf('const getMessagesCore =');
const directEnd = source.indexOf(
  'exports.getMessages = instrumentHistoryController(getMessagesCore);',
  directStart
);
const groupStart = source.indexOf('const getGroupMessagesCore =');
const groupEnd = source.indexOf(
  'exports.getGroupMessages = instrumentHistoryController(getGroupMessagesCore);',
  groupStart
);
const conversationStart = source.indexOf('exports.getConversations =');
const conversationSource = source.slice(conversationStart, directStart);
const directSource = source.slice(directStart, directEnd);
const groupSource = source.slice(groupStart, groupEnd);
assert.ok(directStart >= 0 && directEnd > directStart);
assert.ok(groupStart >= 0 && groupEnd > groupStart);
for (const endpointSource of [directSource, groupSource]) {
  assert.match(endpointSource, /decodeCursor\(req\.query\.cursor\)/);
  assert.match(endpointSource, /sort\(\{ createdAt: -1, _id: -1 \}\)/);
  assert.match(endpointSource, /limit\(limit \+ 1\)/);
  assert.match(endpointSource, /extractNextCursor\(messages, limit\)/);
  assert.match(endpointSource, /mode: 'cursor'/);
}
assert.match(conversationSource, /buildDescendingCursorFilter\([\s\S]*'lastMessage\.createdAt', 'lastMessage\._id'/);
assert.match(conversationSource, /'lastMessage\.createdAt': -1, 'lastMessage\._id': -1/);
assert.match(conversationSource, /\$limit: limit \+ 1/);
assert.match(conversationSource, /mode: 'cursor'/);
assert.match(conversationSource, /loadNormalizedUnreadCounts/);
assert.match(source, /exports\.getMessages = instrumentHistoryController\(getMessagesCore\)/);
assert.match(source, /exports\.getGroupMessages = instrumentHistoryController\(getGroupMessagesCore\)/);

console.log('message cursor pagination guards smoke ok');
