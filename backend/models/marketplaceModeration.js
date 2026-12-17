const { Schema, model } = require('mongoose');
const { ObjectId, Mixed } = Schema.Types;
const options = {
  timestamps: true,
  minimize: false,
  autoIndex: false,
  autoCreate: false,
  optimisticConcurrency: true,
};
const record = (name, fields, indexes = []) => {
  const schema = new Schema(fields, options);
  if (['ModerationEvent', 'ModerationEvidence', 'ModerationPhoto'].includes(name)) {
    const deny = () => {
      throw new Error('Immutable moderation record.');
    };
    schema.pre('save', function () {
      if (!this.isNew) deny();
    });
    schema.pre(
      [
        'updateOne',
        'updateMany',
        'findOneAndUpdate',
        'replaceOne',
        'findOneAndReplace',
        'deleteOne',
        'deleteMany',
        'findOneAndDelete',
        'bulkWrite',
      ],
      deny
    );
  }
  for (const [keys, config] of indexes) schema.index(keys, config);
  return model(name, schema);
};
const ref = { type: ObjectId, required: true };
const text = { type: String, required: true };

// Admin architecture §§3, 5, 6. Appeals are independent cases linked to the original.
const flagTypes = [
  'qc_review',
  'compliance_doc',
  'latch_on_mismatch',
  'category_mismatch',
  'price_anomaly',
  'counterfeit_report',
  'collusion_signal',
  'review_report',
  'click_fraud_signal',
  'return_dispute',
];
const ModerationFlag = record(
  'ModerationFlag',
  {
    flagType: { ...text, enum: flagTypes },
    severity: { ...text, enum: ['low', 'medium', 'high', 'critical'] },
    tier: { ...text, enum: ['junior', 'senior'] },
    sellerId: ref,
    productId: ref,
    revision: Number,
    title: text,
    source: text,
    fingerprint: text,
    snapshot: { type: Mixed, required: true },
    policyReference: text,
    assignedTo: ObjectId,
    slaDeadline: Date,
    alerted: Boolean,
    status: { ...text, enum: ['pending', 'in_review', 'awaiting_seller', 'hold', 'escalated', 'resolved'] },
    appealOf: ObjectId,
    appealReason: String,
    resolutionType: { type: String, enum: ['manual'] },
    outcome: String,
    message: String,
    resolvedBy: ObjectId,
    resolvedAt: Date,
    evidenceId: ObjectId,
    answer: String,
    proofId: ObjectId,
    reasonCode: String,
  },
  [
    [{ productId: 1, revision: 1, appealOf: 1 }, { unique: true }],
    [{ tier: 1, status: 1, slaDeadline: 1 }],
    [{ status: 1, alerted: 1, slaDeadline: 1 }],
    [{ status: 1, tier: 1, slaDeadline: 1, sellerId: 1 }],
    [{ status: 1, _id: -1 }],
    [{ assignedTo: 1, updatedAt: -1 }],
    [{ sellerId: 1, createdAt: -1 }],
    [{ title: 'text' }],
  ]
);
const ModerationWork = record(
  'ModerationWork',
  {
    _id: ObjectId,
    sellerId: ref,
    revision: Number,
    current: ObjectId,
    published: ObjectId,
    proposal: Mixed,
    baseStock: Mixed,
    declarations: Mixed,
    identities: Mixed,
    requestKey: String,
    requestHash: String,
  },
  [[{ sellerId: 1, requestKey: 1 }, { unique: true }]]
);
const ModerationEvent = record(
  'ModerationEvent',
  {
    eventKey: { ...text, unique: true },
    actor: ObjectId,
    flagId: ObjectId,
    productId: ObjectId,
    action: text,
    revision: Number,
    fingerprint: String,
    policyReference: String,
    detail: Mixed,
  },
  [[{ productId: 1, createdAt: -1 }], [{ flagId: 1, createdAt: -1 }]]
);
const ModerationEvidence = record(
  'ModerationEvidence',
  {
    flagId: ref,
    fingerprint: text,
    evidenceHash: text,
    reviewer: ref,
    eligibility: Mixed,
    checks: Mixed,
    coverage: { type: Mixed, required: true },
    verifiedOffers: { type: [Mixed], required: true },
    proofId: ObjectId,
    answer: String,
    validUntil: { type: Date, required: true },
  },
  [[{ flagId: 1, evidenceHash: 1 }, { unique: true }]]
);
const ModerationPhoto = record('ModerationPhoto', {
  sellerId: ref,
  flagId: ref,
  content: { type: Buffer, select: false, required: true },
  digest: text,
});
const ModerationGrant = record('ModerationGrant', {
  _id: ObjectId,
  enabled: Boolean,
  grantedBy: ref,
  fence: Number,
});
const ModerationSettings = record('ModerationSettings', { _id: String, hours: Mixed, samplePercent: Number });
const ModerationSample = record(
  'ModerationSample',
  {
    _id: ObjectId,
    reviewer: ref,
    checkedBy: ObjectId,
    agrees: Boolean,
    reason: String,
  },
  [[{ reviewer: 1, agrees: 1 }]]
);
module.exports = {
  ModerationFlag,
  ModerationWork,
  ModerationEvent,
  ModerationEvidence,
  ModerationPhoto,
  ModerationGrant,
  ModerationSettings,
  ModerationSample,
};
