const mongoose = require('mongoose');

const directCallParticipantLeaseSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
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
  role: {
    type: String,
    enum: ['caller', 'receiver'],
    required: true,
    immutable: true,
  },
  expiresAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: true,
});

directCallParticipantLeaseSchema.index(
  { user: 1 },
  { unique: true, name: 'direct_call_participant_lease_unique' }
);
directCallParticipantLeaseSchema.index(
  { callSession: 1, user: 1 },
  { unique: true, name: 'direct_call_session_participant_lease_unique' }
);
directCallParticipantLeaseSchema.index(
  { expiresAt: 1, _id: 1 },
  { name: 'direct_call_participant_lease_expiry_idx' }
);

module.exports = mongoose.model(
  'DirectCallParticipantLease',
  directCallParticipantLeaseSchema
);
