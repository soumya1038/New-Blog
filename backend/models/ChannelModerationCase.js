const mongoose = require('mongoose');
const {
  CHANNEL_CASE_STATUSES,
  CHANNEL_ENFORCEMENT_OUTCOMES,
  CHANNEL_REPORT_CATEGORIES,
} = require('../utils/channelModerationTypes');

const evidenceSchema = new mongoose.Schema({
  messageType: { type: String, trim: true, maxlength: 32, default: '' },
  messageCreatedAt: { type: Date, default: null },
  identityMode: {
    type: String,
    enum: ['channel', 'administrator', ''],
    default: '',
  },
}, { _id: false });

const channelModerationCaseSchema = new mongoose.Schema({
  caseKey: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
    minlength: 36,
    maxlength: 36,
  },
  kind: {
    type: String,
    enum: ['user_report', 'copyright_claim'],
    required: true,
    immutable: true,
  },
  channel: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Channel',
    required: true,
    immutable: true,
  },
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  submitter: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  respondentOwner: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    select: false,
    immutable: true,
  },
  subjectType: {
    type: String,
    enum: ['channel', 'post'],
    required: true,
    immutable: true,
  },
  subjectMessage: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    default: null,
    immutable: true,
  },
  subjectPostNumber: {
    type: Number,
    min: 1,
    default: null,
    immutable: true,
  },
  category: {
    type: String,
    enum: CHANNEL_REPORT_CATEGORIES,
    required: true,
    immutable: true,
  },
  rightsType: {
    type: String,
    enum: ['copyright', 'trademark', ''],
    default: '',
    immutable: true,
  },
  detailsEncrypted: {
    type: String,
    required: true,
    select: false,
  },
  contactEncrypted: {
    type: String,
    default: '',
    select: false,
  },
  rightsStatementEncrypted: {
    type: String,
    default: '',
    select: false,
  },
  counterNoticeEncrypted: {
    type: String,
    default: '',
    select: false,
  },
  counteredAt: {
    type: Date,
    default: null,
  },
  counteredBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  goodFaithConfirmed: {
    type: Boolean,
    default: false,
    immutable: true,
  },
  accuracyConfirmed: {
    type: Boolean,
    default: false,
    immutable: true,
  },
  authorityConfirmed: {
    type: Boolean,
    default: false,
    immutable: true,
  },
  evidence: {
    type: evidenceSchema,
    default: () => ({}),
    immutable: true,
  },
  dedupeKey: {
    type: String,
    required: true,
    select: false,
    immutable: true,
  },
  status: {
    type: String,
    enum: CHANNEL_CASE_STATUSES,
    default: 'open',
  },
  outcome: {
    type: String,
    enum: CHANNEL_ENFORCEMENT_OUTCOMES,
    default: 'none',
  },
  assignedTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  decisionReasonEncrypted: {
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
    select: false,
  },
  legalHold: {
    type: Boolean,
    default: false,
  },
  legalHoldSetAt: {
    type: Date,
    default: null,
  },
  legalHoldSetBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  legalHoldReasonEncrypted: {
    type: String,
    default: '',
    select: false,
  },
  retentionReviewAt: {
    type: Date,
    required: true,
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

channelModerationCaseSchema.index(
  { caseKey: 1 },
  { unique: true, name: 'channel_moderation_case_key_unique' }
);
channelModerationCaseSchema.index(
  { submitter: 1, dedupeKey: 1 },
  {
    unique: true,
    name: 'channel_moderation_case_dedupe_unique',
    partialFilterExpression: { submitter: { $type: 'objectId' } },
  }
);
channelModerationCaseSchema.index(
  { kind: 1, status: 1, createdAt: 1, _id: 1 },
  { name: 'channel_moderation_case_review_queue_idx' }
);
channelModerationCaseSchema.index(
  { channel: 1, subjectMessage: 1, createdAt: -1, _id: -1 },
  { name: 'channel_moderation_case_subject_idx' }
);
channelModerationCaseSchema.index(
  { submitter: 1, createdAt: -1, _id: -1 },
  { name: 'channel_moderation_case_submitter_idx' }
);
channelModerationCaseSchema.index(
  { legalHold: 1, retentionReviewAt: 1, _id: 1 },
  { name: 'channel_moderation_case_retention_idx' }
);

module.exports = mongoose.model(
  'ChannelModerationCase',
  channelModerationCaseSchema
);
