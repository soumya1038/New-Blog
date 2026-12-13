const mongoose = require('mongoose');

const channelLiveStreamParticipantSchema = new mongoose.Schema({
  participantId: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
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
    lowercase: true,
    trim: true,
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  deviceIdHash: {
    type: String,
    required: true,
    immutable: true,
    select: false,
  },
  providerIdentity: {
    type: String,
    required: true,
    immutable: true,
    select: false,
  },
  role: {
    type: String,
    enum: ['host', 'administrator', 'publisher', 'viewer'],
    required: true,
  },
  state: {
    type: String,
    enum: ['joining', 'active', 'left', 'removed', 'expired'],
    default: 'joining',
  },
  canPublishAudio: {
    type: Boolean,
    default: false,
  },
  canPublishVideo: {
    type: Boolean,
    default: false,
  },
  canPublishScreen: {
    type: Boolean,
    default: false,
  },
  reservedAt: {
    type: Date,
    default: Date.now,
  },
  joinedAt: {
    type: Date,
    default: null,
  },
  leftAt: {
    type: Date,
    default: null,
  },
  lastProviderEventAt: {
    type: Date,
    default: null,
  },
  lastProviderEventId: {
    type: String,
    trim: true,
    default: '',
    select: false,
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

channelLiveStreamParticipantSchema.index(
  { participantId: 1 },
  { unique: true, name: 'channel_live_stream_participant_id_unique' }
);
channelLiveStreamParticipantSchema.index(
  { providerIdentity: 1 },
  { unique: true, name: 'channel_live_stream_provider_identity_unique' }
);
channelLiveStreamParticipantSchema.index(
  { liveStream: 1, user: 1, deviceIdHash: 1 },
  { unique: true, name: 'channel_live_stream_participant_device_unique' }
);
channelLiveStreamParticipantSchema.index(
  { liveStream: 1, state: 1, role: 1, joinedAt: 1, _id: 1 },
  { name: 'channel_live_stream_participant_roster_idx' }
);
channelLiveStreamParticipantSchema.index(
  { user: 1, state: 1, updatedAt: -1, _id: -1 },
  { name: 'channel_live_stream_participant_user_idx' }
);

module.exports = mongoose.model(
  'ChannelLiveStreamParticipant',
  channelLiveStreamParticipantSchema
);
