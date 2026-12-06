const mongoose = require('mongoose');

const deviceSessionSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  deviceIdHash: {
    type: String,
    required: true,
    select: false,
  },
  platform: {
    type: String,
    enum: ['web', 'android', 'ios', 'desktop', 'unknown'],
    default: 'unknown',
  },
  displayName: {
    type: String,
    trim: true,
    maxlength: 120,
    default: '',
  },
  syncCursor: {
    type: Number,
    min: 0,
    default: 0,
  },
  syncCatchupStartedAt: {
    type: Date,
    default: null,
    select: false,
  },
  syncCatchupNextCursor: {
    type: Number,
    min: 0,
    default: null,
    select: false,
  },
  syncCatchupEventCount: {
    type: Number,
    min: 0,
    default: 0,
    select: false,
  },
  syncCatchupTerminalCursor: {
    type: Number,
    min: 0,
    default: null,
    select: false,
  },
  pushProvider: {
    type: String,
    enum: ['none', 'webpush', 'fcm', 'apns'],
    default: 'none',
  },
  pushTokenEncrypted: {
    type: String,
    default: null,
    select: false,
  },
  pushTokenHash: {
    type: String,
    default: null,
    select: false,
  },
  pushEnabledAt: { type: Date, default: null },
  pushLastSuccessAt: { type: Date, default: null },
  pushFailureCount: { type: Number, min: 0, default: 0 },
  lastActiveAt: {
    type: Date,
    default: Date.now,
  },
  revokedAt: {
    type: Date,
    default: null,
  },
  revokeReason: {
    type: String,
    trim: true,
    maxlength: 300,
    default: '',
  },
}, { timestamps: true });

deviceSessionSchema.index(
  { user: 1, deviceIdHash: 1 },
  { unique: true, name: 'device_session_unique' }
);
deviceSessionSchema.index({ user: 1, revokedAt: 1, lastActiveAt: -1, _id: -1 });
deviceSessionSchema.index(
  { pushProvider: 1, pushTokenHash: 1 },
  { unique: true, name: 'device_push_token_unique', partialFilterExpression: { pushTokenHash: { $type: 'string' } } }
);

module.exports = mongoose.model('DeviceSession', deviceSessionSchema);
