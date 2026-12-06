const mongoose = require('mongoose');

const channelLiveStreamProviderCommandSchema = new mongoose.Schema({
  commandId: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
  },
  dedupeKey: {
    type: String,
    required: true,
    immutable: true,
    trim: true,
    select: false,
  },
  type: {
    type: String,
    enum: ['end_room', 'remove_participant'],
    required: true,
    immutable: true,
  },
  targetVersion: {
    type: Number,
    min: 0,
    required: true,
    immutable: true,
  },
  liveStream: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ChannelLiveStream',
    required: true,
    immutable: true,
  },
  participant: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ChannelLiveStreamParticipant',
    default: null,
  },
  providerRoomName: {
    type: String,
    required: true,
    immutable: true,
    select: false,
  },
  providerIdentity: {
    type: String,
    default: '',
    immutable: true,
    select: false,
  },
  status: {
    type: String,
    enum: ['pending', 'processing', 'retry', 'completed', 'dead'],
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
  leaseUntil: {
    type: Date,
    default: null,
  },
  claimToken: {
    type: String,
    default: '',
    select: false,
  },
  lastErrorCode: {
    type: String,
    trim: true,
    maxlength: 120,
    default: '',
  },
  completedAt: {
    type: Date,
    default: null,
  },
  completionReason: {
    type: String,
    enum: ['none', 'applied', 'provider_not_found', 'superseded'],
    default: 'none',
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: true,
});

channelLiveStreamProviderCommandSchema.index(
  { commandId: 1 },
  { unique: true, name: 'channel_live_stream_provider_command_id_unique' }
);
channelLiveStreamProviderCommandSchema.index(
  { dedupeKey: 1 },
  { unique: true, name: 'channel_live_stream_provider_command_dedupe_unique' }
);
channelLiveStreamProviderCommandSchema.index(
  { status: 1, nextAttemptAt: 1, leaseUntil: 1, _id: 1 },
  { name: 'channel_live_stream_provider_command_due_idx' }
);
channelLiveStreamProviderCommandSchema.index(
  { liveStream: 1, createdAt: 1, _id: 1 },
  { name: 'channel_live_stream_provider_command_timeline_idx' }
);
channelLiveStreamProviderCommandSchema.index(
  {
    providerRoomName: 1,
    providerIdentity: 1,
    targetVersion: -1,
    status: 1,
  },
  { name: 'channel_live_stream_provider_command_target_version_idx' }
);
channelLiveStreamProviderCommandSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'channel_live_stream_provider_command_retention_idx' }
);

module.exports = mongoose.model(
  'ChannelLiveStreamProviderCommand',
  channelLiveStreamProviderCommandSchema
);
