const mongoose = require('mongoose');

const channelPostReactionAggregateSchema = new mongoose.Schema({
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
  emoji: {
    type: String,
    required: true,
    trim: true,
    maxlength: 32,
    immutable: true,
  },
  count: {
    type: Number,
    min: 0,
    default: 0,
  },
}, {
  timestamps: true,
  minimize: true,
});

channelPostReactionAggregateSchema.index(
  { message: 1, emoji: 1 },
  { unique: true, name: 'channel_post_reaction_aggregate_unique' }
);
channelPostReactionAggregateSchema.index(
  { channel: 1, message: 1, count: -1, emoji: 1 },
  { name: 'channel_post_reaction_aggregate_list_idx' }
);

module.exports = mongoose.model(
  'ChannelPostReactionAggregate',
  channelPostReactionAggregateSchema
);
