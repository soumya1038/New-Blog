const mongoose = require('mongoose');

const conversationAttentionSchema = new mongoose.Schema({
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
  },
  message: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    required: true,
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  kind: {
    type: String,
    enum: ['mention', 'reply'],
    required: true,
  },
  sequence: {
    type: Number,
    min: 1,
    required: true,
  },
}, { timestamps: true });

conversationAttentionSchema.index(
  { conversation: 1, message: 1, user: 1, kind: 1 },
  { unique: true, name: 'conversation_attention_message_user_kind_unique' }
);
conversationAttentionSchema.index(
  { conversation: 1, user: 1, kind: 1, sequence: 1, _id: 1 },
  { name: 'conversation_attention_unread_counter_idx' }
);
conversationAttentionSchema.index(
  { user: 1, createdAt: -1, _id: -1 },
  { name: 'conversation_attention_user_timeline_idx' }
);

module.exports = mongoose.model('ConversationAttention', conversationAttentionSchema);
