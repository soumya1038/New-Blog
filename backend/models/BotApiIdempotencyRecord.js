const mongoose = require('mongoose');

const botApiIdempotencyRecordSchema = new mongoose.Schema({
  recordId: {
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
  method: {
    type: String,
    enum: ['send_message', 'send_poll', 'close_poll'],
    required: true,
    immutable: true,
  },
  idempotencyKeyHash: {
    type: String,
    required: true,
    immutable: true,
  },
  requestHash: {
    type: String,
    required: true,
    immutable: true,
  },
  tokenCredential: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotTokenCredential',
    default: null,
    select: false,
  },
  resourceType: {
    type: String,
    enum: ['message', 'poll_close'],
    required: true,
  },
  resource: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    required: true,
  },
  status: {
    type: String,
    enum: ['committed'],
    default: 'committed',
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: false,
});

botApiIdempotencyRecordSchema.index(
  { recordId: 1 },
  { unique: true, name: 'bot_api_idempotency_record_id_unique' }
);
botApiIdempotencyRecordSchema.index(
  { bot: 1, method: 1, idempotencyKeyHash: 1 },
  { unique: true, name: 'bot_api_idempotency_key_unique' }
);
botApiIdempotencyRecordSchema.index(
  { resource: 1, resourceType: 1 },
  { unique: true, name: 'bot_api_idempotency_resource_unique' }
);
botApiIdempotencyRecordSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'bot_api_idempotency_retention_review_idx' }
);

module.exports = mongoose.model(
  'BotApiIdempotencyRecord',
  botApiIdempotencyRecordSchema
);
