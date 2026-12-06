const mongoose = require('mongoose');

const messageRevisionSchema = new mongoose.Schema({
  conversation: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
  message: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', required: true },
  version: { type: Number, required: true, min: 1 },
  editedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  previousContent: { type: String, required: true, select: false },
  previousEncrypted: { type: Boolean, default: true, select: false },
  reason: { type: String, enum: ['user_edit', 'moderation', 'system'], default: 'user_edit' },
}, { timestamps: true });

messageRevisionSchema.index(
  { message: 1, version: 1 },
  { unique: true, name: 'message_revision_version_unique' }
);
messageRevisionSchema.index(
  { conversation: 1, createdAt: -1, _id: -1 },
  { name: 'message_revision_conversation_timeline' }
);

module.exports = mongoose.model('MessageRevision', messageRevisionSchema);
