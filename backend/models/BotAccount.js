const mongoose = require('mongoose');
const { BOT_SCOPE_KEYS } = require('../utils/botPlatformTypes');

const botAccountSchema = new mongoose.Schema({
  botId: {
    type: String,
    required: true,
    immutable: true,
  },
  username: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
    minlength: 5,
    maxlength: 32,
  },
  displayName: {
    type: String,
    required: true,
    trim: true,
    minlength: 1,
    maxlength: 64,
  },
  description: {
    type: String,
    trim: true,
    maxlength: 512,
    default: '',
  },
  owner: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  environment: {
    type: String,
    enum: ['test', 'production'],
    default: 'test',
  },
  status: {
    type: String,
    enum: ['active', 'suspended', 'deleted'],
    default: 'active',
  },
  suspensionReason: {
    type: String,
    trim: true,
    maxlength: 500,
    default: '',
    select: false,
  },
  suspensionSource: {
    type: String,
    enum: ['none', 'owner', 'policy'],
    default: 'none',
  },
  suspendedAt: {
    type: Date,
    default: null,
  },
  deletedAt: {
    type: Date,
    default: null,
  },
  privacyMode: {
    type: String,
    enum: ['enabled', 'disabled'],
    default: 'enabled',
  },
  updateDeliveryMode: {
    type: String,
    enum: ['polling', 'webhook'],
    default: 'polling',
  },
  allowedScopes: {
    type: [{
      type: String,
      enum: BOT_SCOPE_KEYS,
    }],
    default: ['updates:read'],
    validate: {
      validator: values => (
        Array.isArray(values)
        && values.length >= 1
        && values.length <= BOT_SCOPE_KEYS.length
        && new Set(values).size === values.length
      ),
      message: 'Bot scopes must be unique, known, and bounded',
    },
  },
  verificationStatus: {
    type: String,
    enum: ['unverified', 'pending', 'verified', 'rejected'],
    default: 'unverified',
  },
  verificationReason: {
    type: String,
    trim: true,
    maxlength: 500,
    default: '',
    select: false,
  },
  verifiedAt: {
    type: Date,
    default: null,
  },
  verifiedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  reviewStatus: {
    type: String,
    enum: ['not_submitted', 'pending', 'approved', 'rejected'],
    default: 'not_submitted',
  },
  reviewReason: {
    type: String,
    trim: true,
    maxlength: 500,
    default: '',
    select: false,
  },
  reviewSubmittedAt: {
    type: Date,
    default: null,
  },
  reviewedAt: {
    type: Date,
    default: null,
  },
  reviewedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  quotas: {
    requestsPerMinute: {
      type: Number,
      min: 1,
      max: 10000,
      required: true,
    },
    updatesPerMinute: {
      type: Number,
      min: 1,
      max: 10000,
      required: true,
    },
    messagesPerMinute: {
      type: Number,
      min: 1,
      max: 10000,
      required: true,
    },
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

botAccountSchema.index(
  { botId: 1 },
  { unique: true, name: 'bot_account_id_unique' }
);
botAccountSchema.index(
  { username: 1 },
  { unique: true, name: 'bot_account_username_unique' }
);
botAccountSchema.index(
  { owner: 1, status: 1, createdAt: -1, _id: -1 },
  { name: 'bot_account_owner_list_idx' }
);
botAccountSchema.index(
  { status: 1, environment: 1, createdAt: -1, _id: -1 },
  { name: 'bot_account_status_environment_idx' }
);
botAccountSchema.index(
  { environment: 1, reviewStatus: 1, createdAt: 1, _id: 1 },
  { name: 'bot_account_review_queue_idx' }
);
botAccountSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'bot_account_retention_review_idx' }
);

module.exports = mongoose.model('BotAccount', botAccountSchema);
