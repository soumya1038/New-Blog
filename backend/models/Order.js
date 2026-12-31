const mongoose = require('mongoose');
const { MIN_RETURN_WINDOW_DAYS } = require('../utils/catalogQcPolicy');

const orderSchema = new mongoose.Schema({
  orderNumber: { type: String, unique: true },   // LEK-2026-0001
  buyerId:     { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  checkoutKeyHash: { type: String, select: false },
  checkoutRequestHash: { type: String, select: false },

  items: [{
    productId:  { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    variantId:  { type: String, maxlength: 120 },
    qcApproval: mongoose.Schema.Types.ObjectId,
    qcListingId: String,
    qcOfferId: String,
    deliveryState: String,
    directoryVersion: String,
    sellerId:   { type: mongoose.Schema.Types.ObjectId, ref: 'User',    required: true },
    type:       { type: String, enum: ['digital', 'physical', 'service'] },
    title:      { type: String },
    price:      { type: Number },
    qty:        { type: Number, default: 1 },
    subtotal:   { type: Number },
    couponDiscountMinor: { type: Number, min: 0, validate: Number.isSafeInteger, immutable: true },
    eventDiscountMinor: { type: Number, min: 0, validate: Number.isSafeInteger, immutable: true },
    eventName: { type: String, immutable: true },
    chargedMinor: { type: Number, min: 0, validate: Number.isSafeInteger, immutable: true },
    appliedCode: { type: String, immutable: true },
    shippingDiscountMinor: { type: Number, min: 0, validate: Number.isSafeInteger, immutable: true },
    thumbnail:  { type: String, default: '' },
    returnPolicy: {
      type: new mongoose.Schema({
        version: { type: String, required: true },
        profile: { type: String, enum: ['standard', 'perishable', 'hygiene', 'electronics', 'apparel'], required: true },
        windowDays: { type: Number, min: MIN_RETURN_WINDOW_DAYS, validate: Number.isSafeInteger, required: true },
      }, { _id: false }),
      immutable: true,
    },
  }],

  couponCode:     { type: String, default: '' },
  couponReleasedAt: Date,
  buyerHiddenAt: Date,
  couponClaims: {
    type: [new mongoose.Schema({
      couponId: { type: mongoose.Schema.Types.ObjectId, required: true },
      code: { type: String, required: true },
      amountPaise: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
    }, { _id: false })],
    immutable: true, default: undefined,
  },
  eventDiscount: { type: Number, immutable: true, min: 0 },
  settlementVersion: { type: Number, immutable: true, enum: [1] },
  sellerPricing: {
    type: [new mongoose.Schema({
      sellerId: String, grossMinor: Number, platformMinor: Number, gatewayMinor: Number,
      platformRate: Number, gatewayRate: Number,
      event: new mongoose.Schema({
        eventId: String, revision: Number, name: String, kind: String, value: Number, priority: Number,
        minimumBasisPoints: Number, amountPaise: Number, commissionBasisPoints: Number, commissionPaise: Number,
      }, { _id: false }),
    }, { _id: false })],
    default: undefined, immutable: true, select: false,
  },
  couponDiscount: { type: Number, default: 0 },
  shippingFee:    { type: Number, default: 0 },
  platformFee:    { type: Number, default: 0 },
  total:          { type: Number, required: true },
  currency:       { type: String, default: 'INR' },

  status: {
    type: String,
    enum: ['pending_payment', 'paid', 'processing', 'shipped', 'delivered', 'completed', 'failed', 'refunded', 'cancelled'],
    default: 'pending_payment',
  },

  payment: {
    method:             { type: String, default: 'razorpay' },
    razorpayOrderId:    { type: String, default: '' },
    razorpayPaymentId:  { type: String, default: '' },
    razorpaySignature:  { type: String, default: '' },
    paidAt:             { type: Date,   default: null },
    cancellationRefundStatus: { type: String, enum: ['pending', 'confirmed'] },
    cancellationRefundId: String,
    couponExpiresAt: { type: Date, immutable: true },
    reservationExpiresAt: { type: Date, default: null },
    expiryCheckStartedAt: { type: Date, default: null },
    expiredAt:            { type: Date, default: null },
    lateRefundId:         { type: String, default: '' },
    lateRefundInitiatedAt:{ type: Date, default: null },
  },

  shipping: {
    parcels: { type: [new mongoose.Schema({
      sellerId: { type: mongoose.Schema.Types.ObjectId, required: true },
      trackingNumber: { type: String, maxlength: 80, required: true },
      courier: { type: String, maxlength: 80, required: true },
      shippedAt: { type: Date, required: true },
    }, { _id: false })], default: undefined },
    name:           { type: String, default: '' },
    phone:          { type: String, default: '' },
    addressLine1:   { type: String, default: '' },
    addressLine2:   { type: String, default: '' },
    city:           { type: String, default: '' },
    district:       { type: String, maxlength: 100 },
    state:          { type: String, default: '' },
    pin:            { type: String, default: '' },
    country:        { type: String, default: 'India' },
    trackingNumber: { type: String, default: '' },
    courier:        { type: String, default: '' },
    shippedAt:      { type: Date,   default: null },
    deliveredAt:    { type: Date,   default: null },
  },

  serviceRequirements: { type: mongoose.Schema.Types.Mixed, default: {} },

  downloads: [{
    productId:       { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    count:           { type: Number, default: 0 },
    lastDownloadedAt:{ type: Date, default: null },
  }],

  notes: { type: String, default: '' },
  inventoryReleased: { type: Boolean, default: false },
  returnRefundCommittedMinor: { type: Number, min: 0, default: 0, select: false },
  returnRefundCount: { type: Number, min: 0, default: 0, select: false },
  returnReplacementCount: { type: Number, min: 0, default: 0, select: false },
  fullRefundProcessingId: { type: String, select: false },
  replacementForOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', immutable: true },
}, { timestamps: true });

// ── Auto order number ──────────────────────────────────────────────────────────
const getMaxOrderSequence = async (year, session) => {
  const query = mongoose.model('Order').aggregate([
    { $match: { orderNumber: { $regex: `^LEK-${year}-\\d+$` } } },
    {
      $project: {
        seq: {
          $toInt: {
            $arrayElemAt: [{ $split: ['$orderNumber', '-'] }, 2],
          },
        },
      },
    },
    { $sort: { seq: -1 } },
    { $limit: 1 },
  ]);
  if (session) query.session(session);
  const [latest] = await query;

  return latest?.seq || 0;
};

const getNextOrderNumber = async (doc) => {
  const year = new Date().getFullYear();
  const session = typeof doc.$session === 'function' ? doc.$session() : null;
  const counterId = `orderNumber:${year}`;
  const counters = mongoose.connection.collection('counters');
  const maxExistingSeq = await getMaxOrderSequence(year, session);
  const now = new Date();

  await counters.updateOne(
    { _id: counterId },
    {
      $max: { seq: maxExistingSeq },
      $set: { updatedAt: now },
      $setOnInsert: { type: 'orderNumber', year, createdAt: now },
    },
    { upsert: true, ...(session ? { session } : {}) }
  );

  const result = await counters.findOneAndUpdate(
    { _id: counterId },
    { $inc: { seq: 1 }, $set: { updatedAt: now } },
    { returnDocument: 'after', ...(session ? { session } : {}) }
  );
  const counter = result.value || result;
  return `LEK-${year}-${String(counter.seq).padStart(4, '0')}`;
};

orderSchema.pre('save', async function () {
  if (!this.orderNumber) {
    this.orderNumber = await getNextOrderNumber(this);
  }
});

orderSchema.index({ buyerId: 1, createdAt: -1 });
orderSchema.index(...require('../utils/couponHistoryIndex')());
orderSchema.index({ 'couponClaims.couponId': 1, couponReleasedAt: 1 },
  { partialFilterExpression: { 'couponClaims.couponId': { $exists: true } } });
orderSchema.index({ buyerId: 1, 'couponClaims.couponId': 1, couponReleasedAt: 1 },
  { partialFilterExpression: { 'couponClaims.couponId': { $exists: true } } });
orderSchema.index({ 'items.sellerId': 1, createdAt: -1, _id: -1 });
orderSchema.index({ buyerId: 1, status: 1, createdAt: -1 });
orderSchema.index({ 'items.sellerId': 1, status: 1, createdAt: -1, _id: -1 });
orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index({ 'items.productId': 1, createdAt: -1 });
orderSchema.index({ status: 1, 'payment.reservationExpiresAt': 1, 'payment.expiryCheckStartedAt': 1, _id: 1 });
orderSchema.index({ status: 1, 'shipping.shippedAt': 1, _id: 1 });
orderSchema.index({ 'payment.razorpayOrderId': 1 });
orderSchema.index({ 'payment.razorpayPaymentId': 1 }, { sparse: true });
orderSchema.index({ 'payment.cancellationRefundStatus': 1, updatedAt: 1 },
  { partialFilterExpression: { 'payment.cancellationRefundStatus': 'pending' } });
orderSchema.index({ 'shipping.trackingNumber': 1 }, { sparse: true });
orderSchema.index(
  { buyerId: 1, checkoutKeyHash: 1 },
  {
    name: 'buyer_checkout_key_unique',
    unique: true,
    partialFilterExpression: { checkoutKeyHash: { $type: 'string' } },
  }
);

module.exports = mongoose.model('Order', orderSchema);
