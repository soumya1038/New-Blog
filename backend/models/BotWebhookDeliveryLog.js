const mongoose = require('mongoose');

const botWebhookDeliveryLogSchema = new mongoose.Schema({
  attemptId: {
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
  webhook: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotWebhookEndpoint',
    required: true,
    immutable: true,
  },
  update: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotUpdate',
    required: true,
    immutable: true,
  },
  updateId: {
    type: String,
    required: true,
    immutable: true,
  },
  sequence: {
    type: Number,
    min: 1,
    required: true,
    immutable: true,
  },
  attemptNumber: {
    type: Number,
    min: 1,
    required: true,
  },
  outcome: {
    type: String,
    enum: ['delivered', 'retry', 'dead', 'refused'],
    required: true,
  },
  httpStatus: {
    type: Number,
    min: 0,
    max: 599,
    default: 0,
  },
  durationMs: {
    type: Number,
    min: 0,
    max: 300000,
    default: 0,
  },
  errorCode: {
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

botWebhookDeliveryLogSchema.index(
  { attemptId: 1 },
  { unique: true, name: 'bot_webhook_attempt_id_unique' }
);
botWebhookDeliveryLogSchema.index(
  { bot: 1, createdAt: -1, _id: -1 },
  { name: 'bot_webhook_log_bot_timeline_idx' }
);
botWebhookDeliveryLogSchema.index(
  { update: 1, attemptNumber: 1 },
  { unique: true, name: 'bot_webhook_log_update_attempt_unique' }
);
botWebhookDeliveryLogSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'bot_webhook_log_retention_review_idx' }
);

module.exports = mongoose.model(
  'BotWebhookDeliveryLog',
  botWebhookDeliveryLogSchema
);
