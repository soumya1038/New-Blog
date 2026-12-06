const mongoose = require('mongoose');
const { BOT_UPDATE_TYPES } = require('../utils/botPlatformTypes');

const botWebhookEndpointSchema = new mongoose.Schema({
  webhookId: {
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
  urlEncrypted: {
    type: String,
    required: true,
    select: false,
  },
  urlHash: {
    type: String,
    required: true,
  },
  hostname: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
    maxlength: 253,
  },
  signingSecretEncrypted: {
    type: String,
    required: true,
    select: false,
  },
  signingSecretHash: {
    type: String,
    required: true,
    select: false,
  },
  allowedUpdates: {
    type: [{
      type: String,
      enum: BOT_UPDATE_TYPES,
    }],
    default: [...BOT_UPDATE_TYPES],
    validate: {
      validator: values => (
        Array.isArray(values)
        && values.length >= 1
        && values.length <= BOT_UPDATE_TYPES.length
        && new Set(values).size === values.length
      ),
      message: 'Webhook update types must be unique, known, and bounded',
    },
  },
  status: {
    type: String,
    enum: ['active', 'paused', 'disabled'],
    default: 'active',
  },
  version: {
    type: Number,
    min: 0,
    default: 0,
  },
  consecutiveFailures: {
    type: Number,
    min: 0,
    default: 0,
  },
  nextDeliveryAt: {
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
  lastSuccessAt: {
    type: Date,
    default: null,
  },
  lastFailureAt: {
    type: Date,
    default: null,
  },
  lastErrorCode: {
    type: String,
    trim: true,
    maxlength: 100,
    default: '',
  },
  disabledAt: {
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

botWebhookEndpointSchema.index(
  { webhookId: 1 },
  { unique: true, name: 'bot_webhook_id_unique' }
);
botWebhookEndpointSchema.index(
  { bot: 1 },
  { unique: true, name: 'bot_webhook_bot_unique' }
);
botWebhookEndpointSchema.index(
  { status: 1, nextDeliveryAt: 1, leaseUntil: 1, _id: 1 },
  { name: 'bot_webhook_delivery_claim_idx' }
);
botWebhookEndpointSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'bot_webhook_retention_review_idx' }
);

module.exports = mongoose.model(
  'BotWebhookEndpoint',
  botWebhookEndpointSchema
);
