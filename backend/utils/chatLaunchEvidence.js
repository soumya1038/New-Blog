const REQUIRED_APPROVAL_ROLES = Object.freeze([
  'product',
  'engineering',
  'security',
  'privacy_legal',
  'support',
  'operations',
]);

const REQUIRED_EXERCISES = Object.freeze([
  'load',
  'soak',
  'failover',
  'provider_outage',
  'queue_backlog',
  'backup_restore',
  'rollback',
  'incident_tabletop',
  'moderation',
  'revoke',
  'penetration',
  'key_rotation',
  'alert_delivery',
]);

const LATENCY_TARGETS = Object.freeze({
  message_acceptance: [500, 1500],
  online_delivery: [1000, 3000],
  reconnect_catchup: [5000],
  recent_history: [1500],
  search: [2000],
  push_handoff: [5000],
  direct_call_setup: [5000],
  group_call_join: [8000],
});
const AVAILABILITY_BASIS_POINTS = Object.freeze({ messaging_availability: 9995n, history_availability: 9990n });
const REQUIRED_SLO_JOURNEYS = Object.freeze([
  ...Object.keys(LATENCY_TARGETS), ...Object.keys(AVAILABILITY_BASIS_POINTS), 'acknowledged_durability',
]);
const LAUNCH_EVIDENCE_SCHEMA = 'lekhon.chat.launch-evidence.v2';

const PLACEHOLDER_PATTERN =
  /(?:pending|todo|tbd|replace|example|unknown|not[_ -]?set)/i;
const SAFE_REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:/#-]{2,500}$/;
const isFullCommitSha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);

const isIsoTimestamp = value => {
  if (typeof value !== 'string') return false;
  const time = Date.parse(value);
  return Number.isFinite(time)
    && new Date(time).toISOString() === value;
};

const hasRealText = value => {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  return text.length >= 2 && !PLACEHOLDER_PATTERN.test(text);
};

