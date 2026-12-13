const mongoose = require('mongoose');

const readCursorSchema = new mongoose.Schema({
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  topicKey: {
    type: String,
    trim: true,
    default: '',
    maxlength: 120,
  },
  deliveredSequence: {
    type: Number,
    min: 0,
    default: 0,
  },
  readSequence: {
    type: Number,
    min: 0,
    default: 0,
  },
  mentionSequence: {
    type: Number,
    min: 0,
    default: 0,
  },
  replySequence: {
    type: Number,
    min: 0,
    default: 0,
  },
}, { timestamps: true });

readCursorSchema.index(
  { conversation: 1, user: 1, topicKey: 1 },
  { unique: true, name: 'read_cursor_unique' }
);
readCursorSchema.index({ user: 1, updatedAt: -1, _id: -1 });

module.exports = mongoose.model('ReadCursor', readCursorSchema);
