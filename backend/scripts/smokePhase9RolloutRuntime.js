#!/usr/bin/env node
const assert = require('assert/strict');

process.env.CHAT_PHASE9_STAGED_ROLLOUT_ENABLED = 'true';
process.env.CHAT_ROLLOUT_EMERGENCY_PAUSED = 'false';
process.env.CHAT_ROLLOUT_STAGE = 'staff';
process.env.CHAT_ROLLOUT_PERCENT = '0';
process.env.CHAT_ROLLOUT_HASH_SECRET =
  'phase9-rollout-runtime-secret-000000000000000000';
process.env.CHAT_ROLLOUT_TRUSTED_SUBJECT_HASHES = '';

const {
  evaluateChatRollout,
  getChatRolloutConfiguration,
  subjectHashFor,
  subjectPercentageBucket,
} = require('../utils/chatRolloutPolicy');

const deniedByFeature = evaluateChatRollout({
  featureEnabled: false,
  subjectId: 'user-a',
  role: 'admin',
  capacityGatePassed: true,
});
assert.deepEqual(
  { allowed: deniedByFeature.allowed, reason: deniedByFeature.reason },
  { allowed: false, reason: 'feature_disabled' }
);

const deniedByCapacity = evaluateChatRollout({
  featureEnabled: true,
  subjectId: 'user-a',
  role: 'admin',
  capacityGatePassed: false,
});
assert.equal(deniedByCapacity.reason, 'capacity_gate_closed');

const staff = evaluateChatRollout({
  featureEnabled: true,
  subjectId: 'user-a',
  role: 'admin',
  capacityGatePassed: true,
});
assert.equal(staff.allowed, true);
assert.equal(staff.reason, 'staff_cohort');

const ordinary = evaluateChatRollout({
  featureEnabled: true,
  subjectId: 'user-b',
  role: 'user',
  capacityGatePassed: true,
});
assert.equal(ordinary.allowed, false);

process.env.CHAT_ROLLOUT_STAGE = 'trusted';
process.env.CHAT_ROLLOUT_TRUSTED_SUBJECT_HASHES =
  subjectHashFor('user-b');
const trusted = evaluateChatRollout({
  featureEnabled: true,
  subjectId: 'user-b',
  role: 'user',
  capacityGatePassed: true,
});
assert.equal(trusted.allowed, true);
assert.equal(trusted.reason, 'trusted_cohort');

process.env.CHAT_ROLLOUT_STAGE = 'percentage';
process.env.CHAT_ROLLOUT_TRUSTED_SUBJECT_HASHES = '';
const stableHash = subjectHashFor('user-c');
const stableBucket = subjectPercentageBucket(stableHash);
assert.equal(stableHash, subjectHashFor('user-c'));
assert.equal(stableBucket, subjectPercentageBucket(stableHash));
process.env.CHAT_ROLLOUT_PERCENT = String(
  Math.min(100, Math.floor(stableBucket) + 1)
);
const included = evaluateChatRollout({
  featureEnabled: true,
  subjectId: 'user-c',
  role: 'user',
  capacityGatePassed: true,
});
assert.equal(included.allowed, true);

delete process.env.CHAT_ROLLOUT_EMERGENCY_PAUSED;
assert.equal(
  getChatRolloutConfiguration().emergency_paused,
  true
);
process.env.CHAT_ROLLOUT_EMERGENCY_PAUSED = 'true';
const paused = evaluateChatRollout({
  featureEnabled: true,
  subjectId: 'user-c',
  role: 'user',
  capacityGatePassed: true,
});
assert.equal(paused.allowed, false);
assert.equal(paused.reason, 'emergency_paused');

const configuration = getChatRolloutConfiguration();
assert.equal(configuration.capacity_gate_required, true);
assert.equal(configuration.feature_flag_required, true);
assert.equal(JSON.stringify(configuration).includes('user-'), false);
assert.equal(
  JSON.stringify(configuration).includes(
    process.env.CHAT_ROLLOUT_HASH_SECRET
  ),
  false
);

console.log('phase9 rollout precedence, feature/capacity denial, staff/trusted inclusion, sticky percentage bucketing, emergency pause and secret-free configuration runtime smoke ok');
