const mongoose = require('mongoose');

const conversationTopicPreferenceSchema = new mongoose.Schema({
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
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  notificationLevel: {
    type: String,
    enum: ['all', 'mentions', 'muted'],
    default: 'all',
  },
  mutedUntil: { type: Date, default: null },
  version: { type: Number, min: 0, default: 0 },
}, { timestamps: true });

conversationTopicPreferenceSchema.index(
  { topic: 1, user: 1 },
  { unique: true, name: 'conversation_topic_preference_unique' }
);
conversationTopicPreferenceSchema.index(
  { user: 1, updatedAt: -1, _id: -1 },
  { name: 'conversation_topic_preference_user_idx' }
);

module.exports = mongoose.model('ConversationTopicPreference', conversationTopicPreferenceSchema);
