const mongoose = require('mongoose');

const conversationTopicDraftSchema = new mongoose.Schema({
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  topic: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ConversationTopic',
    required: true,
    immutable: true,
  },
  owner: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  encryptedContent: { type: String, required: true, select: false },
  replyTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    default: null,
  },
  version: { type: Number, min: 1, default: 1 },
}, { timestamps: true });

conversationTopicDraftSchema.index(
  { topic: 1, owner: 1 },
  { unique: true, name: 'conversation_topic_draft_unique' }
);
conversationTopicDraftSchema.index(
  { owner: 1, updatedAt: -1, _id: -1 },
  { name: 'conversation_topic_draft_owner_idx' }
);

module.exports = mongoose.model('ConversationTopicDraft', conversationTopicDraftSchema);
