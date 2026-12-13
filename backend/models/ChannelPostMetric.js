const mongoose = require('mongoose');

const channelPostMetricSchema = new mongoose.Schema({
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
  postNumber: {
    type: Number,
    min: 1,
    required: true,
    immutable: true,
  },
  authenticatedViewCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  reactionCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  forwardCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  pollVoterCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  redactedPollVoterCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  redactedAuthenticatedViewCount: {
    type: Number,
    min: 0,
    default: 0,
  },
  redactedForwardCount: {
    type: Number,
    min: 0,
    default: 0,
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

channelPostMetricSchema.index(
  { message: 1 },
  { unique: true, name: 'channel_post_metric_message_unique' }
);
channelPostMetricSchema.index(
  { channel: 1, postNumber: 1 },
  { unique: true, name: 'channel_post_metric_number_unique' }
);
channelPostMetricSchema.index(
  { channel: 1, authenticatedViewCount: -1, postNumber: -1 },
  { name: 'channel_post_metric_views_idx' }
);

module.exports = mongoose.model('ChannelPostMetric', channelPostMetricSchema);
