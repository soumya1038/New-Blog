#!/usr/bin/env node

const assert = require('assert/strict');
const mongoose = require('mongoose');

const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ReadCursor = require('../models/ReadCursor');
const DeviceSession = require('../models/DeviceSession');
const ChatOutboxEvent = require('../models/ChatOutboxEvent');
const SyncEvent = require('../models/SyncEvent');
const Message = require('../models/Message');
const MessageRevision = require('../models/MessageRevision');
const MessageReaction = require('../models/MessageReaction');
const ConversationPin = require('../models/ConversationPin');
const ChatMediaAsset = require('../models/ChatMediaAsset');
const MessagePollVote = require('../models/MessagePollVote');
const ChatDraft = require('../models/ChatDraft');
const ScheduledChatMessage = require('../models/ScheduledChatMessage');
const ChatConversationPreference = require('../models/ChatConversationPreference');
const ChatFolder = require('../models/ChatFolder');
const ChatMessageSearchIndex = require('../models/ChatMessageSearchIndex');
const ChatMediaViewReceipt = require('../models/ChatMediaViewReceipt');
const ChatPushDelivery = require('../models/ChatPushDelivery');

const objectId = () => new mongoose.Types.ObjectId();
const indexByName = (model, name) => model.schema.indexes().find(([, options]) => options?.name === name);

const directConversation = new Conversation({
  type: 'direct',
  createdBy: objectId(),
  directKey: 'account-a:account-b',
});
assert.equal(directConversation.validateSync(), undefined);
assert.equal(directConversation.lastSequence, 0);
assert.equal(directConversation.retention.mode, 'inherit');
assert.ok(indexByName(Conversation, 'conversation_direct_key_unique'));
assert.ok(indexByName(Conversation, 'conversation_legacy_group_unique'));

const member = new ConversationMember({
  conversation: objectId(),
  user: objectId(),
});
assert.equal(member.validateSync(), undefined);
assert.equal(member.status, 'active');
assert.equal(member.permissions.sendMessages, true);
assert.ok(indexByName(ConversationMember, 'conversation_member_unique'));

const cursor = new ReadCursor({
  conversation: objectId(),
  user: objectId(),
});
assert.equal(cursor.validateSync(), undefined);
assert.equal(cursor.readSequence, 0);
assert.ok(indexByName(ReadCursor, 'read_cursor_unique'));

const device = new DeviceSession({
  user: objectId(),
  deviceIdHash: 'sha256:example',
  platform: 'android',
});
assert.equal(device.validateSync(), undefined);
assert.equal(device.syncCursor, 0);
assert.equal(DeviceSession.schema.path('deviceIdHash').options.select, false);
assert.equal(DeviceSession.schema.path('pushTokenEncrypted').options.select, false);
assert.ok(indexByName(DeviceSession, 'device_session_unique'));

const outbox = new ChatOutboxEvent({
  eventId: 'event-1',
  aggregateType: 'message',
  aggregateId: objectId(),
  eventType: 'message.created',
  payload: { messageId: 'example' },
});
assert.equal(outbox.validateSync(), undefined);
assert.equal(outbox.status, 'pending');
assert.equal(ChatOutboxEvent.schema.path('payload').options.select, false);

const syncEvent = new SyncEvent({
  sourceOutboxEvent: objectId(),
  cursor: 1,
  user: objectId(),
  eventType: 'conversation.updated',
});
assert.equal(syncEvent.validateSync(), undefined);
assert.ok(indexByName(SyncEvent, 'user_sync_cursor_unique'));
assert.ok(indexByName(SyncEvent, 'sync_event_expiry'));

const legacyMessage = new Message({
  sender: objectId(),
  receiver: objectId(),
  type: 'text',
  content: 'Legacy compatibility remains valid',
});
assert.equal(legacyMessage.validateSync(), undefined);
assert.equal(legacyMessage.conversation, null);
assert.equal(legacyMessage.sequence, null);
assert.equal(legacyMessage.version, 0);
assert.equal(legacyMessage.editedAt, null);
assert.equal(legacyMessage.forwardedFrom, null);
assert.equal(legacyMessage.forwardChainDepth, 0);
assert.equal(legacyMessage.quotedSelection.text, null);
assert.ok(indexByName(Message, 'message_conversation_sequence_unique'));
assert.ok(indexByName(Message, 'message_client_idempotency_unique'));
assert.equal(legacyMessage.mediaAsset, null);
assert.equal(legacyMessage.mediaGroupId, null);
assert.equal(legacyMessage.richPayload, null);
assert.equal(legacyMessage.richPayloadVersion, null);
assert.equal(legacyMessage.liveLocationExpiresAt, null);
assert.equal(legacyMessage.liveLocationStoppedAt, null);

const richMessage = new Message({ sender: objectId(), receiver: objectId(), type: 'poll', content: 'encrypted:label', richPayload: 'encrypted:payload', richPayloadVersion: 1 });
assert.equal(richMessage.validateSync(), undefined);

const mediaAsset = new ChatMediaAsset({
  owner: objectId(), conversation: objectId(), kind: 'image', storageProvider: 'object_storage', storageKey: 'chat/example', mimeType: 'image/jpeg', byteSize: 1024,
});
assert.equal(mediaAsset.validateSync(), undefined);
assert.equal(mediaAsset.status, 'pending_upload');
assert.equal(mediaAsset.scan.verdict, 'pending');
assert.equal(ChatMediaAsset.schema.path('storageKey').options.select, false);
assert.ok(indexByName(ChatMediaAsset, 'chat_media_conversation_timeline'));
assert.ok(indexByName(ChatMediaAsset, 'chat_media_processing_queue'));
assert.deepEqual(
  indexByName(ChatMediaAsset, 'chat_media_message_unique')[1]
    .partialFilterExpression,
  { message: { $type: 'objectId' } }
);
assert.ok(indexByName(ChatMediaAsset, 'chat_media_cleanup_queue'));

