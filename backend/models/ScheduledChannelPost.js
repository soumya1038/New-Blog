const mongoose = require('mongoose');

const scheduledChannelPostSchema = new mongoose.Schema({
  channel: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Channel',
    required: true,
    immutable: true,
  },
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  encryptedContent: {
    type: String,
    required: true,
    select: false,
  },
  clientMessageId: {
    type: String,
    required: true,
    trim: true,
    maxlength: 160,
    immutable: true,
  },
  identityMode: {
    type: String,
    enum: ['channel', 'administrator'],
    default: 'channel',
  },
  silent: {
    type: Boolean,
    default: false,
  },
  scheduledAt: {
    type: Date,
    required: true,
  },
  status: {
    type: String,
    enum: ['pending', 'processing', 'published', 'canceled', 'failed'],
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
  canceledAt: {
    type: Date,
    default: null,
  },
  retentionReviewAt: {
    type: Date,
    default: null,
  },
  publishedMessage: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    default: null,
  },
  lastErrorCode: {
    type: String,
    trim: true,
    maxlength: 100,
    default: '',
  },
  version: {
    type: Number,
    min: 0,
    default: 0,
  },
}, {
  timestamps: true,
  minimize: true,
});

scheduledChannelPostSchema.index(
  { channel: 1, createdBy: 1, clientMessageId: 1 },
  { unique: true, name: 'scheduled_channel_post_idempotency_unique' }
);
scheduledChannelPostSchema.index(
  { status: 1, scheduledAt: 1, nextAttemptAt: 1, _id: 1 },
  { name: 'scheduled_channel_post_due_idx' }
);
scheduledChannelPostSchema.index(
  { channel: 1, status: 1, scheduledAt: 1, _id: 1 },
  { name: 'scheduled_channel_post_list_idx' }
);
scheduledChannelPostSchema.index(
  { createdBy: 1, status: 1, scheduledAt: 1, _id: 1 },
  { name: 'scheduled_channel_post_creator_idx' }
);
scheduledChannelPostSchema.index(
  { status: 1, retentionReviewAt: 1, _id: 1 },
  { name: 'scheduled_channel_post_retention_review_idx' }
);

module.exports = mongoose.model('ScheduledChannelPost', scheduledChannelPostSchema);
