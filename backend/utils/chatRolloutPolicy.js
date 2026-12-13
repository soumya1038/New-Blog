const crypto = require('crypto');

const ROLLOUT_STAGES = Object.freeze([
  'off',
  'staff',
  'trusted',
  'percentage',
  'full',
]);
const ROLLOUT_STAGE_SET = new Set(ROLLOUT_STAGES);
const STAFF_ROLES = new Set(['admin', 'coAdmin']);
const HASH_PATTERN = /^[a-f0-9]{64}$/;

const enabled = () =>
  process.env.CHAT_PHASE9_STAGED_ROLLOUT_ENABLED === 'true';
const emergencyPaused = () =>
  process.env.CHAT_ROLLOUT_EMERGENCY_PAUSED !== 'false';
const stage = () => {
  const value = String(process.env.CHAT_ROLLOUT_STAGE || 'off')
    .trim()
    .toLowerCase();
  return ROLLOUT_STAGE_SET.has(value) ? value : 'off';
};
const percentage = () => {
  const value = Number(process.env.CHAT_ROLLOUT_PERCENT || 0);
  return Number.isInteger(value)
    ? Math.max(0, Math.min(100, value))
    : 0;
};
const rolloutSecret = () => String(
  process.env.CHAT_ROLLOUT_HASH_SECRET || ''
);
const trustedHashes = () => new Set(
  String(process.env.CHAT_ROLLOUT_TRUSTED_SUBJECT_HASHES || '')
    .split(',')
    .map(value => value.trim().toLowerCase())
    .filter(value => HASH_PATTERN.test(value))
);

const subjectHashFor = subjectId => {
  const subject = String(subjectId || '').trim();
  const secret = rolloutSecret();
  if (!subject || secret.length < 32) return null;
  return crypto
    .createHmac('sha256', secret)
    .update(`lekhon-chat-rollout:v1:${subject}`)
    .digest('hex');
};

const subjectPercentageBucket = subjectHash => {
  if (!HASH_PATTERN.test(String(subjectHash || ''))) return null;
  const numerator = Number.parseInt(subjectHash.slice(0, 12), 16);
  const denominator = 0xffffffffffff;
  return Number(((numerator / denominator) * 100).toFixed(6));
};

const decision = ({
  allowed,
  reason,
  rolloutStage,
  rolloutPercent,
}) => Object.freeze({
  allowed,
  reason,
  stage: rolloutStage,
  percent: rolloutPercent,
});

const evaluateChatRollout = ({
  featureEnabled,
  subjectId,
  role,
  capacityGatePassed,
} = {}) => {
  const rolloutStage = stage();
  const rolloutPercent = percentage();
  const result = (allowed, reason) => decision({
    allowed,
    reason,
    rolloutStage,
    rolloutPercent,
  });

  if (featureEnabled !== true) return result(false, 'feature_disabled');
  if (!enabled()) return result(false, 'rollout_disabled');
  if (emergencyPaused()) return result(false, 'emergency_paused');
  if (capacityGatePassed !== true) {
    return result(false, 'capacity_gate_closed');
  }

  const subjectHash = subjectHashFor(subjectId);
  if (!subjectHash) return result(false, 'authenticated_subject_required');
  if (rolloutStage === 'off') return result(false, 'stage_off');

  const isStaff = STAFF_ROLES.has(String(role || ''));
  if (isStaff) return result(true, 'staff_cohort');
  if (rolloutStage === 'staff') return result(false, 'not_in_staff_cohort');

  const isTrusted = trustedHashes().has(subjectHash);
  if (isTrusted) return result(true, 'trusted_cohort');
  if (rolloutStage === 'trusted') {
    return result(false, 'not_in_trusted_cohort');
  }

  if (rolloutStage === 'percentage') {
    const bucket = subjectPercentageBucket(subjectHash);
    return bucket !== null
      && (rolloutPercent >= 100 || bucket < rolloutPercent)
      ? result(true, 'percentage_cohort')
      : result(false, 'outside_percentage_cohort');
  }
  if (rolloutStage === 'full') return result(true, 'full_rollout');
  return result(false, 'stage_off');
};

const getChatRolloutConfiguration = () => ({
  enabled: enabled(),
  stage: stage(),
  percent: percentage(),
  emergency_paused: emergencyPaused(),
  trusted_subject_count: trustedHashes().size,
  capacity_gate_required: true,
  feature_flag_required: true,
  sticky_subject_hash_version: 'v1',
});

module.exports = {
  ROLLOUT_STAGES,
  evaluateChatRollout,
  getChatRolloutConfiguration,
  subjectHashFor,
  subjectPercentageBucket,
};
