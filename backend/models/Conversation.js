const mongoose = require('mongoose');

const retentionSchema = new mongoose.Schema({
  mode: {
    type: String,
    enum: ['inherit', 'keep', 'auto_delete'],
    default: 'inherit',
  },
  seconds: {
    type: Number,
    min: 1,
    default: null,
  },
  version: {
    type: Number,
    min: 0,
    default: 0,
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  updatedAt: {
    type: Date,
    default: null,
  },
}, { _id: false });

const conversationSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ['direct', 'group', 'saved', 'forum', 'channel', 'bot'],
    required: true,
    index: true,
  },
  status: {
    type: String,
    enum: ['active', 'archived', 'deleted'],
    default: 'active',
    index: true,
  },
  title: {
    type: String,
    trim: true,
    maxlength: 120,
    default: '',
  },
  description: {
    type: String,
    trim: true,
    maxlength: 1000,
    default: '',
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  owner: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  legacyGroup: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Group',
    default: null,
  },
  directKey: {
    type: String,
    trim: true,
    default: null,
    select: false,
  },
  visibility: {
    type: String,
    enum: ['private', 'public'],
    default: 'private',
  },
  publicUsername: {
    type: String,
    lowercase: true,
    trim: true,
    default: null,
  },
  publicUsernameSkeleton: {
    type: String,
    lowercase: true,
    trim: true,
    default: null,
  },
  historyVisibility: {
    type: String,
    enum: ['all', 'new_members'],
    default: 'all',
  },
  contentProtectionEnabled: {
    type: Boolean,
    default: false,
  },
  discoveryVersion: {
    type: Number,
    min: 0,
    default: 0,
  },
  discoveryUpdatedAt: {
    type: Date,
    default: null,
  },
  discoveryUpdatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  groupPinsVersion: {
    type: Number,
    min: 0,
    default: 0,
  },
  groupPinsCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  forumTopicCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  lastSequence: {
    type: Number,
    min: 0,
    default: 0,
  },
  retention: {
    type: retentionSchema,
    default: () => ({ mode: 'inherit', seconds: null }),
  },
  settings: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  deletedAt: {
    type: Date,
    default: null,
  },
}, {
  timestamps: true,
  minimize: true,
});

conversationSchema.index(
  { directKey: 1 },
  {
    unique: true,
    name: 'conversation_direct_key_unique',
    partialFilterExpression: { directKey: { $type: 'string' } },
  }
);
conversationSchema.index(
  { legacyGroup: 1 },
  {
    unique: true,
    name: 'conversation_legacy_group_unique',
    partialFilterExpression: { legacyGroup: { $type: 'objectId' } },
  }
);
conversationSchema.index({ type: 1, status: 1, updatedAt: -1, _id: -1 });
conversationSchema.index(
  { owner: 1, type: 1, status: 1 },
  { name: 'conversation_owner_type_status_idx' }
);
conversationSchema.index(
  { visibility: 1, type: 1, status: 1, updatedAt: -1, _id: -1 },
  { name: 'conversation_public_discovery_idx' }
);
conversationSchema.index(
  { publicUsername: 1 },
  {
    unique: true,
    name: 'conversation_public_username_projection_unique',
    partialFilterExpression: { publicUsername: { $type: 'string' } },
  }
);

module.exports = mongoose.model('Conversation', conversationSchema);
