const mongoose = require('mongoose');

const channelModerationAppealSchema = new mongoose.Schema({
  appealKey: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
    minlength: 36,
    maxlength: 36,
  },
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
  moderationCase: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ChannelModerationCase',
    required: true,
    immutable: true,
  },
  enforcementAction: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ChannelModerationAction',
    required: true,
    immutable: true,
  },
  submittedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  groundsEncrypted: {
    type: String,
    required: true,
    select: false,
  },
  status: {
    type: String,
    enum: ['open', 'reviewing', 'upheld', 'reversed', 'dismissed', 'withdrawn'],
    default: 'open',
  },
  assignedTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  decisionReasonEncrypted: {
    type: String,
    default: '',
    select: false,
  },
  decidedAt: {
    type: Date,
    default: null,
  },
  decidedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  legalHold: {
    type: Boolean,
    default: false,
  },
  retentionReviewAt: {
    type: Date,
    required: true,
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

channelModerationAppealSchema.index(
  { appealKey: 1 },
  { unique: true, name: 'channel_moderation_appeal_key_unique' }
);
channelModerationAppealSchema.index(
  { enforcementAction: 1, status: 1 },
  {
    unique: true,
    name: 'channel_moderation_active_appeal_unique',
    partialFilterExpression: { status: { $in: ['open', 'reviewing'] } },
  }
);
channelModerationAppealSchema.index(
  { status: 1, createdAt: 1, _id: 1 },
  { name: 'channel_moderation_appeal_review_queue_idx' }
);
channelModerationAppealSchema.index(
  { channel: 1, createdAt: -1, _id: -1 },
  { name: 'channel_moderation_appeal_channel_idx' }
);
channelModerationAppealSchema.index(
  { legalHold: 1, retentionReviewAt: 1, _id: 1 },
  { name: 'channel_moderation_appeal_retention_idx' }
);

module.exports = mongoose.model(
  'ChannelModerationAppeal',
  channelModerationAppealSchema
);
