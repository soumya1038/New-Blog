const mongoose = require('mongoose');

const groupCallRecordingSchema = new mongoose.Schema({
  recordingId: {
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
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  requestedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  status: {
    type: String,
    enum: [
      'consent_pending',
      'ready',
      'start_pending',
      'start_processing',
      'recording',
      'stop_pending',
      'stop_processing',
      'finalizing',
      'stopped',
      'cancelled',
      'failed',
      'delete_pending',
      'delete_processing',
      'deleted',
    ],
    default: 'consent_pending',
  },
  activeSlot: {
    type: String,
    enum: ['active', null],
    default: 'active',
  },
  consentPolicy: {
    type: String,
    enum: ['unanimous_active_participants'],
    default: 'unanimous_active_participants',
    immutable: true,
  },
  consentVersion: {
    type: String,
    required: true,
    immutable: true,
    trim: true,
    maxlength: 80,
  },
  requiredConsentCount: {
    type: Number,
    min: 1,
    required: true,
    immutable: true,
  },
  approvedConsentCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  declinedConsentCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  version: {
    type: Number,
    min: 0,
    default: 0,
  },
  providerEgressId: {
    type: String,
    trim: true,
    maxlength: 255,
    default: '',
    select: false,
  },
  storageProvider: {
    type: String,
    enum: ['s3'],
    default: 's3',
    immutable: true,
  },
  storageObjectKey: {
    type: String,
    trim: true,
    maxlength: 512,
    required: true,
    immutable: true,
    select: false,
  },
  storageStatus: {
    type: String,
    enum: ['pending', 'available', 'deletion_pending', 'deleted', 'failed'],
    default: 'pending',
  },
  requestedAt: {
    type: Date,
    required: true,
  },
  consentDeadlineAt: {
    type: Date,
    required: true,
  },
  startedAt: {
    type: Date,
    default: null,
  },
  stoppedAt: {
    type: Date,
    default: null,
  },
  stopRequestedAt: {
    type: Date,
    default: null,
  },
  deletionRequestedAt: {
    type: Date,
    default: null,
  },
  deletedAt: {
    type: Date,
    default: null,
  },
  operationAttempts: {
    type: Number,
    min: 0,
    default: 0,
  },
  operationKind: {
    type: String,
    enum: ['none', 'start', 'stop', 'finalize', 'delete'],
    default: 'none',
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

groupCallRecordingSchema.index(
  { recordingId: 1 },
  { unique: true, name: 'group_call_recording_id_unique' }
);
groupCallRecordingSchema.index(
  { callRoom: 1, activeSlot: 1 },
  {
    unique: true,
    name: 'group_call_recording_active_unique',
    partialFilterExpression: { activeSlot: 'active' },
  }
);
groupCallRecordingSchema.index(
  { callRoom: 1, requestedAt: -1, _id: -1 },
  { name: 'group_call_recording_room_history_idx' }
);
groupCallRecordingSchema.index(
  {
    status: 1,
    operationNextAttemptAt: 1,
    operationLeaseUntil: 1,
    _id: 1,
  },
  { name: 'group_call_recording_operation_due_idx' }
);
groupCallRecordingSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'group_call_recording_retention_idx' }
);

module.exports = mongoose.model('GroupCallRecording', groupCallRecordingSchema);
