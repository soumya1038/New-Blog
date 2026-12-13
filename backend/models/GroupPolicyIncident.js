const mongoose = require('mongoose');

const POLICY_INCIDENT_SIGNALS = Object.freeze([
  'keyword_review',
  'domain_review',
  'unverified_link',
]);

const groupPolicyIncidentSchema = new mongoose.Schema({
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
  message: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    required: true,
    immutable: true,
  },
  sender: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  signals: {
    type: [{ type: String, enum: POLICY_INCIDENT_SIGNALS }],
    validate: {
      validator: values => (
        Array.isArray(values)
        && values.length > 0
        && values.length <= POLICY_INCIDENT_SIGNALS.length
        && new Set(values).size === values.length
      ),
      message: 'Policy incident signals must be unique known values',
    },
    required: true,
    immutable: true,
  },
  matchedRules: {
    type: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'GroupContentPolicyRule',
    }],
    default: [],
    validate: {
      validator: values => Array.isArray(values) && values.length <= 20,
      message: 'A policy incident can reference at most 20 rules',
    },
    immutable: true,
  },
  status: {
    type: String,
    enum: ['open', 'dismissed', 'actioned'],
    default: 'open',
  },
  resolutionReasonEncrypted: {
    type: String,
    default: '',
    select: false,
  },
  decidedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  decidedAt: { type: Date, default: null },
  version: { type: Number, min: 0, default: 0 },
  retentionReviewAt: { type: Date, required: true },
}, { timestamps: true });

groupPolicyIncidentSchema.index(
  { message: 1 },
  { unique: true, name: 'group_policy_incident_message_unique' }
);
groupPolicyIncidentSchema.index(
  { conversation: 1, status: 1, createdAt: 1, _id: 1 },
  { name: 'group_policy_incident_review_queue_idx' }
);
groupPolicyIncidentSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'group_policy_incident_retention_review_idx' }
);

module.exports = mongoose.model('GroupPolicyIncident', groupPolicyIncidentSchema);
module.exports.POLICY_INCIDENT_SIGNALS = POLICY_INCIDENT_SIGNALS;
