const mongoose = require('mongoose');

const backInStockAlertSchema = new mongoose.Schema({
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  variantId: { type: String, default: '', maxlength: 120 },
  nextCheckAt: { type: Date, required: true, default: Date.now },
}, { timestamps: true });

backInStockAlertSchema.index({ recipient: 1, productId: 1, variantId: 1 }, { unique: true });
backInStockAlertSchema.index({ nextCheckAt: 1, _id: 1 });

module.exports = mongoose.model('BackInStockAlert', backInStockAlertSchema);
