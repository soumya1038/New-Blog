const mongoose = require('mongoose');

const directCallDiagnosticSubmissionSchema = new mongoose.Schema({
  submissionId: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
  },
  clientSubmissionId: {
    type: String,
    required: true,
    immutable: true,
    trim: true,
    maxlength: 128,
  },
  payloadHash: {
    type: String,
    required: true,
    immutable: true,
    select: false,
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
  submittedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    select: false,
  },
  consentVersion: {
    type: String,
    required: true,
    immutable: true,
    trim: true,
    maxlength: 64,
  },
  clientPlatform: {
    type: String,
    enum: ['web', 'android', 'ios', 'desktop', 'unknown'],
    default: 'unknown',
    immutable: true,
  },
  appVersion: {
    type: String,
    trim: true,
    maxlength: 40,
    default: '',
    immutable: true,
  },
  region: {
    type: String,
    trim: true,
    maxlength: 32,
    default: '',
    immutable: true,
  },
  networkType: {
    type: String,
    enum: ['wifi', 'cellular', 'wired', 'other', 'unknown'],
    default: 'unknown',
    immutable: true,
  },
  selectedCandidateType: {
    type: String,
    enum: ['host', 'srflx', 'prflx', 'relay', 'unknown'],
    default: 'unknown',
    immutable: true,
  },
  relayTransport: {
    type: String,
    enum: ['udp', 'tcp', 'tls', 'unknown'],
    default: 'unknown',
    immutable: true,
  },
  setupDurationMs: {
    type: Number,
    min: 0,
    max: 300000,
    default: 0,
    immutable: true,
  },
  reconnectCount: {
    type: Number,
    min: 0,
    max: 100,
    default: 0,
    immutable: true,
  },
  roundTripTimeMs: {
    type: Number,
    min: 0,
    max: 60000,
    default: 0,
    immutable: true,
  },
  jitterMs: {
    type: Number,
    min: 0,
    max: 60000,
    default: 0,
    immutable: true,
  },
  packetLossPercent: {
    type: Number,
    min: 0,
    max: 100,
    default: 0,
    immutable: true,
  },
  diagnosticNoteEncrypted: {
    type: String,
    default: '',
    select: false,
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

directCallDiagnosticSubmissionSchema.index(
  { submissionId: 1 },
  { unique: true, name: 'direct_call_diagnostic_id_unique' }
);
directCallDiagnosticSubmissionSchema.index(
  { submittedBy: 1, clientSubmissionId: 1 },
  { unique: true, name: 'direct_call_diagnostic_client_id_unique' }
);
directCallDiagnosticSubmissionSchema.index(
  { callSession: 1, submittedBy: 1 },
  { unique: true, name: 'direct_call_diagnostic_participant_unique' }
);
directCallDiagnosticSubmissionSchema.index(
  { createdAt: -1, _id: -1 },
  { name: 'direct_call_diagnostic_timeline_idx' }
);
directCallDiagnosticSubmissionSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'direct_call_diagnostic_retention_idx' }
);

module.exports = mongoose.model(
  'DirectCallDiagnosticSubmission',
  directCallDiagnosticSubmissionSchema
);
