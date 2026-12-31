const mongoose = require('mongoose');
const SellerApplication = require('./SellerApplication');

// A separate working copy shares the approved application's ID and attempt
// sequence so prior evidence remains linked without changing the live record.
const schema = SellerApplication.schema.clone();
schema.add({
  changeScope: { type: String, enum: ['phone', 'pan', 'gst', 'pan_gst', 'identity', 'pan_proof', 'gst_proof', 'payout', 'proof', 'selfie'] },
  changeReason: { type: String, maxlength: 500 },
  baseRevision: { type: Number, required: true, min: 0 },
  baseUpdatedAt: { type: Date, required: true },
});
module.exports = mongoose.model('SellerChangeRequest', schema);
