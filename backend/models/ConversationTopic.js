const mongoose = require('mongoose');

const conversationTopicSchema = new mongoose.Schema({
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  legacyGroup: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Group',
    required: true,
    immutable: true,
  },
  key: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
    maxlength: 64,
    match: /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
    immutable: true,
  },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  iconColor: {
    type: String,
    enum: ['blue', 'green', 'orange', 'pink', 'purple', 'red', 'teal', 'yellow'],
    default: 'blue',
  },
  status: {
    type: String,
    enum: ['open', 'closed', 'hidden'],
    default: 'open',
  },
  postingRole: {
    type: String,
    enum: ['member', 'admin'],
    default: 'member',
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  lastSequence: { type: Number, min: 0, default: 0 },
  messageCount: { type: Number, min: 0, default: 0 },
  pinsVersion: { type: Number, min: 0, default: 0 },
  pinCount: { type: Number, min: 0, default: 0 },
  version: { type: Number, min: 0, default: 0 },
  lastMessageAt: { type: Date, default: null },
  closedAt: { type: Date, default: null },
}, { timestamps: true });

conversationTopicSchema.index(
  { conversation: 1, key: 1 },
  { unique: true, name: 'conversation_topic_key_unique' }
);
conversationTopicSchema.index(
  { conversation: 1, status: 1, lastMessageAt: -1, createdAt: -1, _id: -1 },
  { name: 'conversation_topic_list_idx' }
);
conversationTopicSchema.index(
  { conversation: 1, lastMessageAt: -1, createdAt: -1, _id: -1 },
  { name: 'conversation_topic_activity_idx' }
);

module.exports = mongoose.model('ConversationTopic', conversationTopicSchema);
