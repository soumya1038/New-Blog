const mongoose = require('mongoose');
const { BOT_UPDATE_TYPES } = require('../utils/botPlatformTypes');

const botUpdateSchema = new mongoose.Schema({
  updateId: {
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
  sequence: {
    type: Number,
    min: 1,
    required: true,
    immutable: true,
  },
  apiVersion: {
    type: String,
    enum: ['v1'],
    default: 'v1',
    immutable: true,
  },
  type: {
    type: String,
    enum: BOT_UPDATE_TYPES,
    required: true,
    immutable: true,
  },
  sourceEventId: {
    type: String,
    required: true,
    immutable: true,
    trim: true,
    minlength: 1,
    maxlength: 160,
  },
  sourceConversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    default: null,
  },
  payloadEncrypted: {
    type: String,
    required: true,
    select: false,
  },
  payloadHash: {
    type: String,
    required: true,
    select: false,
  },
  status: {
    type: String,
    enum: ['pending', 'delivering', 'retry', 'delivered', 'dead'],
    default: 'pending',
  },
  attempts: {
    type: Number,
    min: 0,
    default: 0,
  },
  nextAttemptAt: {
    type: Date,
    default: Date.now,
  },
  claimToken: {
    type: String,
    default: '',
    select: false,
  },
  leaseUntil: {
    type: Date,
    default: null,
  },
  deliveredAt: {
    type: Date,
    default: null,
  },
  deadAt: {
    type: Date,
    default: null,
  },
  lastErrorCode: {
    type: String,
    trim: true,
    maxlength: 100,
    default: '',
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: false,
});

botUpdateSchema.index(
  { updateId: 1 },
  { unique: true, name: 'bot_update_id_unique' }
);
botUpdateSchema.index(
  { bot: 1, sequence: 1 },
  { unique: true, name: 'bot_update_sequence_unique' }
);
botUpdateSchema.index(
  { bot: 1, sourceEventId: 1 },
  { unique: true, name: 'bot_update_source_event_unique' }
);
botUpdateSchema.index(
  { sourceConversation: 1, bot: 1, sequence: 1, _id: 1 },
  {
    name: 'bot_update_source_conversation_idx',
    partialFilterExpression: {
      sourceConversation: { $type: 'objectId' },
    },
  }
);
botUpdateSchema.index(
  { bot: 1, status: 1, sequence: 1, _id: 1 },
  { name: 'bot_update_delivery_order_idx' }
);
botUpdateSchema.index(
  { status: 1, nextAttemptAt: 1, leaseUntil: 1, _id: 1 },
  { name: 'bot_update_retry_idx' }
);
botUpdateSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'bot_update_retention_review_idx' }
);

module.exports = mongoose.model('BotUpdate', botUpdateSchema);
