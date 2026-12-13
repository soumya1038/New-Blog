const mongoose = require('mongoose');

const chatPushDeliverySchema = new mongoose.Schema({
  sourceOutboxEvent: { type: mongoose.Schema.Types.ObjectId, ref: 'ChatOutboxEvent', required: true },
  device: { type: mongoose.Schema.Types.ObjectId, ref: 'DeviceSession', required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  provider: { type: String, enum: ['webpush', 'fcm'], required: true },
  payload: { type: mongoose.Schema.Types.Mixed, required: true, select: false },
  status: { type: String, enum: ['pending', 'processing', 'sent', 'failed', 'discarded'], default: 'pending' },
  attempts: { type: Number, min: 0, default: 0 },
  nextAttemptAt: { type: Date, default: Date.now },
  lockedAt: { type: Date, default: null },
  sentAt: { type: Date, default: null },
  providerMessageId: { type: String, maxlength: 512, default: '', select: false },
  lastErrorCode: { type: String, maxlength: 120, default: '', select: false },
}, { timestamps: true });

chatPushDeliverySchema.index({ sourceOutboxEvent: 1, device: 1 }, { unique: true, name: 'chat_push_delivery_unique' });
chatPushDeliverySchema.index({ status: 1, nextAttemptAt: 1, createdAt: 1, _id: 1 }, { name: 'chat_push_due_queue' });
chatPushDeliverySchema.index({ user: 1, createdAt: -1, _id: -1 });

module.exports = mongoose.model('ChatPushDelivery', chatPushDeliverySchema);
