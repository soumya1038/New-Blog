const mongoose = require('mongoose');

const conversationGroupPolicySchema = new mongoose.Schema({
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  legacyGroup: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Group',
    required: true,
    immutable: true,
  },
  version: { type: Number, min: 0, default: 0 },
  slowModeSeconds: { type: Number, min: 0, max: 86400, default: 0 },
  floodWindowSeconds: { type: Number, min: 1, max: 3600, default: 10 },
  floodMaxMessages: { type: Number, min: 0, max: 1000, default: 0 },
  newMemberRestrictionSeconds: {
    type: Number,
    min: 0,
    max: 30 * 24 * 60 * 60,
    default: 0,
  },
  newMembersCanSendLinks: { type: Boolean, default: true },
  newMembersCanSendMedia: { type: Boolean, default: true },
  linkMode: {
    type: String,
    enum: ['allow', 'block_all', 'allowlist', 'blocklist'],
    default: 'allow',
  },
  minimumAccountAgeSeconds: {
    type: Number,
    min: 0,
    max: 365 * 24 * 60 * 60,
    default: 0,
  },
  requireVerifiedToPost: { type: Boolean, default: false },
  blockGuestPosting: { type: Boolean, default: false },
  reviewUnverifiedLinks: { type: Boolean, default: false },
  adminBypass: { type: Boolean, default: true },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  policyUpdatedAt: { type: Date, default: null },
}, { timestamps: true });

conversationGroupPolicySchema.index(
  { conversation: 1 },
  { unique: true, name: 'conversation_group_policy_unique' }
);
conversationGroupPolicySchema.index(
  { legacyGroup: 1 },
  { unique: true, name: 'conversation_group_policy_legacy_group_unique' }
);

module.exports = mongoose.model('ConversationGroupPolicy', conversationGroupPolicySchema);
