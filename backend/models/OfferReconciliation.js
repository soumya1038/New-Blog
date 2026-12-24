const mongoose = require('mongoose');
const { Schema } = mongoose;
const comparison = new Schema({ issue: String, recordedPaise: Number, comparedPaise: Number }, { _id: false });

const schema = new Schema({
  _id: String, scope: String, after: Schema.Types.ObjectId,
  nextAt: Date, lastCompletedAt: Date, checkedAt: Date, checked: Number, flagged: Number,
  open: Boolean, issues: [String], firstSeenAt: Date, resolvedAt: Date,
  reviewer: Schema.Types.ObjectId, escalated: Boolean, revision: Number,
  alertedAt: Date,
  amounts: [comparison],
  // Only the singleton order completion cursor uses these fields.
  runOwner: String, leaseUntil: Date, coveredThrough: Date,
  noticeOrders: { type: [Schema.Types.ObjectId], default: undefined },
}, { versionKey: false });
schema.index({ open: 1, scope: 1, checkedAt: 1 });
schema.index({ open: 1, _id: 1 });
schema.index({ open: 1, scope: 1, _id: 1 });
schema.index({ open: 1, alertedAt: 1, _id: 1 }, { partialFilterExpression: { open: true } });

const event = new Schema({
  report: { type: String, required: true },
  actor: { type: Schema.Types.ObjectId, required: true },
  requestId: { type: String, required: true },
  action: String, outcome: String, revision: Number, issues: [String], at: Date,
  amounts: [comparison],
}, { versionKey: false });
event.index({ actor: 1, requestId: 1 }, { unique: true });
event.index({ report: 1, _id: -1 });

module.exports = {
  Report: mongoose.model('OfferReconciliation', schema),
  Review: mongoose.model('OfferReviewEvent', event),
};
