#!/usr/bin/env node

const assert = require('assert/strict');
const crypto = require('crypto');
const path = require('path');
const dotenv = require('dotenv');
const mongoose = require('mongoose');

const User = require('../models/User');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const Message = require('../models/Message');
const MessageRevision = require('../models/MessageRevision');
const MessageReaction = require('../models/MessageReaction');
const ConversationPin = require('../models/ConversationPin');
const ReadCursor = require('../models/ReadCursor');
const DeviceSession = require('../models/DeviceSession');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const SyncEvent = require('../models/SyncEvent');
const ChatSequenceCounter = require('../models/ChatSequenceCounter');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const ChatMediaViewReceipt = require('../models/ChatMediaViewReceipt');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatDraft = require('../models/ChatDraft');
const ScheduledChatMessage = require('../models/ScheduledChatMessage');
const ChatConversationPreference = require('../models/ChatConversationPreference');
const ChatFolder = require('../models/ChatFolder');
const ChatPushDelivery = require('../models/ChatPushDelivery');

const runId = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
const scope = { userIds: [], conversationId: null };
const elapsedMs = startedAt => Number(
  process.hrtime.bigint() - startedAt
) / 1e6;

const collections = () => [
  { name: 'users', filter: { _id: { $in: scope.userIds } } },
  { name: 'conversations', filter: { _id: scope.conversationId } },
  { name: 'conversationmembers', filter: { conversation: scope.conversationId } },
  { name: 'messages', filter: { conversation: scope.conversationId } },
  { name: 'messagerevisions', filter: { conversation: scope.conversationId } },
  { name: 'messagereactions', filter: { conversation: scope.conversationId } },
  { name: 'conversationpins', filter: { conversation: scope.conversationId } },
  { name: 'readcursors', filter: { conversation: scope.conversationId } },
  { name: 'devicesessions', filter: { user: { $in: scope.userIds } } },
  { name: 'chatoutboxevents', filter: { conversation: scope.conversationId } },
  { name: 'syncevents', filter: { conversation: scope.conversationId } },
  { name: 'chatmediaassets', filter: { conversation: scope.conversationId } },
  { name: 'chatmediaviewreceipts', filter: { viewer: { $in: scope.userIds } } },
  { name: 'chatmessagesearchindexes', filter: { conversation: scope.conversationId } },
  { name: 'chatdrafts', filter: { conversation: scope.conversationId } },
  { name: 'scheduledchatmessages', filter: { conversation: scope.conversationId } },
  { name: 'chatconversationpreferences', filter: { conversation: scope.conversationId } },
  { name: 'chatfolders', filter: { owner: { $in: scope.userIds } } },
  { name: 'chatpushdeliveries', filter: { user: { $in: scope.userIds } } },
];

const digest = documents => {
  const hash = crypto.createHash('sha256');
  for (const document of [...documents].sort((left, right) => String(left._id).localeCompare(String(right._id)))) {
    hash.update(mongoose.mongo.BSON.serialize(document));
  }
  return hash.digest('hex');
};

const snapshotScope = async () => {
  const snapshot = new Map();
  for (const entry of collections()) {
    snapshot.set(entry.name, await mongoose.connection.db.collection(entry.name)
      .find(entry.filter, { promoteValues: false, maxTimeMS: 5000 }).toArray());
  }
  return snapshot;
};

const deleteScope = async () => {
  for (const entry of [...collections()].reverse()) {
    await mongoose.connection.db.collection(entry.name).deleteMany(entry.filter);
  }
};

const restoreSnapshot = async snapshot => {
  for (const entry of collections()) {
    const documents = snapshot.get(entry.name) || [];
    if (documents.length) await mongoose.connection.db.collection(entry.name).insertMany(documents, { ordered: true });
  }
};

const assertRelationships = async () => {
  const [members, messages, revisions, reactions, pins, cursors, devices, outbox, sync, media, views, search, drafts, scheduled, preferences, folders, push] = await Promise.all([
    ConversationMember.countDocuments({ conversation: scope.conversationId }),
    Message.countDocuments({ conversation: scope.conversationId }),
    MessageRevision.countDocuments({ conversation: scope.conversationId }),
    MessageReaction.countDocuments({ conversation: scope.conversationId }),
    ConversationPin.countDocuments({ conversation: scope.conversationId }),
    ReadCursor.countDocuments({ conversation: scope.conversationId }),
    DeviceSession.countDocuments({ user: { $in: scope.userIds } }),
    ChatOutboxEvent.countDocuments({ conversation: scope.conversationId }),
    SyncEvent.countDocuments({ conversation: scope.conversationId }),
    ChatMediaAsset.countDocuments({ conversation: scope.conversationId }),
    ChatMediaViewReceipt.countDocuments({ viewer: { $in: scope.userIds } }),
    ChatMessageSearchIndex.countDocuments({ conversation: scope.conversationId }),
    ChatDraft.countDocuments({ conversation: scope.conversationId }),
    ScheduledChatMessage.countDocuments({ conversation: scope.conversationId }),
    ChatConversationPreference.countDocuments({ conversation: scope.conversationId }),
    ChatFolder.countDocuments({ owner: { $in: scope.userIds } }),
    ChatPushDelivery.countDocuments({ user: { $in: scope.userIds } }),
  ]);
  assert.deepEqual({ members, messages, revisions, reactions, pins, cursors, devices, outbox, sync, media, views, search, drafts, scheduled, preferences, folders, push }, {
    members: 2, messages: 2, revisions: 1, reactions: 1, pins: 1, cursors: 2, devices: 2, outbox: 1, sync: 2,
    media: 1, views: 1, search: 1, drafts: 1, scheduled: 1, preferences: 1, folders: 1, push: 1,
  });
};

