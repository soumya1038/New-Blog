const mongoose = require('mongoose');

const conversationPinSchema = new mongoose.Schema({
  conversation: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
  message: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', required: true },
  pinnedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  scope: { type: String, enum: ['personal', 'conversation'], default: 'personal' },
  expiresAt: { type: Date, default: null },
  version: { type: Number, min: 0, default: 0 },
  migratedFromLegacy: { type: Boolean, default: false, select: false },
}, { timestamps: true });

conversationPinSchema.index(
  { conversation: 1, message: 1, pinnedBy: 1 },
  { unique: true, name: 'conversation_pin_user_unique' }
);
conversationPinSchema.index(
  { conversation: 1, message: 1, scope: 1 },
  {
    unique: true,
    name: 'conversation_pin_shared_message_unique',
    partialFilterExpression: { scope: 'conversation' },
  }
);
conversationPinSchema.index(
  { conversation: 1, scope: 1, createdAt: -1, _id: -1 },
  { name: 'conversation_pin_timeline' }
);
conversationPinSchema.index(
  { expiresAt: 1, _id: 1 },
  {
    name: 'conversation_pin_expiry_cleanup',
    partialFilterExpression: { expiresAt: { $type: 'date' } },
  }
);

module.exports = mongoose.model('ConversationPin', conversationPinSchema);
