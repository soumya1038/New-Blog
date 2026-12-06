const mongoose = require('mongoose');

const conversationTopicPinSchema = new mongoose.Schema({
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
  message: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    required: true,
    immutable: true,
  },
  pinnedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  version: { type: Number, min: 0, default: 0 },
}, { timestamps: true });

conversationTopicPinSchema.index(
  { topic: 1, message: 1 },
  { unique: true, name: 'conversation_topic_pin_message_unique' }
);
conversationTopicPinSchema.index(
  { topic: 1, createdAt: -1, _id: -1 },
  { name: 'conversation_topic_pin_list_idx' }
);

module.exports = mongoose.model('ConversationTopicPin', conversationTopicPinSchema);