const pollVote = new MessagePollVote({ conversation: objectId(), message: objectId(), user: objectId(), optionIndexes: [0, 2] });
assert.equal(pollVote.validateSync(), undefined);
assert.ok(indexByName(MessagePollVote, 'message_poll_vote_user_unique'));
const duplicatePollVoteOptions = new MessagePollVote({ conversation: objectId(), message: objectId(), user: objectId(), optionIndexes: [1, 1] });
assert.ok(duplicatePollVoteOptions.validateSync()?.errors?.optionIndexes);

const draft = new ChatDraft({ owner: objectId(), conversation: objectId(), encryptedContent: 'encrypted:v2:draft' });
assert.equal(draft.validateSync(), undefined);
assert.equal(draft.version, 1);
assert.equal(ChatDraft.schema.path('encryptedContent').options.select, false);
assert.ok(indexByName(ChatDraft, 'chat_draft_owner_conversation_unique'));

const scheduled = new ScheduledChatMessage({ sender: objectId(), receiver: objectId(), conversation: objectId(), encryptedContent: 'encrypted:v2:scheduled', clientMessageId: 'scheduled-1', scheduledAt: new Date(Date.now() + 60000) });
assert.equal(scheduled.validateSync(), undefined);
assert.equal(scheduled.status, 'pending');
assert.equal(scheduled.silent, false);
assert.equal(ScheduledChatMessage.schema.path('encryptedContent').options.select, false);
assert.ok(indexByName(ScheduledChatMessage, 'scheduled_chat_idempotency_unique'));
assert.ok(indexByName(ScheduledChatMessage, 'scheduled_chat_due_queue'));

const preference = new ChatConversationPreference({ user: objectId(), conversation: objectId(), archived: true, folderKeys: ['work'] });
assert.equal(preference.validateSync(), undefined);
assert.equal(preference.version, 1);
assert.ok(indexByName(ChatConversationPreference, 'chat_conversation_preference_unique'));
const invalidPreference = new ChatConversationPreference({ user: objectId(), conversation: objectId(), folderKeys: Array(11).fill(0).map((_, index) => `f${index}`) });
assert.ok(invalidPreference.validateSync()?.errors?.folderKeys);

const folder = new ChatFolder({ owner: objectId(), key: 'work', title: 'Work', position: 0 });
assert.equal(folder.validateSync(), undefined);
assert.equal(folder.version, 1);
assert.ok(indexByName(ChatFolder, 'chat_folder_owner_key_unique'));

const searchIndex = new ChatMessageSearchIndex({ conversation: objectId(), message: objectId(), sender: objectId(), sequence: 1, tokenHashes: ['hash'], messageCreatedAt: new Date() });
assert.equal(searchIndex.validateSync(), undefined);
assert.equal(ChatMessageSearchIndex.schema.path('tokenHashes').options.select, false);
assert.ok(indexByName(ChatMessageSearchIndex, 'chat_search_message_unique'));
assert.ok(indexByName(ChatMessageSearchIndex, 'chat_search_token_timeline'));
assert.ok(indexByName(ChatMessageSearchIndex, 'chat_search_facets_timeline'));
const viewReceipt = new ChatMediaViewReceipt({ message: objectId(), viewer: objectId() });
assert.equal(viewReceipt.validateSync(), undefined);
assert.ok(indexByName(ChatMediaViewReceipt, 'chat_media_view_once_unique'));
assert.equal(Message.schema.path('viewOnce').instance, 'Boolean');
assert.equal(Message.schema.path('allowDownload').instance, 'Boolean');
assert.equal(DeviceSession.schema.path('pushTokenHash').options.select, false);
assert.ok(indexByName(DeviceSession, 'device_push_token_unique'));
const pushDelivery = new ChatPushDelivery({ sourceOutboxEvent: objectId(), device: objectId(), user: objectId(), provider: 'webpush', payload: { type: 'chat.message' } });
assert.equal(pushDelivery.validateSync(), undefined);
assert.ok(indexByName(ChatPushDelivery, 'chat_push_delivery_unique'));
assert.ok(indexByName(ChatPushDelivery, 'chat_push_due_queue'));

const invalidSequence = new Message({
  sender: objectId(),
  receiver: objectId(),
  type: 'text',
  content: 'Invalid sequence',
  conversation: objectId(),
  sequence: 0,
});
assert.ok(invalidSequence.validateSync()?.errors?.sequence);

const revision = new MessageRevision({
  conversation: objectId(), message: objectId(), version: 1, editedBy: objectId(), previousContent: 'encrypted:v2:example',
});
assert.equal(revision.validateSync(), undefined);
assert.equal(MessageRevision.schema.path('previousContent').options.select, false);
assert.ok(indexByName(MessageRevision, 'message_revision_version_unique'));

const reaction = new MessageReaction({
  conversation: objectId(), message: objectId(), user: objectId(), emoji: '👍',
});
assert.equal(reaction.validateSync(), undefined);
assert.equal(reaction.version, 0);
assert.ok(indexByName(MessageReaction, 'message_reaction_user_unique'));

const pin = new ConversationPin({
  conversation: objectId(), message: objectId(), pinnedBy: objectId(),
});
assert.equal(pin.validateSync(), undefined);
assert.equal(pin.scope, 'personal');
assert.ok(indexByName(ConversationPin, 'conversation_pin_user_unique'));
assert.ok(indexByName(ConversationPin, 'conversation_pin_expiry_cleanup'));

console.log('chat foundation schema smoke ok');
