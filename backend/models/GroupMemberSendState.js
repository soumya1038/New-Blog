const mongoose = require('mongoose');

const groupMemberSendStateSchema = new mongoose.Schema({
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    immutable: true,
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  lastMessageAt: { type: Date, default: null },
  windowStartedAt: { type: Date, default: null },
  windowCount: { type: Number, min: 0, default: 0 },
  version: { type: Number, min: 0, default: 0 },
}, { timestamps: true });

groupMemberSendStateSchema.index(
  { conversation: 1, user: 1 },
  { unique: true, name: 'group_member_send_state_unique' }
);
groupMemberSendStateSchema.index(
  { conversation: 1, updatedAt: -1, _id: -1 },
  { name: 'group_member_send_state_activity_idx' }
);

module.exports = mongoose.model('GroupMemberSendState', groupMemberSendStateSchema);
