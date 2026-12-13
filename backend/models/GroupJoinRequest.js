const mongoose = require('mongoose');

const groupJoinRequestSchema = new mongoose.Schema({
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
  },
  inviteLink: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ConversationInviteLink',
    required: true,
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  status: {
    type: String,
    enum: ['pending', 'approved', 'declined', 'cancelled', 'expired'],
    default: 'pending',
  },
  message: {
    type: String,
    trim: true,
    maxlength: 500,
    default: '',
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
  decisionReason: {
    type: String,
    trim: true,
    maxlength: 500,
    default: '',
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

groupJoinRequestSchema.index(
  { conversation: 1, user: 1 },
  {
    unique: true,
    name: 'group_join_request_pending_unique',
    partialFilterExpression: { status: 'pending' },
  }
);
groupJoinRequestSchema.index(
  { conversation: 1, status: 1, requestedAt: 1, _id: 1 },
  { name: 'group_join_request_admin_queue_idx' }
);
groupJoinRequestSchema.index(
  { user: 1, status: 1, requestedAt: -1, _id: -1 },
  { name: 'group_join_request_user_list_idx' }
);
groupJoinRequestSchema.index(
  { status: 1, requestExpiresAt: 1, _id: 1 },
  { name: 'group_join_request_expiry_idx' }
);

module.exports = mongoose.model('GroupJoinRequest', groupJoinRequestSchema);
