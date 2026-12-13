const mongoose = require('mongoose');

const channelJoinRequestSchema = new mongoose.Schema({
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
  inviteLink: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ConversationInviteLink',
    default: null,
    immutable: true,
  },
  source: {
    type: String,
    enum: ['public', 'invite'],
    required: true,
    immutable: true,
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  status: {
    type: String,
    enum: ['pending', 'approved', 'declined', 'cancelled', 'expired'],
    default: 'pending',
  },
  encryptedMessage: {
    type: String,
    default: '',
    select: false,
  },
  requestedAt: {
    type: Date,
    default: Date.now,
  },
  requestExpiresAt: {
    type: Date,
    required: true,
  },
  decidedAt: {
    type: Date,
    default: null,
  },
  decidedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  encryptedDecisionReason: {
    type: String,
    default: '',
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

channelJoinRequestSchema.index(
  { channel: 1, user: 1 },
  {
    unique: true,
    name: 'channel_join_request_pending_unique',
    partialFilterExpression: { status: 'pending' },
  }
);
channelJoinRequestSchema.index(
  { channel: 1, status: 1, requestedAt: 1, _id: 1 },
  { name: 'channel_join_request_admin_queue_idx' }
);
channelJoinRequestSchema.index(
  { user: 1, status: 1, requestedAt: -1, _id: -1 },
  { name: 'channel_join_request_user_idx' }
);
channelJoinRequestSchema.index(
  { status: 1, requestExpiresAt: 1, _id: 1 },
  { name: 'channel_join_request_expiry_idx' }
);

module.exports = mongoose.model('ChannelJoinRequest', channelJoinRequestSchema);
