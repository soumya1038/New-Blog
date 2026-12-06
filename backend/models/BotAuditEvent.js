const mongoose = require('mongoose');
const { BOT_AUDIT_ACTIONS } = require('../utils/botPlatformTypes');

const botAuditEventSchema = new mongoose.Schema({
  eventId: {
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
  action: {
    type: String,
    enum: BOT_AUDIT_ACTIONS,
    required: true,
    immutable: true,
  },
  actorUser: {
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
  membershipId: {
    type: String,
    trim: true,
    maxlength: 36,
    default: '',
  },
  tokenId: {
    type: String,
    trim: true,
    maxlength: 36,
    default: '',
  },
  tokenPrefix: {
    type: String,
    trim: true,
    maxlength: 64,
    default: '',
  },
  previousState: {
    type: String,
    trim: true,
    maxlength: 120,
    default: '',
  },
  nextState: {
    type: String,
    trim: true,
    maxlength: 120,
    default: '',
  },
  reason: {
    type: String,
    trim: true,
    maxlength: 500,
    default: '',
    select: false,
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: false,
});

botAuditEventSchema.index(
  { eventId: 1 },
  { unique: true, name: 'bot_audit_event_id_unique' }
);
botAuditEventSchema.index(
  { bot: 1, createdAt: -1, _id: -1 },
  { name: 'bot_audit_timeline_idx' }
);
botAuditEventSchema.index(
  { tokenId: 1, createdAt: -1, _id: -1 },
  {
    name: 'bot_audit_token_trace_idx',
    partialFilterExpression: { tokenId: { $type: 'string' } },
  }
);
botAuditEventSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'bot_audit_retention_review_idx' }
);

module.exports = mongoose.model('BotAuditEvent', botAuditEventSchema);
