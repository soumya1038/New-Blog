const mongoose = require('mongoose');

const verificationCheckSchema = new mongoose.Schema({
  status: {
    type: String,
    enum: ['not_started', 'format_valid', 'pending_provider', 'verified', 'manual_review', 'failed'],
    default: 'not_started',
  },
  provider: { type: String, default: '' },
  referenceId: { type: String, default: '' },
  nameMatch: { type: Boolean, default: null },
  checkedAt: { type: Date, default: null },
  verifiedAt: { type: Date, default: null },
  note: { type: String, default: '' },
}, { _id: false });

const attemptHistorySchema = new mongoose.Schema({
  attemptNumber: { type: Number, required: true },
  submittedAt: { type: Date, default: null },
  status: { type: String, enum: ['draft', 'pending', 'submitted', 'needs_info', 'approved', 'rejected', 'withdrawn'], required: true },
  reviewedAt: { type: Date, default: null },
  reviewNote: { type: String, default: '' },
  legalName: { type: String, default: '' },
  businessName: { type: String, default: '' },
  businessType: { type: String, default: '' },
  categories: [{ type: String }],
  phone: { type: String, default: '' },
  city: { type: String, default: '' },
  state: { type: String, default: '' },
  country: { type: String, default: '' },
  maskedPan: { type: String, default: '' },
  payoutType: { type: String, default: '' },
  maskedPayout: { type: String, default: '' },
  verification: { type: mongoose.Schema.Types.Mixed, default: {} },
  reviewItems: { type: mongoose.Schema.Types.Mixed, default: [] },
  faceMatchResult: { type: mongoose.Schema.Types.Mixed, default: null },
}, { _id: false });

const sellerApplicationSchema = new mongoose.Schema({
  advertisingReviewId: { type: mongoose.Schema.Types.ObjectId, select: false, immutable: true },
  userId:       { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  status:       { type: String, enum: ['draft', 'pending', 'submitted', 'needs_info', 'approved', 'rejected', 'withdrawn'], default: 'pending' },
  attemptNumber:{ type: Number, default: 1, min: 1 },
  tier:         { type: String, enum: ['small', 'big'], default: 'small' },
  tierDeclaredAt: { type: Date, default: null },
  tierReconciledAt: { type: Date, default: null },
  reconciliationDueAt: { type: Date, default: null },
  structureType: { type: String, enum: ['individual', 'registered'], default: 'individual' },
  lastSubmittedAt: { type: Date, default: null },
  reappliedAt:  { type: Date, default: null },
  attemptHistory: [attemptHistorySchema],
  legalName:    { type: String, default: '', trim: true },
  businessName: { type: String, default: '', trim: true },
  businessType: { type: String, enum: ['individual', 'company'], default: 'individual' },
  categories:   [{ type: String }],
  bio:          { type: String, default: '', maxlength: 500 },
  phone:        { type: String, default: '' },
  city:         { type: String, default: '' },
  state:        { type: String, default: '' },
  country:      { type: String, default: '' },
  panNumber:    { type: String, default: '', select: false }, // AES encrypted at rest via utils/encryption.js
  maskedPan:    { type: String, default: '' },
  gstin:        { type: String, default: '', select: false }, // AES encrypted at rest
  maskedGstin:  { type: String, default: '' },
  payoutMethod: {
    type:              { type: String, enum: ['bank', 'upi'], default: 'upi' },
    upiId:             { type: String, default: '' },
    bankAccount:       { type: String, default: '', select: false }, // AES encrypted
    bankAccountMasked: { type: String, default: '' },
    ifsc:              { type: String, default: '' },
    accountHolderName: { type: String, default: '' },
  },
  verificationProvider: { type: String, enum: ['manual', 'razorpay'], default: 'manual' },
  razorpayVerification: {
    status: {
      type: String,
      enum: ['not_started', 'pending_setup', 'pending_provider', 'verified', 'failed'],
      default: 'not_started',
    },
    accountId: { type: String, default: '', select: false },
    referenceId: { type: String, default: '', select: false },
    onboardingUrl: { type: String, default: '', select: false },
    note: { type: String, default: '' },
    requestedAt: { type: Date, default: null },
    verifiedAt: { type: Date, default: null },
  },
  verification: {
    phone: verificationCheckSchema,
    pan: verificationCheckSchema,
    upi: verificationCheckSchema,
    bank: verificationCheckSchema,
    digilocker: verificationCheckSchema,
  },
  agreedToTerms: { type: Boolean, default: false },
  agreedAt:      { type: Date,    default: null },
  reviewedBy:    { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  reviewNote:    { type: String,  default: '' },
  reviewedAt:    { type: Date,    default: null },
  // Preserve the exact approved evidence when a later review concerns one field.
  evidenceAttempts: { type: Map, of: Number, default: undefined },
  reviewItems:   { type: mongoose.Schema.Types.Mixed, default: [] },
  faceMatchResult: {
    reviewerDecision: { type: String, enum: ['match', 'no_match', 'unclear'], default: null },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    note: { type: String, default: '' },
  },
}, { timestamps: true, optimisticConcurrency: true });

sellerApplicationSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model('SellerApplication', sellerApplicationSchema);
