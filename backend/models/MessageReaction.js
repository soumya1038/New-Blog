const mongoose = require('mongoose');

const messageReactionSchema = new mongoose.Schema({
  conversation: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
  message: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  emoji: { type: String, required: true, trim: true, maxlength: 32 },
  version: { type: Number, min: 0, default: 0 },
  migratedFromLegacy: { type: Boolean, default: false, select: false },
}, { timestamps: true });

messageReactionSchema.index(
  { message: 1, user: 1 },
  { unique: true, name: 'message_reaction_user_unique' }
);
messageReactionSchema.index(
  { conversation: 1, message: 1, createdAt: 1, _id: 1 },
  { name: 'message_reaction_conversation_message' }
);

module.exports = mongoose.model('MessageReaction', messageReactionSchema);
