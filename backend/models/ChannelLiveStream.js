const mongoose = require('mongoose');

const channelLiveStreamSchema = new mongoose.Schema({
  streamId: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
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
  provider: {
    type: String,
    enum: ['livekit'],
    default: 'livekit',
    immutable: true,
  },
  providerRoomName: {
    type: String,
    required: true,
    immutable: true,
    select: false,
  },
  title: {
    type: String,
    trim: true,
    maxlength: 120,
    default: '',
  },
  callType: {
    type: String,
    enum: ['audio', 'video'],
    default: 'video',
    immutable: true,
  },
  deliveryMode: {
    type: String,
    enum: ['interactive_sfu', 'broadcast_hls'],
    required: true,
    immutable: true,
  },
  capacityTier: {
    type: String,
    enum: ['interactive_launch', 'broadcast_launch'],
    required: true,
    immutable: true,
  },
  status: {
    type: String,
    enum: [
      'scheduled',
      'starting',
      'active',
      'ending',
      'ended',
      'cancelled',
      'failed',
    ],
    required: true,
  },
  activeSlot: {
    type: String,
    enum: ['active', null],
    default: null,
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  version: {
    type: Number,
    min: 0,
    default: 0,
  },
  maxPublishers: {
    type: Number,
    min: 1,
    max: 100,
    required: true,
    immutable: true,
  },
  maxViewers: {
    type: Number,
    min: 1,
    max: 500000,
    required: true,
    immutable: true,
  },
  verifiedViewerLimit: {
    type: Number,
    min: 0,
    max: 500000,
    default: 0,
    immutable: true,
  },
  capacityEvidenceId: {
    type: String,
    trim: true,
    maxlength: 160,
    default: '',
    immutable: true,
    select: false,
  },
  reservedPublisherCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  reservedViewerCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  activePublisherCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  activeViewerCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  totalViewerJoins: {
    type: Number,
    min: 0,
    default: 0,
  },
  scheduledAt: {
    type: Date,
    default: null,
  },
  startedAt: {
    type: Date,
    default: null,
  },
  endedAt: {
    type: Date,
    default: null,
  },
  durationSeconds: {
    type: Number,
    min: 0,
    default: 0,
  },
  endReason: {
    type: String,
    enum: [
      'none',
      'administrator_ended',
      'administrator_cancelled',
      'provider_empty',
      'account_deleted',
      'failed',
    ],
    default: 'none',
  },
  hlsStatus: {
    type: String,
    enum: [
      'disabled',
      'start_pending',
      'start_processing',
      'live',
      'stop_pending',
      'stop_processing',
      'finalizing',
      'stopped',
      'failed',
    ],
    default: 'disabled',
  },
  providerEgressId: {
    type: String,
    trim: true,
    default: '',
    select: false,
  },
  hlsPlaylistObjectKey: {
    type: String,
    trim: true,
    default: '',
    immutable: true,
    select: false,
  },
  hlsLivePlaylistObjectKey: {
    type: String,
    trim: true,
    default: '',
    immutable: true,
    select: false,
  },
  hlsSegmentPrefix: {
    type: String,
    trim: true,
    default: '',
    immutable: true,
    select: false,
  },
  operationAttempts: {
    type: Number,
    min: 0,
    default: 0,
  },
  operationNextAttemptAt: {
    type: Date,
    default: null,
  },
  operationLeaseUntil: {
    type: Date,
    default: null,
  },
  operationClaimToken: {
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
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: true,
});

channelLiveStreamSchema.index(
  { streamId: 1 },
  { unique: true, name: 'channel_live_stream_id_unique' }
);
channelLiveStreamSchema.index(
  { providerRoomName: 1 },
  { unique: true, name: 'channel_live_stream_provider_room_unique' }
);
channelLiveStreamSchema.index(
  { channel: 1, activeSlot: 1 },
  {
    unique: true,
    name: 'channel_live_stream_active_slot_unique',
    partialFilterExpression: { activeSlot: 'active' },
  }
);
channelLiveStreamSchema.index(
  { channel: 1, scheduledAt: 1, _id: 1 },
  { name: 'channel_live_stream_schedule_idx' }
);
channelLiveStreamSchema.index(
  { channel: 1, startedAt: -1, _id: -1 },
  { name: 'channel_live_stream_history_idx' }
);
channelLiveStreamSchema.index(
  {
    hlsStatus: 1,
    operationNextAttemptAt: 1,
    operationLeaseUntil: 1,
    _id: 1,
  },
  { name: 'channel_live_stream_hls_operation_due_idx' }
);
channelLiveStreamSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'channel_live_stream_retention_idx' }
);

module.exports = mongoose.model('ChannelLiveStream', channelLiveStreamSchema);
