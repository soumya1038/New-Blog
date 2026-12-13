const mongoose = require('mongoose');

const reconciliationResultSchema = new mongoose.Schema({
  providerContacted: { type: Boolean, default: false },
  roomsScanned: { type: Number, min: 0, default: 0 },
  providerRoomsObserved: { type: Number, min: 0, default: 0 },
  missingRoomsDeferred: { type: Number, min: 0, default: 0 },
  roomsEnded: { type: Number, min: 0, default: 0 },
  participantRowsScanned: { type: Number, min: 0, default: 0 },
  providerParticipantsObserved: { type: Number, min: 0, default: 0 },
  participantsActivated: { type: Number, min: 0, default: 0 },
  participantsLeft: { type: Number, min: 0, default: 0 },
  participantsRemoved: { type: Number, min: 0, default: 0 },
  providerParticipantsRemoved: { type: Number, min: 0, default: 0 },
  providerCommandsEnqueued: { type: Number, min: 0, default: 0 },
  roomCountsRepaired: { type: Number, min: 0, default: 0 },
}, {
  _id: false,
  minimize: true,
});

const groupCallReconciliationStateSchema = new mongoose.Schema({
  reconciliationKey: {
    type: String,
    required: true,
    immutable: true,
    trim: true,
    maxlength: 120,
  },
  status: {
    type: String,
    enum: ['idle', 'running', 'succeeded', 'failed'],
    default: 'idle',
  },
  leaseUntil: {
    type: Date,
    default: null,
  },
  leaseToken: {
    type: String,
    default: '',
    select: false,
  },
  lastRunId: {
    type: String,
    trim: true,
    default: '',
  },
  lastStartedAt: {
    type: Date,
    default: null,
  },
  lastCompletedAt: {
    type: Date,
    default: null,
  },
  lastSuccessfulAt: {
    type: Date,
    default: null,
  },
  lastProviderContactAt: {
    type: Date,
    default: null,
  },
  lastErrorCode: {
    type: String,
    trim: true,
    maxlength: 120,
    default: '',
  },
  lastResult: {
    type: reconciliationResultSchema,
    default: () => ({}),
  },
  retentionReviewAt: {
    type: Date,
    required: true,
  },
}, {
  timestamps: true,
  minimize: true,
});

groupCallReconciliationStateSchema.index(
  { reconciliationKey: 1 },
  { unique: true, name: 'group_call_reconciliation_key_unique' }
);
groupCallReconciliationStateSchema.index(
  { status: 1, leaseUntil: 1, _id: 1 },
  { name: 'group_call_reconciliation_lease_idx' }
);
groupCallReconciliationStateSchema.index(
  { lastCompletedAt: -1, _id: -1 },
  { name: 'group_call_reconciliation_completed_idx' }
);
groupCallReconciliationStateSchema.index(
  { retentionReviewAt: 1, _id: 1 },
  { name: 'group_call_reconciliation_retention_idx' }
);

module.exports = mongoose.model(
  'GroupCallReconciliationState',
  groupCallReconciliationStateSchema
);
