const mongoose = require('mongoose');

const chatSequenceCounterSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, trim: true, maxlength: 80 },
  value: { type: Number, required: true, min: 0, default: 0 },
}, { timestamps: true });

module.exports = mongoose.model('ChatSequenceCounter', chatSequenceCounterSchema);