const isSafeEvidenceReference = value => {
  if (!hasRealText(value)) return false;
  const text = value.trim();
  if (!SAFE_REFERENCE_PATTERN.test(text)) return false;
  try {
    if (!/^https?:\/\//i.test(text)) return true;
    const parsed = new URL(text);
    return parsed.protocol === 'https:'
      && !parsed.username
      && !parsed.password
      && !parsed.hash;
  } catch (error) {
    return false;
  }
};

const isCount = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
const isLatency = value => Number.isFinite(value) && value >= 0;

const validateSloMeasurements = (name, measurements, errors) => {
  if (!measurements || typeof measurements !== 'object' || Array.isArray(measurements)) {
    errors.push(`slo ${name} needs measurements`);
    return;
  }
  const latencyTargets = LATENCY_TARGETS[name];
  if (latencyTargets) {
    const [p95Limit, p99Limit] = latencyTargets;
    const { sampleCount, p95Ms, p99Ms } = measurements;
    if (!isCount(sampleCount, 1) || !isLatency(p95Ms)
      || (p99Limit !== undefined && (!isLatency(p99Ms) || p99Ms < p95Ms))) {
      errors.push(`slo ${name} needs a positive sampleCount and valid latency percentiles in ms`);
      return;
    }
    if (p95Ms > p95Limit) errors.push(`slo ${name} measured p95 exceeds ${p95Limit} ms`);
    if (p99Limit !== undefined && p99Ms > p99Limit) errors.push(`slo ${name} measured p99 exceeds ${p99Limit} ms`);
    return;
  }
  const availabilityTarget = AVAILABILITY_BASIS_POINTS[name];
  if (availabilityTarget !== undefined) {
    const { eligibleCount, successCount } = measurements;
    if (!isCount(eligibleCount, 1) || !isCount(successCount) || successCount > eligibleCount) {
      errors.push(`slo ${name} needs valid eligibleCount and successCount`);
    } else if (BigInt(successCount) * 10000n < BigInt(eligibleCount) * availabilityTarget) {
      errors.push(`slo ${name} measured availability is below the target`);
    }
    return;
  }
  const { acknowledgedCount, lostCount } = measurements;
  if (!isCount(acknowledgedCount, 1) || !isCount(lostCount) || lostCount > acknowledgedCount) {
    errors.push('slo acknowledged_durability needs valid acknowledgedCount and lostCount');
  } else if (lostCount !== 0) {
    errors.push('slo acknowledged_durability recorded acknowledged loss');
  }
};

const validateNamedRecords = ({
  records,
  requiredNames,
  nameKey,
  recordType,
  generatedAt,
  errors,
}) => {
  if (!Array.isArray(records)) {
    errors.push(`${recordType} must be an array`);
    return;
  }
  const byName = new Map();
  for (const record of records) {
    const name = record?.[nameKey];
    if (!requiredNames.includes(name)) {
      errors.push(`${recordType} contains an unknown record`);
      continue;
    }
    if (byName.has(name)) {
      errors.push(`${recordType} ${name} is duplicated`);
      continue;
    }
    byName.set(name, record);
  }
  const approval = recordType === 'approval';
  for (const name of requiredNames) {
    const record = byName.get(name);
    if (!record) {
      errors.push(`${recordType} ${name} is required`);
      continue;
    }
    if (record.status !== (approval ? 'approved' : 'passed')) {
      errors.push(`${recordType} ${name} ${approval ? 'has not been approved' : 'has not passed'}`);
    }
    if (!isSafeEvidenceReference(record.evidenceRef)) {
      errors.push(`${recordType} ${name} needs a safe evidenceRef`);
    }
    const timestamp = approval ? record.approvedAt : record.completedAt;
    if (!isIsoTimestamp(timestamp)) {
      errors.push(`${recordType} ${name} needs an ISO timestamp`);
    } else if (Date.parse(timestamp) > generatedAt) {
      errors.push(`${recordType} ${name} is dated after the manifest`);
    }
    if (
      approval
      && !hasRealText(record.approver)
    ) {
      errors.push(`approval ${name} needs a named approver`);
    }
    if (recordType === 'slo') validateSloMeasurements(name, record.measurements, errors);
  }
};

const validateChatLaunchEvidence = (evidence, expectedCommitSha) => {
  const errors = [];
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
    return { valid: false, errors: ['evidence must be an object'] };
  }
  if (evidence.schema !== LAUNCH_EVIDENCE_SCHEMA) {
    errors.push(`schema must be ${LAUNCH_EVIDENCE_SCHEMA}`);
  }
  if (!isFullCommitSha(evidence.commitSha)) {
    errors.push('commitSha must be a full Git SHA');
  }
  if (!isFullCommitSha(expectedCommitSha)) {
    errors.push('a full expected release commit SHA is required');
  } else if (evidence.commitSha !== expectedCommitSha) {
    errors.push('commitSha does not match the expected release commit');
  }
  const generatedAt = isIsoTimestamp(evidence.generatedAt) ? Date.parse(evidence.generatedAt) : NaN;
  if (!Number.isFinite(generatedAt)) {
    errors.push('generatedAt must be an ISO timestamp');
  } else if (generatedAt > Date.now()) {
    errors.push('generatedAt must not be in the future');
  }

  const environment = evidence.environment || {};
  if (environment.productionShaped !== true) {
    errors.push('environment must be production-shaped');
  }
  if (!Number.isSafeInteger(environment.applicationInstances)
    || environment.applicationInstances < 2) {
    errors.push('at least two application instances are required');
  }
  if (environment.realRedis !== true) {
    errors.push('real multi-instance Redis evidence is required');
  }
  if (environment.providerBackupRestore !== true) {
    errors.push('provider backup/restore evidence is required');
  }
  if (environment.externalMediaVerified !== true) {
    errors.push('external media integrity evidence is required');
  }
  if (!hasRealText(environment.region)) {
    errors.push('a measured environment region is required');
  }

  validateNamedRecords({
    records: evidence.approvals,
    requiredNames: REQUIRED_APPROVAL_ROLES,
    nameKey: 'role',
    recordType: 'approval',
    generatedAt,
    errors,
  });
  validateNamedRecords({
    records: evidence.exercises,
    requiredNames: REQUIRED_EXERCISES,
    nameKey: 'name',
    recordType: 'exercise',
    generatedAt,
    errors,
  });
  validateNamedRecords({
    records: evidence.slos,
    requiredNames: REQUIRED_SLO_JOURNEYS,
    nameKey: 'journey',
    recordType: 'slo',
    generatedAt,
    errors,
  });

  if (!Array.isArray(evidence.supportedLimits)
    || evidence.supportedLimits.length < 1) {
    errors.push('measured supportedLimits are required');
  } else {
    for (const limit of evidence.supportedLimits) {
      if (
        !hasRealText(limit?.name)
        || !Number.isFinite(limit?.measuredValue)
        || limit.measuredValue <= 0
        || !hasRealText(limit?.unit)
        || !isSafeEvidenceReference(limit?.evidenceRef)
      ) {
        errors.push('each supported limit needs name, value, unit and evidenceRef');
        break;
      }
    }
  }

  if (evidence.exceptions !== undefined) {
    if (!Array.isArray(evidence.exceptions)) {
      errors.push('exceptions must be an array');
    } else if (evidence.exceptions.some(exception => (
      !hasRealText(exception?.risk)
      || !hasRealText(exception?.acceptedBy)
      || !isIsoTimestamp(exception?.acceptedAt)
      || Date.parse(exception.acceptedAt) > generatedAt
      || !isSafeEvidenceReference(exception?.evidenceRef)
    ))) {
      errors.push('each exception needs risk, acceptedBy, acceptedAt on or before the manifest, and evidenceRef');
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    summary: {
      approvals: Array.isArray(evidence.approvals)
        ? evidence.approvals.length
        : 0,
      exercises: Array.isArray(evidence.exercises)
        ? evidence.exercises.length
        : 0,
      slos: Array.isArray(evidence.slos) ? evidence.slos.length : 0,
      supportedLimits: Array.isArray(evidence.supportedLimits)
        ? evidence.supportedLimits.length
        : 0,
      exceptions: Array.isArray(evidence.exceptions)
        ? evidence.exceptions.length
        : 0,
    },
  };
};

module.exports = {
  LAUNCH_EVIDENCE_SCHEMA,
  REQUIRED_APPROVAL_ROLES,
  REQUIRED_EXERCISES,
  REQUIRED_SLO_JOURNEYS,
  validateChatLaunchEvidence,
};
