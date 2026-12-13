const mongoose = require('mongoose');

const groupCallRecordingConsentSchema = new mongoose.Schema({
  consentId: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
  },
  recording: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GroupCallRecording',
    required: true,
    immutable: true,
  },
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
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  participant: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GroupCallParticipant',
    default: null,
    select: false,
  },
  status: {
    type: String,
    enum: ['pending', 'approved', 'declined', 'revoked'],
    default: 'pending',
  },
  noticeVersion: {
    type: String,
    required: true,
    immutable: true,
    trim: true,
    maxlength: 80,
  },
  version: {
    type: Number,
    min: 0,
    default: 0,
  },
  respondedAt: {
    type: Date,
    default: null,
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: true,
});

groupCallRecordingConsentSchema.index(
  { consentId: 1 },
  { unique: true, name: 'group_call_recording_consent_id_unique' }
);
groupCallRecordingConsentSchema.index(
  { recording: 1, user: 1 },
  {
    unique: true,
    name: 'group_call_recording_consent_user_unique',
    partialFilterExpression: { user: { $type: 'objectId' } },
  }
);
groupCallRecordingConsentSchema.index(
  { user: 1, status: 1, createdAt: -1, _id: -1 },
  {
    name: 'group_call_recording_consent_user_history_idx',
    partialFilterExpression: { user: { $type: 'objectId' } },
  }
);
groupCallRecordingConsentSchema.index(
  { recording: 1, status: 1, createdAt: 1, _id: 1 },
  { name: 'group_call_recording_consent_status_idx' }
);
groupCallRecordingConsentSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'group_call_recording_consent_retention_idx' }
);

module.exports = mongoose.model(
  'GroupCallRecordingConsent',
  groupCallRecordingConsentSchema
);
