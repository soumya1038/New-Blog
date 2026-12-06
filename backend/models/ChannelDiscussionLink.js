const mongoose = require('mongoose');

const channelDiscussionLinkSchema = new mongoose.Schema({
  channel: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Channel',
    required: true,
    immutable: true,
  },
  channelConversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  group: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Group',
    required: true,
    immutable: true,
  },
  groupConversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  status: {
    type: String,
    enum: ['active', 'unlinked'],
    default: 'active',
  },
  linkedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  linkedAt: {
    type: Date,
    default: Date.now,
  },
  unlinkedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  unlinkedAt: {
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

channelDiscussionLinkSchema.index(
  { channel: 1, status: 1 },
  {
    unique: true,
    name: 'channel_active_discussion_unique',
    partialFilterExpression: { status: 'active' },
  }
);
channelDiscussionLinkSchema.index(
  { group: 1, status: 1 },
  {
    unique: true,
    name: 'group_active_channel_discussion_unique',
    partialFilterExpression: { status: 'active' },
  }
);
channelDiscussionLinkSchema.index(
  { channelConversation: 1, createdAt: -1, _id: -1 },
  { name: 'channel_discussion_link_history_idx' }
);
channelDiscussionLinkSchema.index(
  { groupConversation: 1, createdAt: -1, _id: -1 },
  { name: 'group_discussion_link_history_idx' }
);

module.exports = mongoose.model('ChannelDiscussionLink', channelDiscussionLinkSchema);
