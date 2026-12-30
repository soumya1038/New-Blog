const mongoose = require('mongoose');

const hidden = new mongoose.Schema({
  scope: { type: String, enum: ['post', 'author', 'topic'], required: true },
  target: { type: String, required: true },
  label: String,
  reason: String,
  detail: String,
  expiresAt: Date,
});
const preferences = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  hidden: [hidden],
});
module.exports = mongoose.model('ReadingPreferences', preferences);
