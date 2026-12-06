#!/usr/bin/env node

const assert = require('assert/strict');
const path = require('path');
const dotenv = require('dotenv');
const mongoose = require('mongoose');
const { assertMessageRetentionIndexes } = require('../utils/messageRetentionIndexes');

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

const hasIxScan = plan => JSON.stringify(plan).includes('"stage":"IXSCAN"');
const usesIndex = (plan, name) => JSON.stringify(plan).includes(`"indexName":"${name}"`);
const findUniqueKey = (indexes, key) => indexes.find(index => (
  index.unique && !index.sparse && !index.partialFilterExpression
  && JSON.stringify(index.key) === JSON.stringify(key)
));

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });
  const db = mongoose.connection.db;
  const messages = db.collection('messages');
  const indexes = await messages.indexes();
  assertMessageRetentionIndexes(indexes);
  console.log('application-managed message retention indexes ok (no TTL indexes)');
  const directIndex = indexes.find(index => JSON.stringify(index.key) === JSON.stringify({ sender: 1, receiver: 1, createdAt: -1, _id: -1 }));
  const groupIndex = indexes.find(index => JSON.stringify(index.key) === JSON.stringify({ group: 1, createdAt: -1, _id: -1 }));
  assert.ok(directIndex, 'Direct message timeline index is missing');
  assert.ok(groupIndex, 'Group message timeline index is missing');

  const first = await messages.findOne({}, { projection: { sender: 1, receiver: 1, group: 1 } });
  const sender = first?.sender || new mongoose.Types.ObjectId();
  const receiver = first?.receiver || new mongoose.Types.ObjectId();
  const group = first?.group || new mongoose.Types.ObjectId();
  const directExplain = await messages.find({ sender, receiver })
    .sort({ createdAt: -1, _id: -1 }).limit(10).explain('queryPlanner');
  const groupExplain = await messages.find({ group })
    .sort({ createdAt: -1, _id: -1 }).limit(10).explain('queryPlanner');
  assert.ok(hasIxScan(directExplain.queryPlanner.winningPlan), 'Direct timeline query did not select an index scan');
  assert.ok(hasIxScan(groupExplain.queryPlanner.winningPlan), 'Group timeline query did not select an index scan');
  console.log(`chat timeline indexes ok (${directIndex.name}, ${groupIndex.name})`);

  const counters = db.collection('chatsequencecounters');
  const syncEvents = db.collection('syncevents');
  const outbox = db.collection('chatoutboxevents');
  const devices = db.collection('devicesessions');
  const [counterIndexes, personalIndexes, deviceIndexes] = await Promise.all([counters.indexes(), syncEvents.indexes(), devices.indexes()]);
  assert.ok(findUniqueKey(counterIndexes, { key: 1 }), 'Global replay counter needs a unique key index');
  assert.ok(findUniqueKey(personalIndexes, { cursor: 1 }), 'Personal replay needs a globally unique cursor index');
  assert.ok(findUniqueKey(personalIndexes, { sourceOutboxEvent: 1, user: 1 }), 'Personal replay needs a unique source event/recipient index');
  const deviceIdentityIndex = findUniqueKey(deviceIndexes, { user: 1, deviceIdHash: 1 });
  assert.ok(deviceIdentityIndex && !deviceIdentityIndex.hidden, 'Chat device registration needs a usable, unique account/device index');

  const user = new mongoose.Types.ObjectId();
  const conversations = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  const [personalReplay, sharedReplay, deviceLookup] = await Promise.all([
    syncEvents.find({ user, cursor: { $gt: 0 } }).sort({ cursor: 1 }).limit(101)
      .maxTimeMS(5000).explain('queryPlanner'),
    outbox.find({
      audienceType: 'active_conversation_members',
      status: 'published',
      syncCursor: { $type: 'number', $gt: 0 },
      $or: conversations.map(conversation => ({ conversation, conversationSequence: { $gte: 1 } })),
    }).sort({ syncCursor: 1 }).limit(101).maxTimeMS(5000).explain('queryPlanner'),
    devices.find({ user, deviceIdHash: 'synthetic-chat-index-check', revokedAt: null })
      .limit(1).maxTimeMS(5000).explain('queryPlanner'),
  ]);
  assert.ok(
    usesIndex(personalReplay.queryPlanner.winningPlan, 'user_sync_cursor_unique'),
    'Personal replay query did not select the user/cursor index'
  );
  assert.ok(
    usesIndex(sharedReplay.queryPlanner.winningPlan, 'chat_outbox_shared_sync_idx'),
    'Shared replay query did not select the partial replay index'
  );
  console.log('chat replay uniqueness and query plans ok (personal and two-conversation shared replay)');
  assert.ok(usesIndex(deviceLookup.queryPlanner.winningPlan, deviceIdentityIndex.name), 'Chat device authorization did not select the account/device index');
  console.log('chat device identity uniqueness and active-device lookup query plan ok');
};

run()
  .catch(error => {
    console.error('[chat-timeline-indexes] Failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => mongoose.disconnect().catch(() => {}));
