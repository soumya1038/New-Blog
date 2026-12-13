const mongoose = require('mongoose');
const { chatPermissionSchema } = require('./schemas/chatPermissionSchema');
const {
  GROUP_PERMISSION_KEYS,
  GROUP_PERMISSION_TEMPLATE_KEYS,
} = require('../utils/groupPermissionTemplates');

const conversationMemberSchema = new mongoose.Schema({
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  role: {
    type: String,
    enum: ['owner', 'admin', 'member', 'subscriber', 'bot'],
    default: 'member',
  },
  status: {
    type: String,
    enum: ['active', 'left', 'removed', 'banned'],
    default: 'active',
  },
  permissions: {
    type: chatPermissionSchema,
    default: () => ({}),
  },
  permissionTemplate: {
    type: String,
    enum: GROUP_PERMISSION_TEMPLATE_KEYS,
    default: 'member',
  },
  permissionVersion: {
    type: Number,
    min: 0,
    default: 0,
  },
  joinedAt: {
    type: Date,
    default: Date.now,
  },
  historyStartSequence: {
    type: Number,
    min: 0,
    default: 0,
  },
  leftAt: {
    type: Date,
    default: null,
  },
  restrictedUntil: {
    type: Date,
    default: null,
  },
  restrictedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  restrictedAt: {
    type: Date,
    default: null,
  },
  restrictedActions: {
    type: [{
      type: String,
      enum: GROUP_PERMISSION_KEYS,
    }],
    default: [],
    validate: {
      validator: values => (
        Array.isArray(values)
        && values.length <= GROUP_PERMISSION_KEYS.length
        && new Set(values).size === values.length
      ),
      message: 'Restricted actions must be unique known group permissions',
    },
  },
  restrictionReason: {
    type: String,
    trim: true,
    maxlength: 500,
    default: '',
  },
  notificationLevel: {
    type: String,
    enum: ['all', 'mentions', 'muted'],
    default: 'all',
  },
  mutedUntil: {
    type: Date,
    default: null,
  },
  mutedAt: {
    type: Date,
    default: null,
  },
  mutedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  muteReason: {
    type: String,
    trim: true,
    maxlength: 500,
    default: '',
  },
  bannedAt: {
    type: Date,
    default: null,
  },
  banUntil: {
    type: Date,
    default: null,
  },
  bannedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  banReason: {
    type: String,
    trim: true,
    maxlength: 500,
    default: '',
  },
  roleUpdatedAt: {
    type: Date,
    default: null,
  },
  roleUpdatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  moderationVersion: {
    type: Number,
    min: 0,
    default: 0,
  },
}, { timestamps: true });

conversationMemberSchema.index(
  { conversation: 1, user: 1 },
  { unique: true, name: 'conversation_member_unique' }
);
conversationMemberSchema.index({ user: 1, status: 1, updatedAt: -1, _id: -1 });
conversationMemberSchema.index({ conversation: 1, status: 1, role: 1, joinedAt: 1, _id: 1 });
conversationMemberSchema.index(
  { conversation: 1, status: 1, _id: 1 },
  { name: 'conversation_member_realtime_fanout_idx' }
);
conversationMemberSchema.index({
  conversation: 1,
  status: 1,
  restrictedUntil: 1,
  mutedUntil: 1,
  banUntil: 1,
}, { name: 'conversation_member_moderation_expiry_idx' });

module.exports = mongoose.model('ConversationMember', conversationMemberSchema);
