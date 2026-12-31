const mongoose = require('mongoose');

const sellerApplicationReviewEventSchema = new mongoose.Schema({
  eventKey: { type: String, required: true, unique: true, immutable: true },
  applicationId: { type: mongoose.Schema.Types.ObjectId, ref: 'SellerApplication', required: true, immutable: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  attemptNumber: { type: Number, required: true, immutable: true },
  action: { type: String, enum: ['submitted', 'needs_info', 'approved', 'rejected', 'withdrawn', 'document_view', 'identifier_view',
    'advertising_approved', 'advertising_revoked'], required: true, immutable: true },
  reviewerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, immutable: true },
  change: { type: Boolean, default: false, immutable: true },
  caseReference: { type: String, maxlength: 64, immutable: true },
  confirmed: { type: Boolean, immutable: true },
  reason: { type: String, default: '', maxlength: 1000, immutable: true },
  items: { type: [mongoose.Schema.Types.Mixed], default: [], immutable: true },
  snapshot: { type: mongoose.Schema.Types.Mixed, required: true, immutable: true },
}, { timestamps: true, minimize: false });

// Submission IDs already have a unique index. Legacy immutable submissions use the same derived reference.
sellerApplicationReviewEventSchema.statics.referenceFor = submission =>
  submission?.caseReference || (submission?._id ? 'CASE-' + String(submission._id).toUpperCase() : null);

sellerApplicationReviewEventSchema.pre('validate', function () {
  if (this.isNew && this.action === 'submitted') this.caseReference = 'CASE-' + String(this._id).toUpperCase();
});

sellerApplicationReviewEventSchema.index({ applicationId: 1, attemptNumber: 1, createdAt: -1 });

sellerApplicationReviewEventSchema.pre([
  'updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace',
  'deleteOne', 'deleteMany', 'findOneAndDelete', 'bulkWrite',
], function () {
  throw new Error('Seller application review events are append-only.');
});

module.exports = mongoose.model('SellerApplicationReviewEvent', sellerApplicationReviewEventSchema);
