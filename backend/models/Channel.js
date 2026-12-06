const mongoose = require('mongoose');

const channelSchema = new mongoose.Schema({
  key: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
    minlength: 36,
    maxlength: 36,
  },
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  owner: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  status: {
    type: String,
    enum: ['active', 'archived', 'deleted'],
    default: 'active',
  },
  accessMode: {
    type: String,
    enum: ['invite', 'request', 'open'],
    default: 'invite',
  },
  subscriberCount: {
    type: Number,
    min: 1,
    default: 1,
  },
  administratorCount: {
    type: Number,
    min: 1,
    default: 1,
  },
  postCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  lastPublishedAt: {
    type: Date,
    default: null,
  },
  signaturesEnabled: {
    type: Boolean,
    default: false,
  },
  showAuthorProfiles: {
    type: Boolean,
    default: false,
  },
  version: {
    type: Number,
    min: 0,
    default: 0,
  },
  deletedAt: {
    type: Date,
    default: null,
  },
}, {
  timestamps: true,
  minimize: true,
});

channelSchema.index(
  { key: 1 },
  { unique: true, name: 'channel_key_unique' }
);
channelSchema.index(
  { conversation: 1 },
  { unique: true, name: 'channel_conversation_unique' }
);
channelSchema.index(
  { owner: 1, status: 1, createdAt: -1, _id: -1 },
  { name: 'channel_owner_status_idx' }
);
channelSchema.index(
  { status: 1, createdAt: -1, _id: -1 },
  { name: 'channel_status_created_idx' }
);

module.exports = mongoose.model('Channel', channelSchema);
