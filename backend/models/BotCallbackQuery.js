const mongoose = require('mongoose');

const botCallbackQuerySchema = new mongoose.Schema({
  callbackQueryId: {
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
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  message: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    required: true,
    immutable: true,
  },
  directChat: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotDirectChat',
    default: null,
    immutable: true,
  },
  installation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotInstallation',
    default: null,
    immutable: true,
  },
  actorUser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
    select: false,
  },
  buttonId: {
    type: String,
    required: true,
    immutable: true,
  },
  callbackDataEncrypted: {
    type: String,
    required: true,
    immutable: true,
    select: false,
  },
  clientInteractionHash: {
    type: String,
    required: true,
    immutable: true,
    select: false,
  },
  status: {
    type: String,
    enum: ['pending', 'answered', 'expired'],
    default: 'pending',
  },
  answerTextEncrypted: {
    type: String,
    default: null,
    select: false,
  },
  showAlert: {
    type: Boolean,
    default: false,
  },
  answeredAt: {
    type: Date,
    default: null,
  },
  expiresAt: {
    type: Date,
    required: true,
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: false,
});

botCallbackQuerySchema.index(
  { callbackQueryId: 1 },
  { unique: true, name: 'bot_callback_query_id_unique' }
);
botCallbackQuerySchema.index(
  { actorUser: 1, message: 1, clientInteractionHash: 1 },
  { unique: true, name: 'bot_callback_query_interaction_unique' }
);
botCallbackQuerySchema.index(
  { bot: 1, status: 1, createdAt: 1, _id: 1 },
  { name: 'bot_callback_query_bot_status_idx' }
);
botCallbackQuerySchema.index(
  { conversation: 1, createdAt: -1, _id: -1 },
  { name: 'bot_callback_query_conversation_idx' }
);
botCallbackQuerySchema.index(
  { expiresAt: 1, status: 1, _id: 1 },
  { name: 'bot_callback_query_expiry_idx' }
);
botCallbackQuerySchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'bot_callback_query_retention_review_idx' }
);

module.exports = mongoose.model('BotCallbackQuery', botCallbackQuerySchema);
