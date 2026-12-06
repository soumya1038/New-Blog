const mongoose = require('mongoose');

const channelDiscussionCommentRevisionSchema = new mongoose.Schema({
  thread: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ChannelPostDiscussionThread',
    required: true,
    immutable: true,
  },
  comment: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ChannelDiscussionComment',
    required: true,
    immutable: true,
  },
  version: {
    type: Number,
    min: 1,
    required: true,
    immutable: true,
  },
  previousEncryptedContent: {
    type: String,
    required: true,
    select: false,
  },
  editedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  reason: {
    type: String,
    enum: ['author_edit', 'author_delete', 'moderation', 'account_deletion'],
    required: true,
  },
}, {
  timestamps: true,
  minimize: true,
});

channelDiscussionCommentRevisionSchema.index(
  { comment: 1, version: 1 },
  { unique: true, name: 'channel_discussion_comment_revision_unique' }
);
channelDiscussionCommentRevisionSchema.index(
  { thread: 1, createdAt: -1, _id: -1 },
  { name: 'channel_discussion_revision_thread_idx' }
);

module.exports = mongoose.model(
  'ChannelDiscussionCommentRevision',
  channelDiscussionCommentRevisionSchema
);
