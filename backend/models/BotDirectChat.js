const mongoose = require('mongoose');

const botDirectChatSchema = new mongoose.Schema({
  chatId: {
    type: String,
    required: true,
    immutable: true,
  },
  bot: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotAccount',
    required: true,
    immutable: true,
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
    select: false,
  },
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  status: {
    type: String,
    enum: ['active', 'stopped'],
    default: 'active',
  },
  version: {
    type: Number,
    min: 0,
    default: 0,
  },
  startedAt: {
    type: Date,
    default: Date.now,
  },
  stoppedAt: {
    type: Date,
    default: null,
  },
  lastUserMessageAt: {
    type: Date,
    default: null,
  },
  lastBotMessageAt: {
    type: Date,
    default: null,
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: false,
});

botDirectChatSchema.index(
  { chatId: 1 },
  { unique: true, name: 'bot_direct_chat_id_unique' }
);
botDirectChatSchema.index(
  { bot: 1, user: 1 },
  { unique: true, name: 'bot_direct_chat_bot_user_unique' }
);
botDirectChatSchema.index(
  { conversation: 1 },
  { unique: true, name: 'bot_direct_chat_conversation_unique' }
);
botDirectChatSchema.index(
  { user: 1, status: 1, updatedAt: -1, _id: -1 },
  { name: 'bot_direct_chat_user_list_idx' }
);
botDirectChatSchema.index(
  { bot: 1, status: 1, updatedAt: -1, _id: -1 },
  { name: 'bot_direct_chat_bot_list_idx' }
);
botDirectChatSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'bot_direct_chat_retention_review_idx' }
);

module.exports = mongoose.model('BotDirectChat', botDirectChatSchema);
