const mongoose = require('mongoose');

const sellerVerificationDocumentSchema = new mongoose.Schema({
  applicationId: { type: mongoose.Schema.Types.ObjectId, ref: 'SellerApplication', required: true, immutable: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  attemptNumber: { type: Number, required: true, min: 1, immutable: true },
  docType: { type: String, enum: ['pan', 'id_proof', 'gst_certificate', 'bank_proof', 'selfie'], required: true, immutable: true },
  storageKey: { type: String, required: true, immutable: true, select: false },
  storageType: { type: String, enum: ['authenticated_image', 'authenticated_raw'], required: true, immutable: true },
  originalName: { type: String, default: '', maxlength: 180, immutable: true },
  mimeType: { type: String, required: true, immutable: true },
  byteSize: { type: Number, required: true, min: 1, immutable: true },
  sha256: { type: String, required: true, match: /^[a-f0-9]{64}$/, immutable: true },
  captureMethod: { type: String, enum: ['upload', 'camera'], default: 'upload', immutable: true },
  capturedAt: { type: Date, default: null, immutable: true },
  status: { type: String, enum: ['uploaded', 'accepted', 'needs_info', 'rejected', 'superseded'], default: 'uploaded' },
  replacesDocId: { type: mongoose.Schema.Types.ObjectId, ref: 'SellerVerificationDocument', default: null, immutable: true },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  reviewedAt: { type: Date, default: null },
  reviewNote: { type: String, default: '', maxlength: 1000 },
  validUntil: { type: Date, default: null },
}, { timestamps: true, optimisticConcurrency: true });

sellerVerificationDocumentSchema.index({ applicationId: 1, attemptNumber: 1, docType: 1, createdAt: -1 });
sellerVerificationDocumentSchema.index({ userId: 1, applicationId: 1, createdAt: -1 });

module.exports = mongoose.model('SellerVerificationDocument', sellerVerificationDocumentSchema);
