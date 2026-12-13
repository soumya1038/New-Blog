const mongoose = require('mongoose');

const groupCallInvitationSchema = new mongoose.Schema({
  invitationId: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
  },
  callRoom: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GroupCallRoom',
    required: true,
    immutable: true,
  },
  callId: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
  },
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  invitee: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  invitedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    select: false,
  },
  status: {
    type: String,
    enum: ['invited', 'accepted', 'declined', 'cancelled', 'expired'],
    default: 'invited',
  },
  version: {
    type: Number,
    min: 0,
    default: 0,
  },
  invitedAt: {
    type: Date,
    default: Date.now,
  },
  respondedAt: {
    type: Date,
    default: null,
  },
  reminderAt: {
    type: Date,
    required: true,
  },
  reminderStatus: {
    type: String,
    enum: ['pending', 'processing', 'sent', 'skipped', 'retry', 'dead'],
    default: 'pending',
  },
  reminderAttempts: {
    type: Number,
    min: 0,
    default: 0,
  },
  reminderNextAttemptAt: {
    type: Date,
    required: true,
  },
  reminderLeaseUntil: {
    type: Date,
    default: null,
  },
  reminderClaimToken: {
    type: String,
    trim: true,
    default: '',
    select: false,
  },
  reminderSentAt: {
    type: Date,
    default: null,
  },
  reminderLastErrorCode: {
    type: String,
    trim: true,
    maxlength: 120,
    default: '',
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: true,
});

groupCallInvitationSchema.index(
  { invitationId: 1 },
  { unique: true, name: 'group_call_invitation_id_unique' }
);
groupCallInvitationSchema.index(
  { callRoom: 1, invitee: 1 },
  { unique: true, name: 'group_call_invitation_invitee_unique' }
);
groupCallInvitationSchema.index(
  { invitee: 1, status: 1, reminderAt: 1, _id: 1 },
  { name: 'group_call_invitation_user_upcoming_idx' }
);
groupCallInvitationSchema.index(
  {
    reminderStatus: 1,
    reminderNextAttemptAt: 1,
    reminderLeaseUntil: 1,
    _id: 1,
  },
  { name: 'group_call_invitation_reminder_due_idx' }
);
groupCallInvitationSchema.index(
  { callRoom: 1, status: 1, invitedAt: 1, _id: 1 },
  { name: 'group_call_invitation_room_status_idx' }
);
groupCallInvitationSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'group_call_invitation_retention_idx' }
);

module.exports = mongoose.model('GroupCallInvitation', groupCallInvitationSchema);
