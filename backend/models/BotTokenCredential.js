const mongoose = require('mongoose');
const { BOT_SCOPE_KEYS } = require('../utils/botPlatformTypes');

const botTokenCredentialSchema = new mongoose.Schema({
  tokenId: {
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
  label: {
    type: String,
    trim: true,
    minlength: 1,
    maxlength: 64,
    required: true,
  },
  tokenHash: {
    type: String,
    required: true,
    select: false,
  },
  tokenPrefix: {
    type: String,
    required: true,
    immutable: true,
    minlength: 12,
    maxlength: 64,
  },
  scopes: {
    type: [{
      type: String,
      enum: BOT_SCOPE_KEYS,
    }],
    required: true,
    validate: {
      validator: values => (
        Array.isArray(values)
        && values.length >= 1
        && values.length <= BOT_SCOPE_KEYS.length
        && new Set(values).size === values.length
      ),
      message: 'Token scopes must be unique, known, and bounded',
    },
  },
  status: {
    type: String,
    enum: ['active', 'rotated', 'revoked', 'expired'],
    default: 'active',
  },
  issuedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  revokedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  revokeReason: {
    type: String,
    trim: true,
    maxlength: 500,
    default: '',
    select: false,
  },
  rotatedFrom: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotTokenCredential',
    default: null,
    select: false,
  },
  rotatedTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'BotTokenCredential',
    default: null,
    select: false,
  },
  lastUsedAt: {
    type: Date,
    default: null,
  },
  expiresAt: {
    type: Date,
    required: true,
  },
  revokedAt: {
    type: Date,
    default: null,
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: false,
});

botTokenCredentialSchema.index(
  { tokenId: 1 },
  { unique: true, name: 'bot_token_id_unique' }
);
botTokenCredentialSchema.index(
  { tokenHash: 1 },
  { unique: true, name: 'bot_token_hash_unique' }
);
botTokenCredentialSchema.index(
  { bot: 1, status: 1, createdAt: -1, _id: -1 },
  { name: 'bot_token_list_idx' }
);
botTokenCredentialSchema.index(
  { status: 1, expiresAt: 1, _id: 1 },
  { name: 'bot_token_expiry_idx' }
);
botTokenCredentialSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'bot_token_retention_review_idx' }
);

module.exports = mongoose.model(
  'BotTokenCredential',
  botTokenCredentialSchema
);
