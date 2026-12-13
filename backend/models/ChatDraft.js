const mongoose = require('mongoose');

const chatDraftSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  conversation: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
  encryptedContent: { type: String, required: true, select: false },
  replyTo: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', default: null },
  version: { type: Number, min: 1, default: 1 },
}, { timestamps: true });

chatDraftSchema.index({ owner: 1, conversation: 1 }, { unique: true, name: 'chat_draft_owner_conversation_unique' });
chatDraftSchema.index({ owner: 1, updatedAt: -1, _id: -1 }, { name: 'chat_draft_owner_updated' });

module.exports = mongoose.model('ChatDraft', chatDraftSchema);
