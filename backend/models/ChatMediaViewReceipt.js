const mongoose = require('mongoose');

const chatMediaViewReceiptSchema = new mongoose.Schema({
  message: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', required: true },
  viewer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  consumedAt: { type: Date, required: true, default: Date.now },
}, { timestamps: true });

chatMediaViewReceiptSchema.index({ message: 1, viewer: 1 }, { unique: true, name: 'chat_media_view_once_unique' });
chatMediaViewReceiptSchema.index({ viewer: 1, consumedAt: -1, _id: -1 });

module.exports = mongoose.model('ChatMediaViewReceipt', chatMediaViewReceiptSchema);
