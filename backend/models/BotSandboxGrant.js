const mongoose = require('mongoose');

const botSandboxGrantSchema = new mongoose.Schema({
  grantId: {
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
  targetType: {
    type: String,
    enum: ['user', 'conversation'],
    required: true,
    immutable: true,
  },
  targetUser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: undefined,
    immutable: true,
    select: false,
  },
  targetConversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    default: undefined,
    immutable: true,
  },
  status: {
    type: String,
    enum: ['active', 'revoked'],
    default: 'active',
  },
  createdBy: {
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
  revokedAt: {
    type: Date,
    default: null,
  },
  expiresAt: {
    type: Date,
    required: true,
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

botSandboxGrantSchema.pre('validate', function validateTarget(next) {
  const hasUser = Boolean(this.targetUser);
  const hasConversation = Boolean(this.targetConversation);
  if (
    hasUser === hasConversation
    || (this.targetType === 'user' && !hasUser)
    || (this.targetType === 'conversation' && !hasConversation)
  ) {
    return next(new Error('A sandbox grant requires exactly one matching target'));
  }
  return next();
});

botSandboxGrantSchema.index(
  { grantId: 1 },
  { unique: true, name: 'bot_sandbox_grant_id_unique' }
);
botSandboxGrantSchema.index(
  { bot: 1, targetUser: 1 },
  {
    unique: true,
    name: 'bot_sandbox_user_grant_unique',
    partialFilterExpression: { targetUser: { $type: 'objectId' } },
  }
);
botSandboxGrantSchema.index(
  { bot: 1, targetConversation: 1 },
  {
    unique: true,
    name: 'bot_sandbox_conversation_grant_unique',
    partialFilterExpression: { targetConversation: { $type: 'objectId' } },
  }
);
botSandboxGrantSchema.index(
  { bot: 1, status: 1, expiresAt: 1, createdAt: -1, _id: -1 },
  { name: 'bot_sandbox_grant_bot_list_idx' }
);
botSandboxGrantSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'bot_sandbox_grant_retention_review_idx' }
);

module.exports = mongoose.model('BotSandboxGrant', botSandboxGrantSchema);
