const mongoose = require('mongoose');

const channelDiscussionCommentSchema = new mongoose.Schema({
  thread: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ChannelPostDiscussionThread',
    required: true,
    immutable: true,
  },
  threadSequence: {
    type: Number,
    min: 1,
    required: true,
    immutable: true,
  },
  groupSequence: {
    type: Number,
    min: 1,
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
  author: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  encryptedContent: {
    type: String,
    required: true,
    select: false,
  },
  replyTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ChannelDiscussionComment',
    default: null,
    immutable: true,
  },
  deleted: {
    type: Boolean,
    default: false,
  },
  editedAt: {
    type: Date,
    default: null,
  },
  deletedAt: {
    type: Date,
    default: null,
  },
  deletedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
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

channelDiscussionCommentSchema.index(
  { thread: 1, threadSequence: 1 },
  { unique: true, name: 'channel_discussion_comment_sequence_unique' }
);
channelDiscussionCommentSchema.index(
  { thread: 1, threadSequence: -1, _id: -1 },
  { name: 'channel_discussion_comment_timeline_idx' }
);
channelDiscussionCommentSchema.index(
  { groupConversation: 1, groupSequence: 1 },
  { unique: true, name: 'channel_discussion_comment_group_sequence_unique' }
);
channelDiscussionCommentSchema.index(
  { author: 1, createdAt: -1, _id: -1 },
  { name: 'channel_discussion_comment_author_idx' }
);
channelDiscussionCommentSchema.index(
  { replyTo: 1, createdAt: 1, _id: 1 },
  {
    name: 'channel_discussion_comment_replies_idx',
    partialFilterExpression: { replyTo: { $type: 'objectId' } },
  }
);

module.exports = mongoose.model(
  'ChannelDiscussionComment',
  channelDiscussionCommentSchema
);
