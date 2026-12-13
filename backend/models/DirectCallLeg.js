const mongoose = require('mongoose');

const DIRECT_CALL_LEG_STATES = Object.freeze([
  'originated',
  'ringing',
  'accepted',
  'rejected',
  'cancelled',
  'timed_out',
  'ended',
]);

const directCallLegSchema = new mongoose.Schema({
  legId: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
  },
  callSession: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'DirectCallSession',
    required: true,
    immutable: true,
  },
  callId: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  role: {
    type: String,
    enum: ['caller', 'receiver'],
    required: true,
    immutable: true,
  },
  deviceIdHash: {
    type: String,
    required: true,
    immutable: true,
    select: false,
  },
  state: {
    type: String,
    enum: DIRECT_CALL_LEG_STATES,
    required: true,
  },
  ringingAt: {
    type: Date,
    default: null,
  },
  acceptedAt: {
    type: Date,
    default: null,
  },
  endedAt: {
    type: Date,
    default: null,
  },
  lastSeenAt: {
    type: Date,
    default: Date.now,
  },
}, {
  timestamps: true,
  minimize: true,
});

directCallLegSchema.index(
  { legId: 1 },
  { unique: true, name: 'direct_call_leg_id_unique' }
);
directCallLegSchema.index(
  { callSession: 1, user: 1, deviceIdHash: 1 },
  { unique: true, name: 'direct_call_leg_device_unique' }
);
directCallLegSchema.index(
  { callSession: 1, state: 1, createdAt: 1, _id: 1 },
  { name: 'direct_call_leg_session_state_idx' }
);
directCallLegSchema.index(
  { user: 1, state: 1, updatedAt: -1, _id: -1 },
  { name: 'direct_call_leg_user_state_idx' }
);
directCallLegSchema.index(
  { callSession: 1, role: 1, state: 1 },
  {
    unique: true,
    name: 'direct_call_single_accepted_receiver_leg_unique',
    partialFilterExpression: { role: 'receiver', state: 'accepted' },
  }
);

module.exports = mongoose.model('DirectCallLeg', directCallLegSchema);
module.exports.DIRECT_CALL_LEG_STATES = DIRECT_CALL_LEG_STATES;
