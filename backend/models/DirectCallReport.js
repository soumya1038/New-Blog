const mongoose = require('mongoose');

const DIRECT_CALL_REPORT_CATEGORIES = Object.freeze([
  'harassment',
  'spam',
  'impersonation',
  'privacy',
  'unsafe_behavior',
  'other',
]);

const directCallReportSchema = new mongoose.Schema({
  reportId: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
  },
  clientReportId: {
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
  reporter: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    select: false,
  },
  reportedUser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  category: {
    type: String,
    enum: DIRECT_CALL_REPORT_CATEGORIES,
    required: true,
    immutable: true,
  },
  detailsEncrypted: {
    type: String,
    required: true,
    select: false,
  },
  status: {
    type: String,
    enum: ['open', 'reviewing', 'resolved', 'dismissed', 'withdrawn'],
    default: 'open',
  },
  version: {
    type: Number,
    min: 0,
    default: 0,
  },
  reviewer: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  resolutionEncrypted: {
    type: String,
    default: '',
    select: false,
  },
  decidedAt: {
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

directCallReportSchema.index(
  { reportId: 1 },
  { unique: true, name: 'direct_call_report_id_unique' }
);
directCallReportSchema.index(
  { reporter: 1, clientReportId: 1 },
  { unique: true, name: 'direct_call_report_client_id_unique' }
);
directCallReportSchema.index(
  { reporter: 1, callSession: 1 },
  { unique: true, name: 'direct_call_reporter_session_unique' }
);
directCallReportSchema.index(
  { status: 1, createdAt: 1, _id: 1 },
  { name: 'direct_call_report_review_queue_idx' }
);
directCallReportSchema.index(
  { callSession: 1, createdAt: -1, _id: -1 },
  { name: 'direct_call_report_session_idx' }
);
directCallReportSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'direct_call_report_retention_idx' }
);

module.exports = mongoose.model('DirectCallReport', directCallReportSchema);
module.exports.DIRECT_CALL_REPORT_CATEGORIES = DIRECT_CALL_REPORT_CATEGORIES;
