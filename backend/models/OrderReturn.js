const { Schema, model } = require('mongoose');
const { collectionStatuses } = require('../utils/orderReturnCollection');

const statusValues = ['requested', 'under_review', 'approved', 'rejected', ...collectionStatuses,
  'replacement_order_created', 'refund_pending', 'refund_failed', 'refunded'];
const actorValues = ['buyer', 'seller', 'admin', 'system'];
const returnSchema = new Schema({
  _id: String,
  orderId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  itemId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  buyerId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  sellerId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  orderNumber: String,
  title: String,
  reason: { type: String, required: true },
  reasonLabel: { type: String, required: true },
  resolution: { type: String, enum: ['refund', 'replacement'], required: true },
  quantity: { type: Number, min: 1, validate: Number.isSafeInteger, required: true },
  condition: { type: String, enum: ['unopened', 'opened_unused'] },
  details: { type: String, maxlength: 1000, required: true },
  photoUnavailable: { type: String, maxlength: 300 },
  hasPhoto: { type: Boolean, required: true },
  photo: { type: new Schema({ mime: String, bytes: Buffer }, { _id: false }), select: false },
  policy: { type: new Schema({ version: String, profile: String, windowDays: Number, deadline: Date }, { _id: false }), required: true },
  requestHash: { type: String, required: true, select: false, immutable: true },
  replacementOrder: { type: new Schema({
    id: { type: Schema.Types.ObjectId, required: true }, number: { type: String, required: true },
  }, { _id: false }) },
  refund: { type: new Schema({
    amountMinor: { type: Number, required: true }, grossMinor: { type: Number, required: true },
    currency: { type: String, required: true }, paymentId: String, providerOrderId: String, providerKeyId: String, paidMinor: Number,
    receipt: { type: String, required: true }, providerId: String, earningId: Schema.Types.ObjectId,
    feeReversal: { type: new Schema({ platformMinor: Number, gatewayMinor: Number, eventMinor: Number }, { _id: false }) },
    sellerReversal: { type: new Schema({ grossMinor: Number, platformMinor: Number, gatewayMinor: Number, eventMinor: Number, netMinor: Number }, { _id: false }) },
  }, { _id: false }) },
  status: { type: String, required: true, enum: statusValues },
  events: [{ _id: false, status: { type: String, required: true, enum: statusValues },
    actorRole: { type: String, enum: actorValues, required: true }, actorId: { type: Schema.Types.ObjectId, required: true },
    note: { type: String, maxlength: 500 }, at: { type: Date, required: true },
    action: String, fromRevision: Number, pickupAt: Date, reference: { type: String, maxlength: 80 },
    receivedQuantity: Number, confirmInspection: Boolean, confirmBuyerAgreement: Boolean, confirmCareReview: Boolean }],
}, { timestamps: true });

returnSchema.index({ sellerId: 1, _id: -1 });
returnSchema.index({ orderId: 1, _id: 1 });
returnSchema.index({ status: 1, _id: 1 });
returnSchema.index({ buyerId: 1, createdAt: -1 });
returnSchema.index({ 'refund.receipt': 1 }, { unique: true, partialFilterExpression: { 'refund.receipt': { $type: 'string' } } });

module.exports = model('OrderReturn', returnSchema);
