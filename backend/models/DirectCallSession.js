const mongoose = require('mongoose');

const DIRECT_CALL_STATUSES = Object.freeze([
  'ringing',
  'connecting',
  'active',
  'reconnecting',
  'completed',
  'missed',
  'rejected',
  'busy',
  'cancelled',
  'failed',
]);

const DIRECT_CALL_TERMINAL_REASONS = Object.freeze([
  'none',
  'receiver_offline',
  'participant_busy',
  'declined',
  'caller_cancelled',
  'ring_timeout',
  'hangup',
  'setup_failed',
  'network_failure',
  'account_deleted',
]);

const directCallSessionSchema = new mongoose.Schema({
  callId: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
  },
  clientCallId: {
    type: String,
    required: true,
    immutable: true,
    trim: true,
    maxlength: 128,
  },
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  caller: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  receiver: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  type: {
    type: String,
    enum: ['audio', 'video'],
    required: true,
    immutable: true,
  },
  status: {
    type: String,
    enum: DIRECT_CALL_STATUSES,
    required: true,
  },
  terminalReason: {
    type: String,
    enum: DIRECT_CALL_TERMINAL_REASONS,
    default: 'none',
  },
  version: {
    type: Number,
    min: 0,
    default: 0,
  },
  initiatedByDeviceHash: {
    type: String,
    required: true,
    immutable: true,
    select: false,
  },
  acceptedByDeviceHash: {
    type: String,
    default: null,
    select: false,
  },
  endedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  endedByDeviceHash: {
    type: String,
    default: null,
    select: false,
  },
  ringingAt: {
    type: Date,
    default: Date.now,
    immutable: true,
  },
  ringExpiresAt: {
    type: Date,
    default: null,
  },
  acceptedAt: {
    type: Date,
    default: null,
  },
  connectedAt: {
    type: Date,
    default: null,
  },
  reconnectStartedAt: {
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
  lastTransitionAt: {
    type: Date,
    default: Date.now,
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
  deletedBy: {
    type: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    }],
    default: [],
    select: false,
  },
}, {
  timestamps: true,
  minimize: true,
});

directCallSessionSchema.index(
  { callId: 1 },
  { unique: true, name: 'direct_call_id_unique' }
);
directCallSessionSchema.index(
  { caller: 1, clientCallId: 1 },
  { unique: true, name: 'direct_call_caller_client_id_unique' }
);
directCallSessionSchema.index(
  { conversation: 1, createdAt: -1, _id: -1 },
  { name: 'direct_call_conversation_timeline_idx' }
);
directCallSessionSchema.index(
  { caller: 1, createdAt: -1, _id: -1 },
  { name: 'direct_call_caller_timeline_idx' }
);
directCallSessionSchema.index(
  { receiver: 1, createdAt: -1, _id: -1 },
  { name: 'direct_call_receiver_timeline_idx' }
);
directCallSessionSchema.index(
  { status: 1, ringExpiresAt: 1, _id: 1 },
  { name: 'direct_call_ringing_expiry_idx' }
);
directCallSessionSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'direct_call_retention_review_idx' }
);

module.exports = mongoose.model('DirectCallSession', directCallSessionSchema);
module.exports.DIRECT_CALL_STATUSES = DIRECT_CALL_STATUSES;
module.exports.DIRECT_CALL_TERMINAL_REASONS = DIRECT_CALL_TERMINAL_REASONS;
