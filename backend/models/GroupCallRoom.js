const mongoose = require('mongoose');

const groupCallRoomSchema = new mongoose.Schema({
  callId: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
  },
  group: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Group',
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
  mode: {
    type: String,
    enum: ['group_call', 'voice_chat', 'live_stream'],
    default: 'group_call',
    immutable: true,
  },
  callType: {
    type: String,
    enum: ['audio', 'video'],
    default: 'video',
    immutable: true,
  },
  title: {
    type: String,
    trim: true,
    maxlength: 120,
    default: '',
  },
  status: {
    type: String,
    enum: ['scheduled', 'active', 'ending', 'ended', 'failed', 'cancelled'],
    default: 'active',
  },
  activeSlot: {
    type: String,
    enum: ['active', null],
    default: 'active',
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  version: {
    type: Number,
    min: 0,
    default: 0,
  },
  participantCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  speakerCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  listenerCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  maxParticipants: {
    type: Number,
    min: 2,
    max: 10000,
    required: true,
    immutable: true,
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
  recordingStatus: {
    type: String,
    enum: [
      'disabled',
      'consent_pending',
      'consent_approved',
      'starting',
      'recording',
      'stopping',
      'stopped',
      'failed',
    ],
    default: 'disabled',
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: true,
});

groupCallRoomSchema.index(
  { callId: 1 },
  { unique: true, name: 'group_call_room_id_unique' }
);
groupCallRoomSchema.index(
  { providerRoomName: 1 },
  { unique: true, name: 'group_call_provider_room_unique' }
);
groupCallRoomSchema.index(
  { group: 1, activeSlot: 1 },
  {
    unique: true,
    name: 'group_call_active_slot_unique',
    partialFilterExpression: { activeSlot: 'active' },
  }
);
groupCallRoomSchema.index(
  { group: 1, startedAt: -1, _id: -1 },
  { name: 'group_call_room_history_idx' }
);
groupCallRoomSchema.index(
  { status: 1, scheduledAt: 1, _id: 1 },
  { name: 'group_call_room_schedule_idx' }
);
groupCallRoomSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'group_call_room_retention_idx' }
);

module.exports = mongoose.model('GroupCallRoom', groupCallRoomSchema);
