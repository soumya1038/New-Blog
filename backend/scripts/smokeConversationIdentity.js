#!/usr/bin/env node

const assert = require('assert/strict');
const mongoose = require('mongoose');
const {
  buildDirectConversationKey,
  buildSavedConversationKey,
  normalizeObjectId,
} = require('../utils/conversationIdentity');

const userA = new mongoose.Types.ObjectId();
const userB = new mongoose.Types.ObjectId();

const keyAB = buildDirectConversationKey(userA, userB);
const keyBA = buildDirectConversationKey(userB, userA);
assert.equal(keyAB, keyBA);
assert.match(keyAB, /^direct:v1:[a-f0-9]{64}$/);
assert.equal(keyAB.includes(String(userA)), false);
assert.match(buildSavedConversationKey(userA), /^saved:v1:[a-f0-9]{64}$/);
assert.equal(normalizeObjectId(userA), String(userA));

assert.throws(() => buildDirectConversationKey(userA, userA), /two different users/);
assert.throws(() => buildDirectConversationKey('invalid', userB), /Invalid direct participant/);
assert.throws(() => buildSavedConversationKey('invalid'), /Invalid saved-message owner/);

console.log('conversation identity smoke ok');
