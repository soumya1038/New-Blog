const mongoose = require('mongoose');

const channelPostDiscussionThreadSchema = new mongoose.Schema({
  key: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
    minlength: 36,
    maxlength: 36,
  },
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
  sourceMessage: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    required: true,
    immutable: true,
  },
  postNumber: {
    type: Number,
    min: 1,
    required: true,
    immutable: true,
  },
  discussionLink: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ChannelDiscussionLink',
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
    enum: ['open', 'closed'],
    default: 'open',
  },
  commentCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  lastCommentAt: {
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

channelPostDiscussionThreadSchema.index(
  { key: 1 },
  { unique: true, name: 'channel_discussion_thread_key_unique' }
);
channelPostDiscussionThreadSchema.index(
  { sourceMessage: 1 },
  { unique: true, name: 'channel_post_discussion_thread_unique' }
);
channelPostDiscussionThreadSchema.index(
  { channel: 1, postNumber: 1 },
  { unique: true, name: 'channel_post_discussion_number_unique' }
);
channelPostDiscussionThreadSchema.index(
  { group: 1, lastCommentAt: -1, _id: -1 },
  { name: 'channel_discussion_group_activity_idx' }
);

module.exports = mongoose.model(
  'ChannelPostDiscussionThread',
  channelPostDiscussionThreadSchema
);
