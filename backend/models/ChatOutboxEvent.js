const mongoose = require('mongoose');

const chatOutboxEventSchema = new mongoose.Schema({
  eventId: {
    type: String,
    required: true,
    unique: true,
  },
  aggregateType: {
    type: String,
    enum: ['conversation', 'message', 'membership', 'receipt', 'call', 'media', 'bot'],
    required: true,
  },
  aggregateId: {
    type: mongoose.Schema.Types.ObjectId,
    required: true,
  },
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    default: null,
  },
  conversationSequence: {
    type: Number,
    min: 1,
    default: null,
  },
  audienceType: {
    type: String,
    enum: ['explicit', 'active_conversation_members'],
    default: 'explicit',
  },
  syncCursor: {
    type: Number,
    min: 1,
    default: null,
  },
  eventType: {
    type: String,
    required: true,
    trim: true,
    maxlength: 120,
  },
  payload: {
    type: mongoose.Schema.Types.Mixed,
    required: true,
    select: false,
  },
  status: {
    type: String,
    enum: ['pending', 'processing', 'published', 'failed'],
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
  lockedAt: {
    type: Date,
    default: null,
  },
  publishedAt: {
    type: Date,
    default: null,
  },
  lastErrorCode: {
    type: String,
    trim: true,
    maxlength: 100,
    default: '',
  },
}, { timestamps: true });

chatOutboxEventSchema.index({ status: 1, nextAttemptAt: 1, createdAt: 1, _id: 1 });
chatOutboxEventSchema.index({ aggregateType: 1, aggregateId: 1, createdAt: 1 });
chatOutboxEventSchema.index({ conversation: 1, createdAt: 1, _id: 1 });
chatOutboxEventSchema.index(
  { audienceType: 1, conversation: 1, syncCursor: 1 },
  {
    name: 'chat_outbox_shared_sync_idx',
    partialFilterExpression: {
      audienceType: 'active_conversation_members',
      syncCursor: { $type: 'number' },
    },
  }
);

module.exports = mongoose.model('ChatOutboxEvent', chatOutboxEventSchema);