const seed = async () => {
  const { encrypt } = require('../utils/encryption');
  scope.userIds = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  scope.conversationId = new mongoose.Types.ObjectId();
  const users = await User.create([
    { _id: scope.userIds[0], username: `qa_restore_${runId}_a`, password: `Strong-${runId}-Password!A1` },
    { _id: scope.userIds[1], username: `qa_restore_${runId}_b`, password: `Strong-${runId}-Password!B2` },
  ]);
  const conversation = await Conversation.create({
    _id: scope.conversationId, type: 'direct', createdBy: users[0]._id, directKey: `qa-restore:${runId}`, lastSequence: 2,
  });
  await ConversationMember.create([
    { conversation: conversation._id, user: users[0]._id, role: 'owner' },
    { conversation: conversation._id, user: users[1]._id },
  ]);
  const message = await Message.create({
    conversation: conversation._id, sequence: 1, clientMessageId: `restore:${runId}:1`,
    sender: users[0]._id, receiver: users[1]._id, type: 'text', content: encrypt('Current encrypted value'), encrypted: true,
  });
  const mediaMessage = await Message.create({
    conversation: conversation._id, sequence: 2, clientMessageId: `restore:${runId}:2`,
    sender: users[1]._id, receiver: users[0]._id, type: 'file',
    fileUrl: `https://media.invalid/qa-restore/${runId}`,
    fileName: 'restore-evidence.pdf', fileSize: 2048, mimeType: 'application/pdf',
    cloudinaryPublicId: `qa-restore/${runId}`, cloudinaryResourceType: 'raw',
    cloudinaryDeliveryType: 'authenticated', cloudinaryFormat: 'pdf', encrypted: true,
  });
  await Promise.all([
    MessageRevision.create({
      conversation: conversation._id, message: message._id, version: 1, editedBy: users[0]._id,
      previousContent: encrypt('Previous encrypted value'), previousEncrypted: true,
    }),
    MessageReaction.create({ conversation: conversation._id, message: message._id, user: users[1]._id, emoji: '👍' }),
    ConversationPin.create({ conversation: conversation._id, message: message._id, pinnedBy: users[0]._id }),
    ReadCursor.create({ conversation: conversation._id, user: users[0]._id, deliveredSequence: 2, readSequence: 2 }),
    ReadCursor.create({ conversation: conversation._id, user: users[1]._id, deliveredSequence: 2, readSequence: 1 }),
    DeviceSession.create({ user: users[0]._id, deviceIdHash: `sha256:${runId}:a`, platform: 'web', syncCursor: 0 }),
    DeviceSession.create({ user: users[1]._id, deviceIdHash: `sha256:${runId}:b`, platform: 'android', syncCursor: 0 }),
    ChatMessageSearchIndex.create({ conversation: conversation._id, message: message._id, sender: users[0]._id, sequence: 1, tokenHashes: [`restore-${runId}`], messageCreatedAt: message.createdAt }),
    ChatDraft.create({ owner: users[0]._id, conversation: conversation._id, encryptedContent: encrypt('Restored draft') }),
    ScheduledChatMessage.create({ sender: users[0]._id, receiver: users[1]._id, conversation: conversation._id, encryptedContent: encrypt('Restored schedule'), clientMessageId: `restore-scheduled-${runId}`, scheduledAt: new Date(Date.now() + 86400000) }),
    ChatConversationPreference.create({ user: users[0]._id, conversation: conversation._id, archived: true, folderKeys: ['restore'] }),
    ChatFolder.create({ owner: users[0]._id, key: 'restore', title: 'Restore drill', position: 0 }),
  ]);
  const mediaAsset = await ChatMediaAsset.create({
    owner: users[1]._id, conversation: conversation._id, kind: 'document', status: 'ready', storageProvider: 'cloudinary',
    storageKey: `qa-restore/${runId}`, providerMetadata: { resourceType: 'raw', deliveryType: 'authenticated', format: 'pdf' },
    mimeType: 'application/pdf', originalName: 'restore-evidence.pdf', byteSize: 2048, checksumSha256: crypto.createHash('sha256').update(runId).digest('hex'),
    scan: { verdict: 'clean', scannedAt: new Date(), engine: 'restore-drill' }, readyAt: new Date(), message: mediaMessage._id, linkedAt: new Date(),
  });
  await Message.updateOne({ _id: mediaMessage._id }, { $set: { mediaAsset: mediaAsset._id } });
  await ChatMediaViewReceipt.create({ message: mediaMessage._id, viewer: users[0]._id, consumedAt: new Date() });
  const outbox = await ChatOutboxEvent.create({
    eventId: `restore-${runId}`, aggregateType: 'message', aggregateId: message._id,
    conversation: conversation._id, eventType: 'message.created', payload: { messageId: message._id },
    status: 'published', attempts: 1, publishedAt: new Date(),
  });
  const pushDevice = await DeviceSession.findOne({ user: users[1]._id });
  await ChatPushDelivery.create({ sourceOutboxEvent: outbox._id, device: pushDevice._id, user: users[1]._id, provider: 'fcm', payload: { title: 'New message', body: 'Open Lekhon to view it', conversationId: conversation._id }, status: 'sent', sentAt: new Date() });
  const firstCursor = await ChatSequenceCounter.findOneAndUpdate(
    { key: 'account-sync-global' }, { $inc: { value: 2 }, $setOnInsert: { key: 'account-sync-global' } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
  await SyncEvent.create([
    { sourceOutboxEvent: outbox._id, cursor: firstCursor.value - 1, user: users[0]._id, conversation: conversation._id, eventType: 'message.created', entityId: message._id },
    { sourceOutboxEvent: outbox._id, cursor: firstCursor.value, user: users[1]._id, conversation: conversation._id, eventType: 'message.created', entityId: message._id },
  ]);
};

const run = async () => {
  if (process.env.NODE_ENV === 'production') throw new Error('Synthetic backup/restore drill is disabled in production');
  if (!process.argv.includes('--confirm-isolated')) throw new Error('Confirm the disposable synthetic restore target with --confirm-isolated');
  if (!process.env.CHAT_RESTORE_DRILL_MONGODB_URI) throw new Error('CHAT_RESTORE_DRILL_MONGODB_URI must identify the isolated fixture database');
  const drillStartedAt = process.hrtime.bigint();
  try {
    await mongoose.connect(process.env.CHAT_RESTORE_DRILL_MONGODB_URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 });
  } catch {
    throw new Error('Unable to connect to the isolated synthetic restore target');
  }
  await seed();
  await assertRelationships();
  const snapshotStartedAt = process.hrtime.bigint();
  const before = await snapshotScope();
  const snapshotElapsedMs = elapsedMs(snapshotStartedAt);
  const documentCount = [...before.values()].reduce(
    (sum, documents) => sum + documents.length,
    0
  );
  const destructiveGapStartedAt = process.hrtime.bigint();
  await deleteScope();
  const empty = await snapshotScope();
  for (const [name, documents] of empty) assert.equal(documents.length, 0, `${name} was not removed during restore drill`);
  const restoreStartedAt = process.hrtime.bigint();
  await restoreSnapshot(before);
  const restoreElapsedMs = elapsedMs(restoreStartedAt);
  const verificationStartedAt = process.hrtime.bigint();
  await assertRelationships();
  const after = await snapshotScope();
  for (const [name, documents] of before) {
    assert.equal(digest(after.get(name) || []), digest(documents), `${name} did not restore matching typed BSON values`);
  }
  const verificationElapsedMs = elapsedMs(verificationStartedAt);
  console.log(JSON.stringify({
    result: 'chat synthetic scoped restore drill ok',
    collections: before.size,
    documents: documentCount,
    snapshot_elapsed_ms: Number(snapshotElapsedMs.toFixed(2)),
    restore_elapsed_ms: Number(restoreElapsedMs.toFixed(2)),
    verification_elapsed_ms: Number(verificationElapsedMs.toFixed(2)),
    destructive_gap_elapsed_ms: Number(
      elapsedMs(destructiveGapStartedAt).toFixed(2)
    ),
    total_elapsed_ms: Number(elapsedMs(drillStartedAt).toFixed(2)),
    bson_type_preserving_digest_verified: true,
    relationship_counts_verified: true,
    provider_backup_restore: false,
    external_media_bytes_verified: false,
    production_rpo_evidence: false,
    production_rto_evidence: false,
  }));
};

if (require.main === module) {
  dotenv.config({ path: path.resolve(__dirname, '..', '.env') });
  run()
    .catch(error => {
      console.error('[chat-backup-restore] Failed:', error.message);
      process.exitCode = 1;
    })
    .finally(async () => {
      if (scope.conversationId) await deleteScope().catch(error => {
        console.error('[chat-backup-restore] Scoped cleanup failed');
        process.exitCode = 1;
      });
      await mongoose.disconnect().catch(() => { process.exitCode = 1; });
    });
}

module.exports = { digest };
