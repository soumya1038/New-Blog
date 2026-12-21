const mongoose = require('mongoose');
const { Schema } = mongoose;

const terms = new Schema({
  name: String, kind: { type: String, enum: ['percent', 'amount'] }, value: Number,
  minimumBasisPoints: Number, commissionBasisPoints: Number, priority: Number,
  states: [String], startsAt: Date, endsAt: Date,
}, { _id: false });

const campaign = new Schema({
  terms: { type: terms, required: true },
  billable: { type: Boolean, immutable: true, default: false },
  revision: { type: Number, default: 1 },
  changedBy: Schema.Types.ObjectId, endedAt: Date,
  decisions: { type: Number, default: 0 },
  history: [{ _id: false, terms, revision: Number, changedBy: Schema.Types.ObjectId, changedAt: Date }],
}, { timestamps: true });
campaign.index({ endedAt: 1, 'terms.endsAt': 1 });

const consent = new Schema({
  _id: String, eventId: Schema.Types.ObjectId, revision: Number, sellerId: Schema.Types.ObjectId,
  billable: Boolean, offerId: String, approval: Schema.Types.ObjectId, terms, accepted: Boolean,
  changes: [{ _id: false, accepted: Boolean, at: Date }],
}, { timestamps: true });
consent.index({ sellerId: 1, eventId: 1, accepted: 1 });
consent.index({ offerId: 1, approval: 1, accepted: 1, billable: 1 });
// Shared write for commercial changes only. Checkout stock movements stay independent.
const sellerRevision = new Schema({ _id: Schema.Types.ObjectId, version: Number });
module.exports = {
  SellerRevision: mongoose.model('OfferCampaignSellerRevision', sellerRevision),
  Campaign: mongoose.model('OfferCampaign', campaign),
  Consent: mongoose.model('OfferCampaignConsent', consent),
};
