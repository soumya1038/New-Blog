const mongoose = require('mongoose');

const botMessageDraftSchema = new mongoose.Schema({
  draftId: {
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
  directChat: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotDirectChat',
    required: true,
    immutable: true,
  },
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  audienceUser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
    select: false,
  },
  developerKeyHash: {
    type: String,
    required: true,
    immutable: true,
    select: false,
  },
  textEncrypted: {
    type: String,
    required: true,
    select: false,
  },
  contentHash: {
    type: String,
    required: true,
    select: false,
  },
  status: {
    type: String,
    enum: ['active', 'finalized', 'cancelled', 'expired'],
    default: 'active',
    required: true,
  },
  version: {
    type: Number,
    min: 1,
    default: 1,
  },
  finalMessage: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    default: null,
  },
  expiresAt: {
    type: Date,
    required: true,
  },
  finalizedAt: {
    type: Date,
    default: null,
  },
  cancelledAt: {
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

botMessageDraftSchema.index(
  { draftId: 1 },
  { unique: true, name: 'bot_message_draft_id_unique' }
);
botMessageDraftSchema.index(
  { bot: 1, conversation: 1, developerKeyHash: 1 },
  { unique: true, name: 'bot_message_draft_developer_key_unique' }
);
botMessageDraftSchema.index(
  { audienceUser: 1, status: 1, updatedAt: -1, _id: -1 },
  { name: 'bot_message_draft_user_status_idx' }
);
botMessageDraftSchema.index(
  { conversation: 1, status: 1, updatedAt: -1, _id: -1 },
  { name: 'bot_message_draft_conversation_idx' }
);
botMessageDraftSchema.index(
  { status: 1, expiresAt: 1, _id: 1 },
  { name: 'bot_message_draft_expiry_idx' }
);
botMessageDraftSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'bot_message_draft_retention_review_idx' }
);

module.exports = mongoose.model('BotMessageDraft', botMessageDraftSchema);
