const mongoose = require('mongoose');

const groupCallProviderEventSchema = new mongoose.Schema({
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
  callRoom: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GroupCallRoom',
    required: true,
    immutable: true,
  },
  callId: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
  },
  participant: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GroupCallParticipant',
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
      'room_ended',
      'participant_activated',
      'participant_left',
      'stale_event',
      'unknown_participant',
      'grant_expired',
      'recording_consent_required',
      'unsupported_event',
      'already_projected',
    ],
    default: 'none',
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: { createdAt: true, updatedAt: false },
  minimize: true,
});

groupCallProviderEventSchema.index(
  { eventId: 1 },
  { unique: true, name: 'group_call_provider_event_id_unique' }
);
groupCallProviderEventSchema.index(
  { callRoom: 1, providerEventAt: 1, _id: 1 },
  { name: 'group_call_provider_event_room_timeline_idx' }
);
groupCallProviderEventSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'group_call_provider_event_retention_idx' }
);

module.exports = mongoose.model('GroupCallProviderEvent', groupCallProviderEventSchema);
