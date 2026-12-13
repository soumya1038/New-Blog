const mongoose = require('mongoose');

const BOT_REPORT_CATEGORIES = Object.freeze([
  'spam',
  'scam',
  'impersonation',
  'harmful_content',
  'illegal_content',
  'privacy',
  'other',
]);

const botReportSchema = new mongoose.Schema({
  reportId: {
    type: String,
    required: true,
    immutable: true,
  },
  bot: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotAccount',
    required: true,
    immutable: true,
  },
  reporter: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
    select: false,
  },
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    default: null,
    immutable: true,
  },
  message: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    default: null,
    immutable: true,
  },
  category: {
    type: String,
    enum: BOT_REPORT_CATEGORIES,
    required: true,
    immutable: true,
  },
  detailsEncrypted: {
    type: String,
    required: true,
    select: false,
  },
  dedupeKey: {
    type: String,
    required: true,
    immutable: true,
    select: false,
  },
  status: {
    type: String,
    enum: ['open', 'reviewing', 'actioned', 'dismissed'],
    default: 'open',
  },
  botAction: {
    type: String,
    enum: ['none', 'suspend', 'restore'],
    default: 'none',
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
  minimize: false,
});

botReportSchema.index(
  { reportId: 1 },
  { unique: true, name: 'bot_report_id_unique' }
);
botReportSchema.index(
  { reporter: 1, dedupeKey: 1 },
  { unique: true, name: 'bot_report_window_dedupe_unique' }
);
botReportSchema.index(
  { status: 1, createdAt: 1, _id: 1 },
  { name: 'bot_report_review_queue_idx' }
);
botReportSchema.index(
  { bot: 1, status: 1, createdAt: -1, _id: -1 },
  { name: 'bot_report_bot_timeline_idx' }
);
botReportSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'bot_report_retention_review_idx' }
);

module.exports = mongoose.model('BotReport', botReportSchema);
module.exports.BOT_REPORT_CATEGORIES = BOT_REPORT_CATEGORIES;
