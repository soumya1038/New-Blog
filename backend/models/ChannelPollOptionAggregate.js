const mongoose = require('mongoose');

const channelPollOptionAggregateSchema = new mongoose.Schema({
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
  optionIndex: {
    type: Number,
    min: 0,
    max: 9,
    required: true,
    immutable: true,
  },
  count: {
    type: Number,
    min: 0,
    default: 0,
  },
  redactedCount: {
    type: Number,
    min: 0,
    default: 0,
  },
}, {
  timestamps: true,
  minimize: true,
});

channelPollOptionAggregateSchema.index(
  { message: 1, optionIndex: 1 },
  { unique: true, name: 'channel_poll_option_aggregate_unique' }
);
channelPollOptionAggregateSchema.index(
  { channel: 1, message: 1, optionIndex: 1 },
  { name: 'channel_poll_option_channel_idx' }
);

module.exports = mongoose.model(
  'ChannelPollOptionAggregate',
  channelPollOptionAggregateSchema
);
