const mongoose = require('mongoose');

// One pre-payment hold per buyer. A TTL delete would strand the coupon counters.
const schema = new mongoose.Schema({
  _id: mongoose.Schema.Types.ObjectId,
  holdId: { type: String, required: true },
  previousHoldId: String,
  expiresAt: { type: Date, required: true },
  quote: { type: String, required: true },
  claims: [{ _id: false, couponId: mongoose.Schema.Types.ObjectId, code: String, amountPaise: Number }],
});
schema.index({ expiresAt: 1 });
schema.index({ 'claims.code': 1, expiresAt: 1 });
schema.index({ 'claims.couponId': 1 });
module.exports = mongoose.model('CouponHold', schema);
