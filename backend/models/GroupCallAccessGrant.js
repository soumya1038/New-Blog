const mongoose = require('mongoose');

const groupCallAccessGrantSchema = new mongoose.Schema({
  grantId: {
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    trim: true,
  },
  callRoom: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GroupCallRoom',
    required: true,
    immutable: true,
  },
  participant: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GroupCallParticipant',
    required: true,
    immutable: true,
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
  },
  tokenHash: {
    type: String,
    required: true,
    immutable: true,
    select: false,
  },
  role: {
    type: String,
    enum: ['host', 'administrator', 'speaker', 'listener'],
    required: true,
    immutable: true,
  },
  canPublishAudio: {
    type: Boolean,
    required: true,
    immutable: true,
  },
  canPublishVideo: {
    type: Boolean,
    required: true,
    immutable: true,
  },
  canPublishScreen: {
    type: Boolean,
    required: true,
    immutable: true,
  },
  issuedAt: {
    type: Date,
    default: Date.now,
    immutable: true,
  },
  expiresAt: {
    type: Date,
    required: true,
    immutable: true,
  },
  revokedAt: {
    type: Date,
    default: null,
  },
  revokeReason: {
    type: String,
    trim: true,
    maxlength: 200,
    default: '',
  },
}, {
  timestamps: { createdAt: true, updatedAt: false },
  minimize: true,
});

groupCallAccessGrantSchema.index(
  { grantId: 1 },
  { unique: true, name: 'group_call_grant_id_unique' }
);
groupCallAccessGrantSchema.index(
  { tokenHash: 1 },
  { unique: true, name: 'group_call_grant_token_hash_unique' }
);
groupCallAccessGrantSchema.index(
  { callRoom: 1, participant: 1, issuedAt: -1, _id: -1 },
  { name: 'group_call_grant_participant_idx' }
);
groupCallAccessGrantSchema.index(
  { expiresAt: 1, revokedAt: 1, _id: 1 },
  { name: 'group_call_grant_expiry_idx' }
);

module.exports = mongoose.model('GroupCallAccessGrant', groupCallAccessGrantSchema);
