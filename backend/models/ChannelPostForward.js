const mongoose = require('mongoose');

const channelPostForwardSchema = new mongoose.Schema({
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
  sourceMessage: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    required: true,
    immutable: true,
  },
  sourcePostNumber: {
    type: Number,
    min: 1,
    required: true,
    immutable: true,
  },
  destinationMessage: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    required: true,
    immutable: true,
  },
  destinationConversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  forwardedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
    select: false,
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: true,
});

channelPostForwardSchema.index(
  { sourceMessage: 1, destinationMessage: 1 },
  { unique: true, name: 'channel_post_forward_destination_unique' }
);
channelPostForwardSchema.index(
  { channel: 1, createdAt: -1, _id: -1 },
  { name: 'channel_post_forward_analytics_idx' }
);
channelPostForwardSchema.index(
  { forwardedBy: 1, createdAt: -1, _id: -1 },
  { name: 'channel_post_forward_actor_idx' }
);
channelPostForwardSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'channel_post_forward_retention_review_idx' }
);

module.exports = mongoose.model('ChannelPostForward', channelPostForwardSchema);
