const mongoose = require('mongoose');

const scheduledChatMessageSchema = new mongoose.Schema({
  sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  receiver: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  conversation: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
  encryptedContent: { type: String, required: true, select: false },
  clientMessageId: { type: String, required: true, trim: true, maxlength: 160 },
  scheduledAt: { type: Date, required: true },
  silent: { type: Boolean, default: false },
  status: { type: String, enum: ['pending', 'processing', 'sent', 'canceled', 'failed'], default: 'pending' },
  attempts: { type: Number, min: 0, default: 0 },
  nextAttemptAt: { type: Date, default: Date.now },
  lockedAt: { type: Date, default: null },
  sentAt: { type: Date, default: null },
  canceledAt: { type: Date, default: null },
  message: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', default: null },
  lastErrorCode: { type: String, trim: true, maxlength: 100, default: '' },
}, { timestamps: true });

scheduledChatMessageSchema.index({ sender: 1, conversation: 1, clientMessageId: 1 }, { unique: true, name: 'scheduled_chat_idempotency_unique' });
scheduledChatMessageSchema.index({ status: 1, scheduledAt: 1, nextAttemptAt: 1, _id: 1 }, { name: 'scheduled_chat_due_queue' });
scheduledChatMessageSchema.index({ sender: 1, status: 1, scheduledAt: 1, _id: 1 }, { name: 'scheduled_chat_sender_list' });

module.exports = mongoose.model('ScheduledChatMessage', scheduledChatMessageSchema);
