const mongoose = require('mongoose');

const channelLiveStreamProviderEventSchema = new mongoose.Schema({
  eventId: {
    type: String,
    required: true,
    immutable: true,
    trim: true,
  },
  eventType: {
    type: String,
    enum: [
      'room_started',
      'room_finished',
      'participant_joined',
      'participant_left',
      'participant_connection_aborted',
      'track_published',
      'track_unpublished',
      'unsupported',
    ],
    required: true,
    immutable: true,
  },
  liveStream: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ChannelLiveStream',
    required: true,
    immutable: true,
  },
  streamId: {
    type: String,
    required: true,
    immutable: true,
  },
  participant: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ChannelLiveStreamParticipant',
    default: null,
  },
  providerEventAt: {
    type: Date,
    required: true,
    immutable: true,
  },
  processingStatus: {
    type: String,
    enum: ['received', 'processed', 'ignored'],
    default: 'received',
  },
  action: {
    type: String,
    enum: [
      'none',
      'room_observed',
      'stream_activated',
      'hls_start_queued',
      'stream_ending',
      'stream_ended',
      'participant_activated',
      'participant_left',
      'participant_removed',
      'unknown_participant',
      'grant_expired',
      'membership_revoked',
      'already_projected',
      'stale_event',
      'unsupported_event',
    ],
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

channelLiveStreamProviderEventSchema.index(
  { eventId: 1 },
  { unique: true, name: 'channel_live_stream_provider_event_id_unique' }
);
channelLiveStreamProviderEventSchema.index(
  { liveStream: 1, providerEventAt: 1, _id: 1 },
  { name: 'channel_live_stream_provider_event_timeline_idx' }
);
channelLiveStreamProviderEventSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'channel_live_stream_provider_event_retention_idx' }
);

module.exports = mongoose.model(
  'ChannelLiveStreamProviderEvent',
  channelLiveStreamProviderEventSchema
);
