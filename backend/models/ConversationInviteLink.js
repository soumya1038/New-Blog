const mongoose = require('mongoose');

const conversationInviteLinkSchema = new mongoose.Schema({
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
  },
  tokenHash: {
    type: String,
    required: true,
    select: false,
  },
  fingerprint: {
    type: String,
    required: true,
    minlength: 6,
    maxlength: 12,
  },
  name: {
    type: String,
    trim: true,
    maxlength: 80,
    default: '',
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  approvalRequired: {
    type: Boolean,
    default: false,
  },
  expiresAt: {
    type: Date,
    default: null,
  },
  maxUses: {
    type: Number,
    min: 1,
    default: null,
  },
  useCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  status: {
    type: String,
    enum: ['active', 'revoked'],
    default: 'active',
  },
  revokedAt: {
    type: Date,
    default: null,
  },
  revokedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  lastUsedAt: {
    type: Date,
    default: null,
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

conversationInviteLinkSchema.index(
  { tokenHash: 1 },
  { unique: true, name: 'conversation_invite_token_hash_unique' }
);
conversationInviteLinkSchema.index(
  { conversation: 1, status: 1, createdAt: -1, _id: -1 },
  { name: 'conversation_invite_admin_list_idx' }
);
conversationInviteLinkSchema.index(
  { conversation: 1, createdBy: 1, createdAt: -1, _id: -1 },
  { name: 'conversation_invite_creator_list_idx' }
);
conversationInviteLinkSchema.index(
  { status: 1, expiresAt: 1, _id: 1 },
  { name: 'conversation_invite_expiry_idx' }
);

module.exports = mongoose.model('ConversationInviteLink', conversationInviteLinkSchema);
