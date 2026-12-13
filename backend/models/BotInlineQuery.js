const mongoose = require('mongoose');

const botInlineQuerySchema = new mongoose.Schema({
  inlineQueryId: {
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
  actorUser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
    select: false,
  },
  contextConversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  contextTopic: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ConversationTopic',
    default: null,
    immutable: true,
  },
  queryEncrypted: {
    type: String,
    required: true,
    immutable: true,
    select: false,
  },
  offset: {
    type: String,
    trim: true,
    maxlength: 64,
    default: '',
    immutable: true,
  },
  clientInteractionHash: {
    type: String,
    required: true,
    immutable: true,
    select: false,
  },
  status: {
    type: String,
    enum: ['pending', 'answered', 'selected', 'expired'],
    default: 'pending',
  },
  resultsEncrypted: {
    type: String,
    default: null,
    select: false,
  },
  resultSetHash: {
    type: String,
    default: null,
    select: false,
  },
  nextOffset: {
    type: String,
    trim: true,
    maxlength: 64,
    default: '',
  },
  cacheTimeSeconds: {
    type: Number,
    min: 0,
    max: 300,
    default: 0,
  },
  isPersonal: {
    type: Boolean,
    default: true,
  },
  answeredAt: {
    type: Date,
    default: null,
  },
  selectedResultId: {
    type: String,
    trim: true,
    maxlength: 64,
    default: '',
  },
  selectedMessage: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    default: null,
  },
  selectionClientMessageIdHash: {
    type: String,
    default: null,
    select: false,
  },
  selectedAt: {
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

botInlineQuerySchema.index(
  { inlineQueryId: 1 },
  { unique: true, name: 'bot_inline_query_id_unique' }
);
botInlineQuerySchema.index(
  { bot: 1, actorUser: 1, clientInteractionHash: 1 },
  { unique: true, name: 'bot_inline_query_interaction_unique' }
);
botInlineQuerySchema.index(
  { actorUser: 1, status: 1, createdAt: -1, _id: -1 },
  { name: 'bot_inline_query_user_status_idx' }
);
botInlineQuerySchema.index(
  { bot: 1, status: 1, createdAt: 1, _id: 1 },
  { name: 'bot_inline_query_bot_status_idx' }
);
botInlineQuerySchema.index(
  { contextConversation: 1, createdAt: -1, _id: -1 },
  { name: 'bot_inline_query_conversation_idx' }
);
botInlineQuerySchema.index(
  { expiresAt: 1, status: 1, _id: 1 },
  { name: 'bot_inline_query_expiry_idx' }
);
botInlineQuerySchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'bot_inline_query_retention_review_idx' }
);

module.exports = mongoose.model('BotInlineQuery', botInlineQuerySchema);
