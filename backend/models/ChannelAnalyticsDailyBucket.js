const mongoose = require('mongoose');

const counterDefinition = () => ({
  type: Number,
  min: 0,
  default: 0,
});

const channelAnalyticsDailyBucketSchema = new mongoose.Schema({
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
  day: {
    type: Date,
    required: true,
    immutable: true,
  },
  subscriberJoins: counterDefinition(),
  subscriberLeaves: counterDefinition(),
  postsPublished: counterDefinition(),
  authenticatedViews: counterDefinition(),
  viewSourceChannel: counterDefinition(),
  viewSourceSearch: counterDefinition(),
  viewSourceSharedLink: counterDefinition(),
  viewSourceDiscussion: counterDefinition(),
  reactionsAdded: counterDefinition(),
  reactionsRemoved: counterDefinition(),
  reactionsChanged: counterDefinition(),
  forwardsRecorded: counterDefinition(),
  pollVotersAdded: counterDefinition(),
  pollVotesChanged: counterDefinition(),
  discussionCommentsCreated: counterDefinition(),
  discussionCommentsEdited: counterDefinition(),
  discussionCommentsDeleted: counterDefinition(),
  retentionReviewAt: {
    type: Date,
    required: true,
  },
  version: {
    type: Number,
    min: 0,
    default: 0,
  },
}, {
  timestamps: true,
  minimize: false,
});

channelAnalyticsDailyBucketSchema.index(
  { channel: 1, day: 1 },
  { unique: true, name: 'channel_analytics_daily_unique' }
);
channelAnalyticsDailyBucketSchema.index(
  { conversation: 1, day: -1, _id: -1 },
  { name: 'channel_analytics_conversation_timeline_idx' }
);
channelAnalyticsDailyBucketSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'channel_analytics_retention_review_idx' }
);

module.exports = mongoose.model(
  'ChannelAnalyticsDailyBucket',
  channelAnalyticsDailyBucketSchema
);
