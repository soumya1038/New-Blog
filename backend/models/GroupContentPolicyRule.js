const mongoose = require('mongoose');

const groupContentPolicyRuleSchema = new mongoose.Schema({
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
  kind: {
    type: String,
    enum: ['keyword', 'domain'],
    required: true,
    immutable: true,
  },
  action: {
    type: String,
    enum: ['allow', 'block', 'review'],
    required: true,
  },
  valueHash: {
    type: String,
    match: /^[a-f0-9]{64}$/,
    required: true,
    select: false,
    immutable: true,
  },
  valueEncrypted: {
    type: String,
    required: true,
    select: false,
    immutable: true,
  },
  status: {
    type: String,
    enum: ['active', 'disabled'],
    default: 'active',
  },
  version: { type: Number, min: 0, default: 0 },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
}, { timestamps: true });

groupContentPolicyRuleSchema.index(
  { conversation: 1, kind: 1, valueHash: 1 },
  {
    unique: true,
    name: 'group_content_policy_rule_active_unique',
    partialFilterExpression: { status: 'active' },
  }
);
groupContentPolicyRuleSchema.index(
  { conversation: 1, status: 1, kind: 1, createdAt: 1, _id: 1 },
  { name: 'group_content_policy_rule_list_idx' }
);

module.exports = mongoose.model('GroupContentPolicyRule', groupContentPolicyRuleSchema);
