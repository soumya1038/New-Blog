const mongoose = require('mongoose');
const {
  DIRECT_CALL_STATUSES,
  DIRECT_CALL_TERMINAL_REASONS,
} = require('./DirectCallSession');

const directCallTransitionSchema = new mongoose.Schema({
  transitionId: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
  },
  callSession: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'DirectCallSession',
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
  sequence: {
    type: Number,
    min: 0,
    required: true,
    immutable: true,
  },
  fromStatus: {
    type: String,
    enum: [...DIRECT_CALL_STATUSES, null],
    default: null,
    immutable: true,
  },
  toStatus: {
    type: String,
    enum: DIRECT_CALL_STATUSES,
    required: true,
    immutable: true,
  },
  reason: {
    type: String,
    enum: DIRECT_CALL_TERMINAL_REASONS,
    default: 'none',
    immutable: true,
  },
  actorRole: {
    type: String,
    enum: ['system', 'caller', 'receiver'],
    required: true,
    immutable: true,
  },
  actor: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
    immutable: true,
  },
  actorDeviceIdHash: {
    type: String,
    default: null,
    select: false,
    immutable: true,
  },
  occurredAt: {
    type: Date,
    default: Date.now,
    immutable: true,
  },
}, {
  timestamps: { createdAt: true, updatedAt: false },
  minimize: true,
});

directCallTransitionSchema.index(
  { transitionId: 1 },
  { unique: true, name: 'direct_call_transition_id_unique' }
);
directCallTransitionSchema.index(
  { callSession: 1, sequence: 1 },
  { unique: true, name: 'direct_call_transition_sequence_unique' }
);
directCallTransitionSchema.index(
  { callSession: 1, occurredAt: 1, _id: 1 },
  { name: 'direct_call_transition_timeline_idx' }
);

module.exports = mongoose.model('DirectCallTransition', directCallTransitionSchema);
