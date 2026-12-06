const mongoose = require('mongoose');

const channelLiveStreamAccessGrantSchema = new mongoose.Schema({
  grantId: {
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
  participant: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ChannelLiveStreamParticipant',
    required: true,
    immutable: true,
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  tokenHash: {
    type: String,
    required: true,
    immutable: true,
    select: false,
  },
  role: {
    type: String,
    enum: ['host', 'administrator', 'publisher', 'viewer'],
    required: true,
    immutable: true,
  },
  canPublishAudio: {
    type: Boolean,
    required: true,
    immutable: true,
  },
  canPublishVideo: {
    type: Boolean,
    required: true,
    immutable: true,
  },
  canPublishScreen: {
    type: Boolean,
    required: true,
    immutable: true,
  },
  issuedAt: {
    type: Date,
    default: Date.now,
    immutable: true,
  },
  expiresAt: {
    type: Date,
    required: true,
    immutable: true,
  },
  revokedAt: {
    type: Date,
    default: null,
  },
  revokeReason: {
    type: String,
    trim: true,
    maxlength: 200,
    default: '',
  },
}, {
  timestamps: { createdAt: true, updatedAt: false },
  minimize: true,
});

channelLiveStreamAccessGrantSchema.index(
  { grantId: 1 },
  { unique: true, name: 'channel_live_stream_grant_id_unique' }
);
channelLiveStreamAccessGrantSchema.index(
  { tokenHash: 1 },
  { unique: true, name: 'channel_live_stream_grant_token_hash_unique' }
);
channelLiveStreamAccessGrantSchema.index(
  { liveStream: 1, participant: 1, issuedAt: -1, _id: -1 },
  { name: 'channel_live_stream_grant_participant_idx' }
);
channelLiveStreamAccessGrantSchema.index(
  { expiresAt: 1, revokedAt: 1, _id: 1 },
  { name: 'channel_live_stream_grant_expiry_idx' }
);

module.exports = mongoose.model(
  'ChannelLiveStreamAccessGrant',
  channelLiveStreamAccessGrantSchema
);
