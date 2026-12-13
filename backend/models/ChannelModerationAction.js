const mongoose = require('mongoose');
const {
  CHANNEL_MODERATION_ACTION_TYPES,
} = require('../utils/channelModerationTypes');

const channelModerationActionSchema = new mongoose.Schema({
  actionId: {
    type: String,
    required: true,
    immutable: true,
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
  appeal: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ChannelModerationAppeal',
    default: null,
    immutable: true,
  },
  actor: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  type: {
    type: String,
    enum: CHANNEL_MODERATION_ACTION_TYPES,
    required: true,
    immutable: true,
  },
  subjectMessage: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    default: null,
    immutable: true,
  },
  targetMessageVersion: {
    type: Number,
    min: 0,
    default: null,
    immutable: true,
  },
  reasonEncrypted: {
    type: String,
    default: '',
    select: false,
    immutable: true,
  },
  legalHoldSnapshot: {
    type: Boolean,
    default: false,
    immutable: true,
  },
  occurredAt: {
    type: Date,
    default: Date.now,
    immutable: true,
  },
  retentionReviewAt: {
    type: Date,
    required: true,
    immutable: true,
  },
}, {
  timestamps: { createdAt: true, updatedAt: false },
  minimize: true,
});

channelModerationActionSchema.index(
  { actionId: 1 },
  { unique: true, name: 'channel_moderation_action_id_unique' }
);
channelModerationActionSchema.index(
  { moderationCase: 1, occurredAt: -1, _id: -1 },
  { name: 'channel_moderation_action_case_timeline_idx' }
);
channelModerationActionSchema.index(
  { channel: 1, occurredAt: -1, _id: -1 },
  { name: 'channel_moderation_action_channel_timeline_idx' }
);
channelModerationActionSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'channel_moderation_action_retention_idx' }
);

module.exports = mongoose.model(
  'ChannelModerationAction',
  channelModerationActionSchema
);
