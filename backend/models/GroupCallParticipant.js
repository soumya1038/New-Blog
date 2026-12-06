const mongoose = require('mongoose');

const groupCallParticipantSchema = new mongoose.Schema({
  participantId: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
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
    enum: ['host', 'administrator', 'speaker', 'listener'],
    required: true,
  },
  state: {
    type: String,
    enum: ['invited', 'joining', 'active', 'left', 'removed', 'declined'],
    default: 'joining',
  },
  canPublishAudio: {
    type: Boolean,
    default: true,
  },
  canPublishVideo: {
    type: Boolean,
    default: true,
  },
  canPublishScreen: {
    type: Boolean,
    default: true,
  },
  mutedByAdministrator: {
    type: Boolean,
    default: false,
  },
  handRaisedAt: {
    type: Date,
    default: null,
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

groupCallParticipantSchema.index(
  { participantId: 1 },
  { unique: true, name: 'group_call_participant_id_unique' }
);
groupCallParticipantSchema.index(
  { providerIdentity: 1 },
  { unique: true, name: 'group_call_provider_identity_unique' }
);
groupCallParticipantSchema.index(
  { callRoom: 1, user: 1, deviceIdHash: 1 },
  { unique: true, name: 'group_call_participant_device_unique' }
);
groupCallParticipantSchema.index(
  { callRoom: 1, state: 1, role: 1, joinedAt: 1, _id: 1 },
  { name: 'group_call_participant_roster_idx' }
);
groupCallParticipantSchema.index(
  { callRoom: 1, user: 1, state: 1 },
  {
    unique: true,
    name: 'group_call_single_active_user_unique',
    partialFilterExpression: { state: 'active' },
  }
);
groupCallParticipantSchema.index(
  { user: 1, state: 1, updatedAt: -1, _id: -1 },
  { name: 'group_call_participant_user_state_idx' }
);

module.exports = mongoose.model('GroupCallParticipant', groupCallParticipantSchema);
