const mongoose = require('mongoose');

const syncEventSchema = new mongoose.Schema({
  sourceOutboxEvent: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ChatOutboxEvent',
    required: true,
  },
  cursor: {
    type: Number,
    required: true,
    min: 1,
    unique: true,
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    default: null,
  },
  eventType: {
    type: String,
    required: true,
    trim: true,
    maxlength: 120,
  },
  entityId: {
    type: mongoose.Schema.Types.ObjectId,
    default: null,
  },
  entityVersion: {
    type: Number,
    min: 0,
    default: 0,
  },
  payload: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
    select: false,
  },
  expiresAt: {
    type: Date,
    default: null,
  },
}, { timestamps: true });

syncEventSchema.index({ user: 1, cursor: 1 }, { unique: true, name: 'user_sync_cursor_unique' });
syncEventSchema.index(
  { sourceOutboxEvent: 1, user: 1 },
  { unique: true, name: 'sync_event_source_user_unique' }
);
syncEventSchema.index({ user: 1, createdAt: 1, _id: 1 });
syncEventSchema.index(
  { expiresAt: 1 },
  {
    expireAfterSeconds: 0,
    name: 'sync_event_expiry',
    partialFilterExpression: { expiresAt: { $type: 'date' } },
  }
);

module.exports = mongoose.model('SyncEvent', syncEventSchema);
