const mongoose = require('mongoose');
const { GROUP_ADMIN_ACTION_TYPES } = require('../utils/groupAuditTypes');
const { GROUP_PERMISSION_KEYS } = require('../utils/groupPermissionTemplates');

const actionDataSchema = new mongoose.Schema({
  templateKey: { type: String, trim: true, maxlength: 64, default: '' },
  restrictedActions: {
    type: [{ type: String, enum: GROUP_PERMISSION_KEYS }],
    default: [],
  },
  until: { type: Date, default: null },
  visibility: { type: String, enum: ['private', 'public', ''], default: '' },
  username: { type: String, trim: true, maxlength: 32, default: '' },
  historyVisibility: {
    type: String,
    enum: ['all', 'new_members', ''],
    default: '',
  },
  contentProtectionEnabled: { type: Boolean, default: false },
  inviteFingerprint: { type: String, trim: true, maxlength: 12, default: '' },
  approvalRequired: { type: Boolean, default: false },
  reportStatus: {
    type: String,
    enum: ['open', 'reviewing', 'resolved', 'dismissed', 'withdrawn', ''],
    default: '',
  },
}, { _id: false });

const groupAdminActionSchema = new mongoose.Schema({
  actionId: {
    type: String,
    required: true,
    immutable: true,
  },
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
  type: {
    type: String,
    enum: GROUP_ADMIN_ACTION_TYPES,
    required: true,
    immutable: true,
  },
  actor: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  targetUser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    immutable: true,
  },
  subjectMessage: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    default: null,
    immutable: true,
  },
  subjectReport: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GroupContentReport',
    default: null,
    immutable: true,
  },
  data: {
    type: actionDataSchema,
    default: () => ({}),
    immutable: true,
  },
  privateReasonEncrypted: {
    type: String,
    default: '',
    select: false,
    immutable: true,
  },
  occurredAt: {
    type: Date,
    default: Date.now,
    immutable: true,
  },
  retentionReviewAt: {
    type: Date,
    required: true,
    immutable: true,
  },
}, {
  timestamps: { createdAt: true, updatedAt: false },
  minimize: true,
});

groupAdminActionSchema.index(
  { actionId: 1 },
  { unique: true, name: 'group_admin_action_id_unique' }
);
groupAdminActionSchema.index(
  { conversation: 1, occurredAt: -1, _id: -1 },
  { name: 'group_admin_action_timeline_idx' }
);
groupAdminActionSchema.index(
  { conversation: 1, targetUser: 1, occurredAt: -1, _id: -1 },
  { name: 'group_admin_action_target_timeline_idx' }
);
groupAdminActionSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'group_admin_action_retention_review_idx' }
);

module.exports = mongoose.model('GroupAdminAction', groupAdminActionSchema);
