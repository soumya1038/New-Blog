const mongoose = require('mongoose');

// No webhook bodies, signatures, addresses, customer details or credentials.
const schema = new mongoose.Schema({
  _id: String,
  lane: { type: String, required: true, enum: ['provider', 'fulfillment'] },
  message: String,
  seal: String,
  orderId: mongoose.Schema.Types.ObjectId,
  dueAt: Date,
  owner: String,
  attempts: Number,
  issue: String,
  createdAt: Date,
  finishedAt: Date,
}, { versionKey: false });

schema.index({ lane: 1, dueAt: 1, _id: 1 }, { partialFilterExpression: { dueAt: { $type: 'date' } } });
module.exports = mongoose.model('FinancialEvent', schema);
