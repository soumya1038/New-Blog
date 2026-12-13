const mongoose = require('mongoose');

const channelPostViewSchema = new mongoose.Schema({
  channel: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Channel',
    required: true,
    immutable: true,
  },
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  message: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    required: true,
    immutable: true,
  },
  viewer: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  source: {
    type: String,
    enum: ['channel', 'search', 'shared_link', 'discussion'],
    default: 'channel',
  },
  firstViewedAt: {
    type: Date,
    default: Date.now,
    immutable: true,
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: true,
});

channelPostViewSchema.index(
  { message: 1, viewer: 1 },
  { unique: true, name: 'channel_post_view_unique' }
);
channelPostViewSchema.index(
  { channel: 1, viewer: 1, firstViewedAt: -1, _id: -1 },
  { name: 'channel_post_view_viewer_idx' }
);
channelPostViewSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'channel_post_view_retention_review_idx' }
);

module.exports = mongoose.model('ChannelPostView', channelPostViewSchema);
