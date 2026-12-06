const mongoose = require('mongoose');

const botMediaGroupSchema = new mongoose.Schema({
  actionId: {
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
  tokenCredential: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotTokenCredential',
    default: null,
    select: false,
  },
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  topic: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ConversationTopic',
    default: null,
    immutable: true,
  },
  idempotencyKeyHash: {
    type: String,
    required: true,
    immutable: true,
    select: false,
  },
  requestHash: {
    type: String,
    required: true,
    immutable: true,
    select: false,
  },
  mediaGroupId: {
    type: String,
    default: null,
    immutable: true,
  },
  assets: {
    type: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ChatMediaAsset',
    }],
    validate: {
      validator: values => (
        Array.isArray(values)
        && values.length >= 1
        && values.length <= 10
        && new Set(values.map(String)).size === values.length
      ),
      message: 'Bot media action requires 1-10 unique assets',
    },
    immutable: true,
  },
  messages: {
    type: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Message',
    }],
    validate: {
      validator: values => (
        Array.isArray(values)
        && values.length >= 1
        && values.length <= 10
        && new Set(values.map(String)).size === values.length
      ),
      message: 'Bot media action requires 1-10 unique messages',
    },
    immutable: true,
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: false,
});

botMediaGroupSchema.index(
  { actionId: 1 },
  { unique: true, name: 'bot_media_group_action_id_unique' }
);
botMediaGroupSchema.index(
  { bot: 1, idempotencyKeyHash: 1 },
  { unique: true, name: 'bot_media_group_idempotency_unique' }
);
botMediaGroupSchema.index(
  { conversation: 1, createdAt: -1, _id: -1 },
  { name: 'bot_media_group_conversation_idx' }
);
botMediaGroupSchema.index(
  { bot: 1, createdAt: -1, _id: -1 },
  { name: 'bot_media_group_bot_idx' }
);
botMediaGroupSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'bot_media_group_retention_review_idx' }
);

module.exports = mongoose.model('BotMediaGroup', botMediaGroupSchema);
