const mongoose = require('mongoose');
const { GROUP_REPORT_CATEGORIES } = require('../utils/groupAuditTypes');

const evidenceSchema = new mongoose.Schema({
  messageType: { type: String, trim: true, maxlength: 32, default: '' },
  messageCreatedAt: { type: Date, default: null },
  messageSender: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
}, { _id: false });

const groupContentReportSchema = new mongoose.Schema({
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
  },
  legacyGroup: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Group',
    required: true,
  },
  reporter: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  subjectType: {
    type: String,
    enum: ['group', 'member', 'message'],
    required: true,
  },
  subjectUser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  subjectMessage: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    default: null,
  },
  category: {
    type: String,
    enum: GROUP_REPORT_CATEGORIES,
    required: true,
  },
  detailsEncrypted: {
    type: String,
    default: '',
    select: false,
  },
  evidence: {
    type: evidenceSchema,
    default: () => ({}),
  },
  dedupeKey: {
    type: String,
    required: true,
    select: false,
  },
  status: {
    type: String,
    enum: ['open', 'reviewing', 'resolved', 'dismissed', 'withdrawn'],
    default: 'open',
  },
  assignedTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  resolutionReasonEncrypted: {
    type: String,
    default: '',
    select: false,
  },
  decidedAt: {
    type: Date,
    default: null,
  },
  decidedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  version: {
    type: Number,
    min: 0,
    default: 0,
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: true,
});

groupContentReportSchema.index(
  { reporter: 1, dedupeKey: 1 },
  { unique: true, name: 'group_report_window_dedupe_unique' }
);
groupContentReportSchema.index(
  { conversation: 1, status: 1, createdAt: 1, _id: 1 },
  { name: 'group_report_review_queue_idx' }
);
groupContentReportSchema.index(
  { reporter: 1, status: 1, createdAt: -1, _id: -1 },
  { name: 'group_report_reporter_timeline_idx' }
);
groupContentReportSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'group_report_retention_review_idx' }
);

module.exports = mongoose.model('GroupContentReport', groupContentReportSchema);
