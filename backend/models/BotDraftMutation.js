const mongoose = require('mongoose');

const botDraftMutationSchema = new mongoose.Schema({
  mutationId: {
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
  draft: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotMessageDraft',
    required: true,
    immutable: true,
  },
  operation: {
    type: String,
    enum: ['update', 'finalize', 'cancel'],
    required: true,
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
  resultStatus: {
    type: String,
    enum: ['active', 'finalized', 'cancelled'],
    required: true,
    immutable: true,
  },
  resultVersion: {
    type: Number,
    min: 1,
    required: true,
    immutable: true,
  },
  resultExpiresAt: {
    type: Date,
    required: true,
    immutable: true,
  },
  resourceMessage: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    default: null,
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

botDraftMutationSchema.index(
  { mutationId: 1 },
  { unique: true, name: 'bot_draft_mutation_id_unique' }
);
botDraftMutationSchema.index(
  { bot: 1, idempotencyKeyHash: 1 },
  { unique: true, name: 'bot_draft_mutation_idempotency_unique' }
);
botDraftMutationSchema.index(
  { draft: 1, resultVersion: 1 },
  { unique: true, name: 'bot_draft_mutation_version_unique' }
);
botDraftMutationSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'bot_draft_mutation_retention_review_idx' }
);

module.exports = mongoose.model('BotDraftMutation', botDraftMutationSchema);
