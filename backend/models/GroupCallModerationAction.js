const mongoose = require('mongoose');

const groupCallModerationActionSchema = new mongoose.Schema({
  actionId: {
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
  actor: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  targetUser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  targetParticipantId: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
  },
  action: {
    type: String,
    enum: ['promote_speaker', 'make_listener', 'mute', 'unmute', 'remove'],
    required: true,
    immutable: true,
  },
  beforeRole: {
    type: String,
    enum: ['host', 'administrator', 'speaker', 'listener'],
    required: true,
    immutable: true,
  },
  afterRole: {
    type: String,
    enum: ['host', 'administrator', 'speaker', 'listener'],
    required: true,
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

groupCallModerationActionSchema.index(
  { actionId: 1 },
  { unique: true, name: 'group_call_moderation_action_id_unique' }
);
groupCallModerationActionSchema.index(
  { callRoom: 1, occurredAt: -1, _id: -1 },
  { name: 'group_call_moderation_action_room_timeline_idx' }
);
groupCallModerationActionSchema.index(
  { targetUser: 1, occurredAt: -1, _id: -1 },
  { name: 'group_call_moderation_action_target_idx' }
);
groupCallModerationActionSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'group_call_moderation_action_retention_idx' }
);

module.exports = mongoose.model('GroupCallModerationAction', groupCallModerationActionSchema);
